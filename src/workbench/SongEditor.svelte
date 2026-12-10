<script lang="ts">
  // One song, new or already in the songbook: its details, its LRCLIB
  // lyrics (fingerprint and length taken from LRCLIB), its videos, and the
  // tuning flow: play it with the lyrics, nudge the timing, set where it
  // ends, then save it into the bundle or discard the changes.
  import { onMount } from 'svelte';
  import { fetchLrclib, lrcCheck, parseLrc, sameCheck, type LrcCheck, type TimedLine } from '../shared/lrc.ts';
  import { SongFile, DATA_FORMAT, SONG_STATUSES, TODO_KINDS, type IndexEntry, type PlayFile, type SongStatus, type Todo } from '../shared/schema.ts';
  import { songId } from '../shared/slug.ts';
  import { parseSeconds, parseVideoId, youtubeSearchUrl } from '../shared/songs.ts';
  import { Playback } from '../host/playback.svelte.ts';
  import Stage from '../host/Stage.svelte';
  import type { Bench } from './bench.svelte.ts';
  import DuetEditor from './DuetEditor.svelte';
  import type { LinePart, Part } from '../shared/schema.ts';

  interface Props {
    bench: Bench;
    /** The song as it starts: a new draft, or a copy of a published one. */
    initial: SongFile;
    isNew: boolean;
    onDone: (saved: boolean) => void;
  }
  let { bench, initial, isNew, onDone }: Props = $props();

  const playback = new Playback();

  // The editor is made fresh for each song (keyed by the workbench), so it
  // reads the starting song once.
  const start = (() => ({ song: initial, isNew }))();

  // The song being edited.
  let title = $state(start.song.title);
  let artist = $state(start.song.artist);
  let idEdited = $state(!start.isNew);
  let idText = $state(start.song.id);
  let videoId = $state(start.song.videoId);
  let alts = $state([...start.song.altVideoIds]);
  let offset = $state(start.song.offset);
  let end = $state<number | null>(start.song.end);
  let lrcCheckValue = $state<LrcCheck | null>(start.song.lrcCheck);
  let duration = $state<number | null>(start.song.duration);
  let parts = $state<Part[] | null>(start.song.parts ? structuredClone($state.snapshot(start.song.parts)) : null);
  let lineParts = $state<LinePart[] | null>(start.song.lineParts ? structuredClone($state.snapshot(start.song.lineParts)) : null);
  let status = $state<SongStatus>(start.song.status);
  let todo = $state<Todo[]>([...start.song.todo]);
  let note = $state(start.song.note ?? '');
  let offsetText = $state(String(start.song.offset));
  let offsetFocused = $state(false);

  // LRCLIB as it is now.
  let lines = $state.raw<TimedLine[]>([]);
  let fresh = $state<{ check: LrcCheck; duration: number; track: string; artist: string } | null>(null);
  let lyricsError = $state<string | null>(null);

  let videoInput = $state('');
  let videoError = $state<string | null>(null);
  let previewing = $state(false);
  let now = $state(0);
  let confirmDiscard = $state(false);

  const id = $derived(idEdited ? idText : songId(title, artist));
  const changed = $derived(
    JSON.stringify(build()) !== JSON.stringify(initial),
  );
  const lrclibChanged = $derived(fresh !== null && lrcCheckValue !== null && !sameCheck(fresh.check, lrcCheckValue));
  const problems = $derived(checkProblems());
  const currentLine = $derived.by(() => {
    const t = now - offset;
    let found = -1;
    for (let i = 0; i < lines.length; i++) if (lines[i]![0] <= t) found = i;
    return found;
  });

  onMount(() => {
    void loadLyrics();
    const timer = setInterval(() => (now = playback.videoTime()), 200);
    playback.onEnded = () => (previewing = false);
    return () => clearInterval(timer);
  });

  // Timing changes go straight into the preview.
  $effect(() => {
    playback.offset = offset;
  });
  $effect(() => {
    const e = end;
    if (playback.song) playback.song.play.end = e;
  });
  // Parts too, so the preview shows the colours as they're assigned.
  $effect(() => {
    const p = parts ? $state.snapshot(parts) : null;
    const lp = lineParts ? $state.snapshot(lineParts) : null;
    if (playback.song) {
      playback.song.play.parts = p;
      playback.song.play.lineParts = lp;
    }
  });

  async function loadLyrics() {
    lyricsError = null;
    try {
      const record = await fetchLrclib(initial.lrcId);
      if (!record.syncedLyrics) throw new Error('this LRCLIB record has no synced lyrics');
      lines = parseLrc(record.syncedLyrics);
      fresh = { check: lrcCheck(lines), duration: Math.round(record.duration * 10) / 10, track: record.trackName, artist: record.artistName };
      // A new song takes its fingerprint and length from LRCLIB now.
      if (isNew || lrcCheckValue === null) lrcCheckValue = fresh.check;
      if (isNew || duration === null) duration = fresh.duration;
    } catch (error) {
      lyricsError = (error as Error).message;
    }
  }

  function retakeFingerprint() {
    if (!fresh) return;
    lrcCheckValue = fresh.check;
    duration = fresh.duration;
  }

  function build(): SongFile {
    return {
      id,
      title: title.trim(),
      artist: artist.trim(),
      videoId,
      altVideoIds: alts,
      lrcId: initial.lrcId,
      lrcCheck: lrcCheckValue,
      offset: Math.round(offset * 10) / 10,
      end,
      duration,
      parts: parts ? $state.snapshot(parts).map((p) => ({ name: p.name.trim() || 'Part' })) : null,
      lineParts: lineParts ? $state.snapshot(lineParts) : null,
      status,
      todo: status === 'verified' ? [] : TODO_KINDS.filter((k) => todo.includes(k)),
      note: note.trim() || null,
      added: initial.added,
    };
  }

  function checkProblems(): string[] {
    const out: string[] = [];
    const song = build();
    const parsed = SongFile.safeParse(song);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) out.push(`${issue.path.join('.') || 'song'}: ${issue.message}`);
    }
    if (isNew && bench.songs.has(song.id)) out.push(`"${song.id}" is already in the songbook: change the title or artist, or edit that song instead`);
    if (isNew && song.id !== initial.id && bench.draft(song.id)) out.push(`"${song.id}" is already in the bundle`);
    const inUse = bench.videosInUse(isNew ? undefined : initial.id);
    for (const v of [song.videoId, ...song.altVideoIds]) {
      const owner = inUse.get(v);
      if (v && owner && owner !== song.id) out.push(`Video ${v} is already used by ${owner}`);
    }
    if (!song.videoId) out.push('Paste the main video');
    return [...new Set(out)];
  }

  // ------------------------------------------------------------ videos

  function addVideo(event: SubmitEvent) {
    event.preventDefault();
    const parsed = parseVideoId(videoInput);
    videoError = null;
    if (!parsed) {
      videoError = "That doesn't look like a YouTube link";
      return;
    }
    if (parsed === videoId || alts.includes(parsed)) {
      videoError = 'That video is already here';
      return;
    }
    if (!videoId) videoId = parsed;
    else alts = [...alts, parsed];
    videoInput = '';
    if (previewing) void startPreview();
  }

  function makeMain(v: string) {
    alts = [videoId, ...alts.filter((a) => a !== v)].filter(Boolean);
    videoId = v;
    if (previewing) void startPreview();
  }

  function removeVideo(v: string) {
    if (v === videoId) {
      videoId = alts[0] ?? '';
      alts = alts.slice(1);
    } else {
      alts = alts.filter((a) => a !== v);
    }
  }

  // ------------------------------------------------------------ tuning

  async function startPreview() {
    if (!videoId || !playback.ready) return;
    const song = build();
    const entry: IndexEntry = {
      id: song.id || 'draft--song',
      title: song.title || 'Untitled',
      artist: song.artist || '—',
      length: song.end ?? song.duration,
      parts: song.parts?.length ?? 0,
      videoId: song.videoId,
      status: song.status,
      todo: song.todo,
    };
    const play: PlayFile = {
      format: DATA_FORMAT,
      id: entry.id,
      videoId: song.videoId,
      altVideoIds: song.altVideoIds,
      lrcId: song.lrcId,
      // The fingerprint as LRCLIB is now, so the preview doesn't flag its own draft.
      lrcCheck: fresh?.check ?? song.lrcCheck,
      offset: song.offset,
      end: song.end,
      parts: song.parts,
      lineParts: song.lineParts,
      duration: song.duration,
      status: song.status,
      todo: song.todo,
      note: song.note,
      added: song.added,
    };
    previewing = true;
    await playback.play(entry, { play });
    playback.offset = offset;
  }

  function nudge(by: number) {
    offset = Math.round((offset + by) * 10) / 10;
  }

  // The offset box shows the offset, except while it's being typed in.
  $effect(() => {
    const o = offset;
    if (!offsetFocused) offsetText = String(o);
  });

  /** Enter in the offset box: use the typed value. */
  function tryOffset() {
    const value = parseSeconds(offsetText);
    if (value === null) {
      offsetText = String(offset);
      return;
    }
    offset = value;
    offsetText = String(value);
  }

  function jumpTo(lineIndex: number) {
    const line = lines[lineIndex];
    if (!line || !previewing) return;
    playback.seek(line[0] + offset - 2);
  }

  function setEndHere() {
    if (!previewing) return;
    end = Math.round(playback.videoTime() * 10) / 10;
  }

  function onKey(event: KeyboardEvent) {
    const target = event.target;
    if (target instanceof Element && target.closest('input, textarea, select')) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const step = event.shiftKey ? 0.5 : 0.1;
    switch (event.key) {
      case ' ':
        if (previewing) playback.toggle();
        else void startPreview();
        break;
      case '[':
      case '{':
        nudge(-step);
        break;
      case ']':
      case '}':
        nudge(step);
        break;
      default:
        return;
    }
    event.preventDefault();
  }

  // ------------------------------------------------------------ save

  function save() {
    if (problems.length) return;
    playback.stop();
    bench.keep(build());
    onDone(true);
  }

  function discard() {
    if (changed && !confirmDiscard) {
      confirmDiscard = true;
      return;
    }
    playback.stop();
    onDone(false);
  }

  const clock = (s: number | null | undefined, tenths = false) => {
    if (s == null || !Number.isFinite(s)) return '–:––';
    const m = Math.floor(s / 60);
    const sec = s - m * 60;
    return `${m}:${(tenths ? sec.toFixed(1) : String(Math.floor(sec))).padStart(tenths ? 4 : 2, '0')}`;
  };
  const thumb = (v: string) => `https://i.ytimg.com/vi/${v}/mqdefault.jpg`;
</script>

<svelte:window onkeydown={onKey} />

<div class="editor">
  <header class="head">
    <div>
      <div class="kicker">{isNew ? 'New song' : 'Editing'}</div>
      <h2>{title || 'Untitled'} <span>— {artist || '?'}</span></h2>
    </div>
    <div class="row">
      {#if confirmDiscard}
        <span class="muted">Discard your changes?</span>
        <button class="ghost danger" onclick={discard}>Discard</button>
        <button class="ghost" onclick={() => (confirmDiscard = false)}>Keep editing</button>
      {:else}
        <button class="ghost" onclick={discard}>{changed ? 'Discard' : 'Close'}</button>
      {/if}
      <button class="primary" disabled={problems.length > 0 || (!changed && !isNew)} onclick={save}>
        {isNew ? 'Add to bundle' : 'Save to bundle'}
      </button>
    </div>
  </header>

  {#if problems.length}
    <ul class="problems">
      {#each problems as p (p)}<li>{p}</li>{/each}
    </ul>
  {/if}

  <div class="grid">
    <!-- Left: the song's details -->
    <div class="col">
      <section class="card">
        <h3>Song</h3>
        <label>Title <input bind:value={title} /></label>
        <label>Artist <input bind:value={artist} /></label>
        <label>
          Id
          {#if isNew}
            <input
              value={id}
              oninput={(e) => ((idEdited = true), (idText = e.currentTarget.value))}
              spellcheck="false"
            />
          {:else}
            <input value={id} disabled />
          {/if}
        </label>
        <p class="muted small">{isNew ? 'Made from the title and artist. It never changes once the song is in the songbook.' : "An id never changes: the queue and fixes files refer to it."}</p>
      </section>

      <section class="card">
        <h3>Lyrics · LRCLIB #{initial.lrcId}</h3>
        {#if lyricsError}
          <p class="error">Couldn't load them: {lyricsError} <button class="ghost" onclick={loadLyrics}>Try again</button></p>
        {:else if !fresh}
          <p class="muted">Loading from LRCLIB…</p>
        {:else}
          <p class="small">
            {fresh.track} — {fresh.artist} · {lines.length} lines · track {clock(fresh.duration)}
          </p>
          {#if lrclibChanged}
            <p class="flag">
              LRCLIB's lyrics have changed since this song was added. Check the timing, then take the new fingerprint.
              <button onclick={retakeFingerprint}>Use LRCLIB as it is now</button>
            </p>
          {:else}
            <p class="muted small">Fingerprint {lrcCheckValue?.hash ?? '—'} · stored, not the lyrics.</p>
          {/if}
        {/if}
      </section>

      <section class="card">
        <h3>Videos</h3>
        <div class="row">
          <a class="ghost" href={youtubeSearchUrl(`${artist} ${title}`)} target="_blank" rel="noopener">Search YouTube ↗</a>
          <span class="muted small">Pick an official video that allows embedding, then paste its link.</span>
        </div>
        <form class="row" onsubmit={addVideo}>
          <input class="grow" bind:value={videoInput} placeholder={videoId ? 'Paste a backup video link' : 'Paste the video link'} />
          <button type="submit" disabled={!videoInput.trim()}>{videoId ? 'Add backup' : 'Set video'}</button>
        </form>
        {#if videoError}<p class="error small">{videoError}</p>{/if}
        <ul class="videos">
          {#each [videoId, ...alts].filter(Boolean) as v, i (v)}
            <li>
              <img src={thumb(v)} alt="" />
              <span class="v-text">
                <span class="strong">{i === 0 ? 'Main video' : `Backup ${i}`}</span>
                <a class="muted small" href="https://www.youtube.com/watch?v={v}" target="_blank" rel="noopener">{v} ↗</a>
              </span>
              <span class="row">
                {#if i > 0}<button class="ghost small" onclick={() => makeMain(v)}>Make main</button>{/if}
                <button class="ghost small danger" onclick={() => removeVideo(v)}>Remove</button>
              </span>
            </li>
          {/each}
        </ul>
      </section>
    </div>

    <!-- Right: tuning -->
    <div class="col">
      <section class="card">
        <h3>Tuning</h3>
        <div class="preview">
          <Stage {playback} contained />
          {#if !previewing}
            <button class="play-over" disabled={!videoId || lines.length === 0} onclick={startPreview}>
              {videoId ? '▶ Play with lyrics' : 'Set a video first'}
            </button>
          {/if}
        </div>

        <div class="controls">
          <div class="row">
            <button disabled={!previewing} onclick={() => playback.toggle()}>{playback.playing ? 'Pause' : 'Play'} <kbd>Space</kbd></button>
            <button disabled={!previewing} onclick={() => playback.seek(playback.videoTime() - 5)}>−5 s</button>
            <button disabled={!previewing} onclick={() => playback.seek(playback.videoTime() + 5)}>+5 s</button>
            <button disabled={!previewing || !lines.length} onclick={() => jumpTo(lines.findIndex((l) => l[1].trim() !== ''))}>First line</button>
            <span class="muted small time">{clock(now, true)}</span>
          </div>

          <div class="row">
            <span class="label">Lyrics</span>
            <button onclick={() => nudge(-0.5)}>−0.5</button>
            <button onclick={() => nudge(-0.1)}>−0.1 <kbd>[</kbd></button>
            <input
              class="offset"
              bind:value={offsetText}
              onfocus={() => (offsetFocused = true)}
              onblur={() => ((offsetFocused = false), tryOffset())}
              onkeydown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur();
                if (e.key === 'Escape') ((offsetText = String(offset)), e.currentTarget.blur());
              }}
              inputmode="decimal"
              title="Type any offset: 62, -1.5 or 1:02. Enter to use it."
              aria-label="Lyrics offset in seconds"
            />
            <span class="muted small">s</span>
            <button onclick={() => nudge(0.1)}>+0.1 <kbd>]</kbd></button>
            <button onclick={() => nudge(0.5)}>+0.5</button>
            <span class="muted small">+ = lyrics later</span>
          </div>

          <div class="row">
            <span class="label">Status</span>
            <div class="seg">
              {#each SONG_STATUSES as s (s)}
                <button class:on={status === s} onclick={() => ((status = s), s === 'verified' && (todo = []))}>
                  {s === 'unchecked' ? 'Unchecked' : s === 'checked' ? 'Checked' : 'Verified ✓'}
                </button>
              {/each}
            </div>
            <span class="muted small">
              {status === 'unchecked' ? 'Hidden on the night.' : status === 'checked' ? 'The lyrics line up: it can be sung.' : 'Perfect: only touched again if a link breaks.'}
            </span>
          </div>
          {#if status !== 'verified'}
            <div class="row">
              <span class="label">Still needs</span>
              {#each TODO_KINDS as kind (kind)}
                <label class="checked">
                  <input
                    type="checkbox"
                    checked={todo.includes(kind)}
                    onchange={(e) => (todo = e.currentTarget.checked ? [...todo, kind] : todo.filter((k) => k !== kind))}
                  />
                  <span>{kind === 'video' ? 'a better video' : kind === 'lyrics' ? 'better lyrics' : 'parts split'}</span>
                </label>
              {/each}
            </div>
          {/if}
          <label>
            Note <span class="muted">(for you, in the workbench)</span>
            <input bind:value={note} maxlength="300" placeholder="e.g. the video has a skit in the middle" />
          </label>

          <div class="row">
            <span class="label">Ends</span>
            <span class="strong">{end === null ? 'at the end of the video' : clock(end, true)}</span>
            <button disabled={!previewing} onclick={setEndHere}>Set end here</button>
            {#if end !== null}<button class="ghost" onclick={() => (end = null)}>Clear</button>{/if}
          </div>
        </div>

        {#if lines.length}
          <ol class="lines">
            {#each lines as [t, text], i (i)}
              <li class:current={i === currentLine} class:gap={!text.trim()}>
                <button onclick={() => jumpTo(i)} disabled={!previewing}>
                  <span class="t">{clock(t + offset, true)}</span>
                  <span>{text || '·'}</span>
                </button>
              </li>
            {/each}
          </ol>
          <p class="muted small">Click a line to hear it from just before. Times are video time (lyric time + offset).</p>
        {/if}
      </section>
    </div>
  </div>

  <DuetEditor
    {lines}
    bind:parts
    bind:lineParts
    playingLine={previewing ? currentLine : -1}
    {offset}
    onJump={(i) => (previewing ? jumpTo(i) : startPreview().then(() => jumpTo(i)))}
  />
</div>

<style>
  .editor {
    display: grid;
    gap: 1em;
  }
  .head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 1em;
    flex-wrap: wrap;
  }
  .kicker {
    font-size: 0.75em;
    letter-spacing: 0.15em;
    text-transform: uppercase;
    color: #ffcc1a;
  }
  h2 {
    margin: 0.1em 0 0;
    font-size: 1.5em;
  }
  h2 span {
    font-weight: 400;
    color: #9a9ab0;
  }
  h3 {
    margin: 0 0 0.6em;
    font-size: 0.85em;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: #9a9ab0;
  }
  .grid {
    display: grid;
    grid-template-columns: minmax(18em, 1fr) minmax(24em, 1.4fr);
    gap: 1em;
    align-items: start;
  }
  @media (max-width: 60em) {
    .grid {
      grid-template-columns: 1fr;
    }
  }
  .col {
    display: grid;
    gap: 1em;
  }
  .card {
    padding: 1em;
    border-radius: 0.7em;
    background: #15151f;
    border: 1px solid #22223a;
    display: grid;
    gap: 0.6em;
  }
  label {
    display: grid;
    gap: 0.25em;
    font-size: 0.85em;
    color: #9a9ab0;
  }
  label input {
    font-size: 1.15em;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5em;
  }
  .grow {
    flex: 1;
    min-width: 10em;
  }
  .problems {
    margin: 0;
    padding: 0.6em 1em 0.6em 2em;
    border-radius: 0.6em;
    background: #2a1717;
    color: #ffb0b0;
    font-size: 0.9em;
  }
  .flag {
    margin: 0;
    padding: 0.6em 0.8em;
    border-radius: 0.5em;
    background: rgba(255, 204, 26, 0.12);
    color: #ffd95a;
    font-size: 0.9em;
    display: grid;
    gap: 0.5em;
    justify-items: start;
  }
  .videos {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 0.4em;
  }
  .videos li {
    display: grid;
    grid-template-columns: 5em 1fr auto;
    gap: 0.7em;
    align-items: center;
  }
  .videos img {
    width: 5em;
    aspect-ratio: 16 / 9;
    object-fit: cover;
    border-radius: 0.3em;
  }
  .v-text {
    display: grid;
  }
  .preview {
    position: relative;
    aspect-ratio: 16 / 9;
    border-radius: 0.5em;
    overflow: hidden;
    background: #000;
  }
  .play-over {
    position: absolute;
    inset: 0;
    margin: auto;
    width: fit-content;
    height: fit-content;
    padding: 0.8em 1.6em;
    border-radius: 2em;
    border: 0;
    background: #ffcc1a;
    color: #111;
    font-weight: 800;
    font-size: 1.1em;
    z-index: 5;
  }
  .play-over:disabled {
    background: #33334d;
    color: #9a9ab0;
  }
  .controls {
    display: grid;
    gap: 0.5em;
  }
  .label {
    width: 3.5em;
    font-size: 0.85em;
    color: #9a9ab0;
  }
  .checked {
    display: flex;
    align-items: center;
    gap: 0.5em;
    font-size: 0.95em;
    color: #ececf3;
    cursor: pointer;
  }
  .checked input {
    width: 1.1em;
    height: 1.1em;
    accent-color: #7ee08a;
  }
  .offset {
    width: 5.5em;
    text-align: center;
    font-weight: 800;
    font-variant-numeric: tabular-nums;
  }
  .time {
    margin-left: auto;
    font-variant-numeric: tabular-nums;
  }
  .lines {
    list-style: none;
    margin: 0;
    padding: 0;
    max-height: 20em;
    overflow-y: auto;
    border-top: 1px solid #22223a;
  }
  .lines button {
    width: 100%;
    display: grid;
    grid-template-columns: 4.5em 1fr;
    gap: 0.6em;
    text-align: left;
    background: transparent;
    border: 0;
    border-radius: 0.3em;
    padding: 0.25em 0.4em;
    font-size: 0.9em;
  }
  .lines li.current button {
    background: rgba(255, 204, 26, 0.15);
    color: #fff;
  }
  .lines li.gap button {
    color: #66667e;
  }
  .t {
    color: #8a8aa0;
    font-variant-numeric: tabular-nums;
  }
  .strong {
    font-weight: 650;
  }
  .error {
    color: #ff8f8f;
  }
  .seg {
    display: inline-flex;
    gap: 0.25em;
  }
  .seg button.on {
    background: #ffcc1a;
    border-color: #ffcc1a;
    color: #111;
  }
</style>
