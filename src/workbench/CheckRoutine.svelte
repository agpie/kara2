<script lang="ts">
  // The Check tab's routine: each song in the run in turn, played from just
  // before its first line. If the lyrics line up, mark it checked (Y), or
  // verified (V) if it's perfect as it is; tick what it still needs. Then the
  // next one starts. If not, type an offset to try (62, -1.5, 1:02) and it
  // plays that line again; Tap (T) sets it from the moment the singing starts.
  // Duets and bad videos go to the full editor (E) and come back here.
  import { onMount } from 'svelte';
  import { DATA_FORMAT, TODO_KINDS, type IndexEntry, type PlayFile, type SongFile, type Todo } from '../shared/schema.ts';
  import { parseSeconds } from '../shared/songs.ts';
  import { INTRO_LEAD, Playback } from '../host/playback.svelte.ts';
  import Stage from '../host/Stage.svelte';
  import { inRun, type Bench, type CheckSession } from './bench.svelte.ts';

  interface Props {
    bench: Bench;
    session: CheckSession;
    /** Open this song in the full editor (parts, videos, end). */
    onEdit: (song: SongFile) => void;
    onExit: () => void;
  }
  let { bench, session, onEdit, onExit }: Props = $props();

  const playback = new Playback();

  let song = $state<SongFile | null>(null);
  let offset = $state(0);
  let todo = $state<Todo[]>([]);
  let note = $state('');
  let offsetText = $state('');
  let offsetEl = $state<HTMLInputElement>();
  let offsetFocused = $state(false);
  let error = $state<string | null>(null);
  let problem = $state<string | null>(null);
  /** The song that has been jumped to its first line since it loaded. */
  let jumpedFor: string | null = null;
  let now = $state(0);
  let loadToken = 0;
  /** What was handed to the player for this song, to play it again if it ends. */
  let loaded: { entry: IndexEntry; play: PlayFile } | null = null;

  const lines = $derived(playback.lyrics?.lines ?? []);
  const firstIndex = $derived(lines.findIndex(([, text]) => text.trim() !== ''));
  /** A line about two thirds in, to check the timing holds later on. */
  const laterIndex = $derived.by(() => {
    const sung = lines.map((l, i) => [l, i] as const).filter(([[, text]]) => text.trim() !== '');
    return sung.length ? sung[Math.floor(sung.length * 0.65)]![1] : -1;
  });
  const currentLine = $derived.by(() => {
    const t = now - offset;
    let found = -1;
    for (let i = 0; i < lines.length; i++) if (lines[i]![0] <= t) found = i;
    return found;
  });
  /** How much longer the video is than the track: often the length of a music video's intro. */
  const extra = $derived(
    song?.duration && playback.videoDuration > 0 ? Math.round(playback.videoDuration - song.duration) : null,
  );
  const manyArtists = $derived(!!song && !song.parts && /,|&| x | feat\.?|with /i.test(`${song.artist} ${song.title}`));
  const backupPlaying = $derived(!!song && !!playback.videoId && playback.videoId !== song.videoId);

  onMount(() => {
    const timer = setInterval(() => (now = playback.videoTime()), 150);
    playback.onEnded = (_song, reason) => {
      if (reason === 'unplayable') problem = "None of this song's videos would play. Open it in the editor to paste a new one.";
      // Played to the end (or past it): load it again, ready for the next try.
      else if (reason === 'finished') void replay();
    };
    void load();
    return () => clearInterval(timer);
  });

  // The lyrics follow the offset as it changes.
  $effect(() => {
    playback.offset = offset;
  });
  $effect(() => {
    const o = offset;
    if (!offsetFocused) offsetText = String(o);
  });
  // Once the song is playing and its lyrics are in, go to just before the first line.
  $effect(() => {
    const id = song?.id;
    if (!id || jumpedFor === id || playback.song?.play.id !== id) return;
    if (playback.started && !playback.adPlaying && playback.lyrics && firstIndex >= 0) {
      jumpedFor = id;
      toFirstLine();
    }
  });

  async function load() {
    const token = ++loadToken;
    error = null;
    problem = null;
    jumpedFor = null;
    song = null;
    loaded = null;
    const id = session.current;
    if (!id) {
      playback.stop();
      return;
    }
    try {
      const s = await bench.openSong(id);
      if (token !== loadToken) return;
      if (!inRun(session.mode, s)) {
        // Done meanwhile (in the editor): move on.
        session.next();
        void load();
        return;
      }
      song = s;
      offset = s.offset;
      todo = [...s.todo];
      note = s.note ?? '';
      while (!playback.ready) await new Promise((r) => setTimeout(r, 100));
      if (token !== loadToken) return;
      const entry: IndexEntry = {
        id: s.id,
        title: s.title,
        artist: s.artist,
        length: s.end ?? s.duration,
        parts: s.parts?.length ?? 0,
        videoId: s.videoId,
        status: s.status,
        todo: s.todo,
      };
      const play: PlayFile = {
        format: DATA_FORMAT,
        id: s.id,
        videoId: s.videoId,
        altVideoIds: s.altVideoIds,
        lrcId: s.lrcId,
        lrcCheck: s.lrcCheck,
        offset: s.offset,
        end: s.end,
        parts: s.parts,
        lineParts: s.lineParts,
        duration: s.duration,
        status: s.status,
        todo: s.todo,
        note: s.note,
        added: s.added,
      };
      loaded = { entry, play };
      await playback.play(entry, { play });
      playback.offset = offset;
    } catch (e) {
      if (token === loadToken) error = (e as Error).message;
    }
  }

  /** Loads the song again after it ended; it goes to the first line once it plays. */
  async function replay() {
    if (!loaded || !song || loaded.play.id !== song.id) return;
    jumpedFor = null;
    await playback.play(loaded.entry, { play: { ...loaded.play, offset } });
    playback.offset = offset;
  }

  // ------------------------------------------------------------ trying offsets

  /** True if lyric time `t` lands after the end of the video at this offset. */
  function pastTheEnd(t: number): boolean {
    return playback.videoDuration > 0 && t + offset > playback.videoDuration - 1;
  }

  function toFirstLine() {
    const first = lines[firstIndex];
    if (!first) return;
    if (pastTheEnd(first[0])) {
      problem = `At ${signed(offset)} s the first line would come after the end of the video.`;
      return;
    }
    problem = null;
    playback.seekToLine(firstIndex, INTRO_LEAD);
    if (!playback.playing) playback.toggle();
  }

  function toLaterLine() {
    const later = lines[laterIndex];
    if (!later || pastTheEnd(later[0])) return;
    playback.seekToLine(laterIndex, 3);
    if (!playback.playing) playback.toggle();
  }

  function fromStart() {
    playback.seek(0);
    if (!playback.playing) playback.toggle();
  }

  function setOffset(value: number) {
    offset = Math.round(value * 10) / 10;
    offsetText = String(offset);
    toFirstLine();
  }

  /** Enter in the offset box: try the typed offset from just before the first line. */
  function tryTyped() {
    const value = parseSeconds(offsetText);
    if (value === null) {
      offsetText = String(offset);
      return;
    }
    setOffset(value);
  }

  /** T: the first line starts now. */
  function tap() {
    const first = lines[firstIndex];
    if (!first || !playback.started) return;
    setOffset(playback.videoTime() - first[0]);
  }

  function nudge(by: number) {
    offset = Math.round((offset + by) * 10) / 10;
  }

  // ------------------------------------------------------------ moving on

  /** Y: the lyrics line up (checked, with any to-dos ticked); V: perfect as it is (verified). */
  function aligned(status: 'checked' | 'verified' = 'checked') {
    if (!song) return;
    if (status === 'verified' && todo.length) return;
    let videos = [song.videoId, ...song.altVideoIds];
    // The main video wouldn't play but a backup did: that one becomes the main video.
    if (backupPlaying && playback.videoId && videos.includes(playback.videoId)) {
      videos = [playback.videoId, ...videos.filter((v) => v !== playback.videoId)];
    }
    bench.keep({
      ...song,
      offset: Math.round(offset * 10) / 10,
      videoId: videos[0]!,
      altVideoIds: videos.slice(1),
      status,
      todo: status === 'verified' ? [] : TODO_KINDS.filter((k) => todo.includes(k)),
      note: note.trim() || null,
    });
    session.done++;
    session.next();
    void load();
  }

  function skip() {
    session.next();
    void load();
  }

  function back() {
    if (session.at === 0) return;
    session.back();
    void load();
  }

  function edit() {
    if (!song) return;
    playback.stop();
    onEdit({ ...song, offset: Math.round(offset * 10) / 10, todo: TODO_KINDS.filter((k) => todo.includes(k)), note: note.trim() || null });
  }

  function onKey(event: KeyboardEvent) {
    const target = event.target;
    if (target instanceof Element && target.closest('input, textarea, select')) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (!song) return;

    // Typing a number anywhere starts a new offset in the box.
    if (/^[0-9.+-]$/.test(event.key)) {
      offsetFocused = true;
      offsetText = event.key;
      offsetEl?.focus();
      event.preventDefault();
      return;
    }
    const step = event.shiftKey ? 0.5 : 0.1;
    switch (event.key) {
      case ' ':
        playback.toggle();
        break;
      case 'y':
      case 'Y':
        aligned();
        break;
      case 'v':
      case 'V':
        aligned('verified');
        break;
      case 'r':
      case 'R':
        toFirstLine();
        break;
      case 'l':
      case 'L':
        toLaterLine();
        break;
      case 't':
      case 'T':
        tap();
        break;
      case 'e':
      case 'E':
        edit();
        break;
      case 's':
      case 'S':
      case 'ArrowRight':
        skip();
        break;
      case 'ArrowLeft':
        back();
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

  const clock = (s: number | null | undefined) => {
    if (s == null || !Number.isFinite(s)) return '–:––';
    const sign = s < 0 ? '−' : '';
    const a = Math.abs(s);
    const m = Math.floor(a / 60);
    return `${sign}${m}:${(a - m * 60).toFixed(1).padStart(4, '0')}`;
  };
  const signed = (x: number) => `${x > 0 ? '+' : ''}${x}`;
</script>

<svelte:window onkeydown={onKey} />

<div class="check">
  <header class="head">
    <div>
      <div class="kicker">
        {session.mode === 'unchecked' ? 'Checking' : session.mode === 'verify' ? 'Verifying' : 'To-dos'} ·
        {Math.min(session.at + 1, session.ids.length)} of {session.ids.length} · {session.done} marked this run
      </div>
      {#if song}
        <h2>{song.title} <span>— {song.artist}</span></h2>
      {:else if session.finished}
        <h2>All done</h2>
      {:else}
        <h2 class="muted">Loading…</h2>
      {/if}
    </div>
    <div class="row">
      <button class="ghost" disabled={session.at === 0} onclick={back}>← Back</button>
      <button class="ghost" onclick={onExit}>Stop checking</button>
    </div>
  </header>

  {#if session.finished}
    <section class="card">
      <p>That's every song in this run. {session.done} {session.done === 1 ? 'song is' : 'songs are'} in the bundle, marked.</p>
      <p class="muted small">Download the bundle from the Bundle tab and push it with <code>npm run add-songs</code>.</p>
      <div class="row"><button class="primary" onclick={onExit}>Done</button></div>
    </section>
  {:else}
    <div class="grid">
      <div class="preview">
        <Stage {playback} contained />
      </div>

      <section class="card panel">
        {#if error}<p class="error">Couldn't open it: {error}</p>{/if}
        {#if problem}<p class="flag">{problem}</p>{/if}
        {#if playback.lyricsStatus === 'missing'}<p class="flag">LRCLIB has no synced lyrics for this record any more. Open it in the editor.</p>{/if}
        {#if playback.lyricsChanged}<p class="flag">LRCLIB's lyrics have changed since this song was added. Open it in the editor to check them.</p>{/if}

        <div class="offset-row">
          <label for="check-offset">Offset</label>
          <input
            id="check-offset"
            bind:this={offsetEl}
            bind:value={offsetText}
            onfocus={() => (offsetFocused = true)}
            onblur={() => (offsetFocused = false)}
            onkeydown={(e) => {
              if (e.key === 'Enter') {
                tryTyped();
                e.currentTarget.blur();
                e.preventDefault();
              } else if (e.key === 'Escape') {
                offsetText = String(offset);
                e.currentTarget.blur();
              }
            }}
            inputmode="decimal"
            autocomplete="off"
            aria-describedby="offset-help"
          />
          <span class="muted">s</span>
          <button class="primary" disabled={!song} onclick={tryTyped}>Try <kbd>Enter</kbd></button>
        </div>
        <p id="offset-help" class="muted small">
          Just type a number (62, −1.5 or 1:02) and press Enter: it plays from {INTRO_LEAD} s before the first line.
          + = lyrics later. <kbd>[</kbd> <kbd>]</kbd> fine-tune by 0.1.
        </p>

        {#if extra !== null && Math.abs(extra) >= 4}
          {#if extra > 0}
            <p class="hint">
              The video is {extra} s longer than the track, often an intro.
              <button disabled={offset === extra} onclick={() => setOffset(extra)}>Try {signed(extra)}</button>
            </p>
          {:else}
            <p class="hint">The video is {-extra} s shorter than the track: it may be an edit that cuts part of the song. Check a later line too.</p>
          {/if}
        {/if}

        <div class="row">
          <button disabled={!playback.started} onclick={toFirstLine}>First line again <kbd>R</kbd></button>
          <button disabled={!playback.started} onclick={tap} title="Press as the first line starts">Tap first line <kbd>T</kbd></button>
          <button disabled={!playback.started || laterIndex < 0} onclick={toLaterLine}>A later line <kbd>L</kbd></button>
          <button disabled={!playback.started} onclick={fromStart}>From the start</button>
          <button disabled={!song} onclick={() => playback.toggle()}>{playback.playing ? 'Pause' : 'Play'} <kbd>Space</kbd></button>
        </div>

        <dl class="facts">
          <dt>Video</dt>
          <dd>{clock(now)} of {clock(playback.videoDuration || null)}</dd>
          <dt>First line</dt>
          <dd>{firstIndex >= 0 ? `${clock(lines[firstIndex]![0] + offset)} in the video` : '—'}</dd>
          <dt>Singing now</dt>
          <dd class="sung">{currentLine >= 0 ? lines[currentLine]![1] || '·' : '—'}</dd>
        </dl>

        {#if manyArtists}
          <p class="hint">Several artists: if it's a duet, open it in the editor to split the parts.</p>
        {/if}
        {#if backupPlaying}
          <p class="hint">The main video wouldn't play; a backup is playing. Marking it checked makes the backup the main video.</p>
        {/if}

        <div class="todo">
          <span class="label">Still needs</span>
          {#each TODO_KINDS as kind (kind)}
            <button
              class="chip"
              class:on={todo.includes(kind)}
              aria-pressed={todo.includes(kind)}
              onclick={() => (todo = todo.includes(kind) ? todo.filter((k) => k !== kind) : [...todo, kind])}
            >
              {kind === 'video' ? 'A better video' : kind === 'lyrics' ? 'Better lyrics' : 'Parts split'}
            </button>
          {/each}
          <input class="note" bind:value={note} maxlength="300" placeholder="A note for later (optional)" />
        </div>

        <div class="actions">
          <button class="primary big" disabled={!song} onclick={() => aligned()} title="The lyrics line up: it can be sung. Keeps the to-dos ticked above.">✓ Lines up <kbd>Y</kbd></button>
          <button
            class="verify big"
            disabled={!song || todo.length > 0}
            onclick={() => aligned('verified')}
            title={todo.length ? 'Untick the to-dos first: verified means nothing left to do' : 'Perfect as it is: only touched again if a link breaks'}
          >✓ Verified <kbd>V</kbd></button>
          <button disabled={!song} onclick={edit}>Open in editor <kbd>E</kbd></button>
          <button class="ghost" disabled={!song} onclick={skip}>Skip for now <kbd>S</kbd></button>
        </div>
      </section>
    </div>
  {/if}
</div>

<style>
  .check {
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
    letter-spacing: 0.12em;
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
  .grid {
    display: grid;
    grid-template-columns: minmax(0, 1.7fr) minmax(20em, 1fr);
    gap: 1em;
    align-items: start;
  }
  @media (max-width: 60em) {
    .grid {
      grid-template-columns: 1fr;
    }
  }
  .preview {
    position: relative;
    aspect-ratio: 16 / 9;
    border-radius: 0.6em;
    overflow: hidden;
    background: #000;
  }
  .card {
    padding: 1em;
    border-radius: 0.7em;
    background: #15151f;
    border: 1px solid #22223a;
    display: grid;
    gap: 0.7em;
    align-content: start;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5em;
    align-items: center;
  }
  .offset-row {
    display: flex;
    align-items: center;
    gap: 0.5em;
  }
  .offset-row label {
    font-weight: 700;
  }
  .offset-row input {
    width: 7em;
    font-size: 1.4em;
    font-weight: 800;
    text-align: center;
    font-variant-numeric: tabular-nums;
  }
  .offset-row input:focus {
    outline: 2px solid #ffcc1a;
  }
  .hint {
    margin: 0;
    padding: 0.5em 0.7em;
    border-radius: 0.5em;
    background: #1d1d2c;
    font-size: 0.9em;
    color: #c8c8da;
    display: flex;
    flex-wrap: wrap;
    gap: 0.5em;
    align-items: center;
  }
  .flag {
    margin: 0;
    padding: 0.6em 0.8em;
    border-radius: 0.5em;
    background: rgba(255, 204, 26, 0.12);
    color: #ffd95a;
    font-size: 0.9em;
  }
  .facts {
    margin: 0;
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 0.25em 0.9em;
    font-size: 0.9em;
  }
  .facts dt {
    color: #9a9ab0;
  }
  .facts dd {
    margin: 0;
    font-variant-numeric: tabular-nums;
    min-width: 0;
  }
  .sung {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5em;
    padding-top: 0.6em;
    border-top: 1px solid #22223a;
  }
  .todo {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4em;
    align-items: center;
  }
  .todo .label {
    font-size: 0.85em;
    color: #9a9ab0;
    margin-right: 0.2em;
  }
  .chip {
    border-radius: 2em;
    padding: 0.3em 0.8em;
    font-size: 0.85em;
  }
  .chip.on {
    background: #3a2f10;
    border-color: #ffcc1a;
    color: #ffd95a;
  }
  .note {
    flex: 1 1 100%;
    font-size: 0.9em;
  }
  .verify {
    background: #1d2a1f;
    border-color: #4f8a5a;
    color: #a8f0b4;
    font-weight: 700;
  }
  .big {
    font-size: 1.1em;
    padding: 0.55em 1.1em;
  }
  .error {
    color: #ff8f8f;
    margin: 0;
  }
  code {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  }
</style>
