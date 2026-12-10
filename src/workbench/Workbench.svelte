<script lang="ts">
  // #/workbench — keeping the songbook up to date, at home. Add a song
  // (LRCLIB, video, tuning), fix one already in the songbook, review a
  // night's fixes, and download the songs bundle for `npm run add-songs`.
  import { onMount } from 'svelte';
  import type { LrclibRecord } from '../shared/lrc.ts';
  import type { SongFile } from '../shared/schema.ts';
  import { songId } from '../shared/slug.ts';
  import { Songbook } from '../shared/songbook.ts';
  import type { FixResult } from '../shared/songs.ts';
  import { Bench, CheckSession, type CheckMode, type LoadedFix } from './bench.svelte.ts';
  import CheckRoutine from './CheckRoutine.svelte';
  import LrclibSearch from './LrclibSearch.svelte';
  import SongEditor from './SongEditor.svelte';

  type Tab = 'add' | 'check' | 'songbook' | 'fixes' | 'bundle';

  const bench = new Bench();
  let tab = $state<Tab>('add');
  let editing = $state<{ song: SongFile; isNew: boolean; key: number } | null>(null);
  /** A run through the unchecked songs, kept while a song from it is open in the editor. */
  let checking = $state<CheckSession | null>(null);
  let query = $state('');
  let notice = $state<string | null>(null);
  let noticeTimer: ReturnType<typeof setTimeout> | undefined;
  let previews = $state<Record<string, FixResult | null>>({});
  let fileInput = $state<HTMLInputElement>();

  const book = $derived(new Songbook([...bench.songs.values()]));
  const listed = $derived(query.trim() ? book.search(query, 200) : book.browse('title').flatMap((l) => l.songs));
  const existing = $derived(new Set([...bench.songs.values()].map((s) => `${s.title}|${s.artist}`.toLowerCase())));
  const pendingFixes = $derived(bench.fixes.filter((f) => f.status === 'pending'));
  /** The songs each kind of check run would go through. */
  const runs = $derived.by(() => {
    void bench.drafts;
    const none = { unchecked: [], verify: [], todo: [] };
    if (!bench.loaded) return none as Record<CheckMode, string[]>;
    return { unchecked: bench.idsFor('unchecked'), verify: bench.idsFor('verify'), todo: bench.idsFor('todo') };
  });
  const unchecked = $derived(runs.unchecked);
  const TODO_LABEL = { video: 'needs video', lyrics: 'needs lyrics', parts: 'needs parts' } as const;

  onMount(() => {
    void bench.load();
  });

  // Work out what each pending fix would change, as the songs stand now.
  $effect(() => {
    const list = pendingFixes;
    void bench.drafts.length;
    for (const loaded of list) {
      const key = fixKey(loaded);
      void bench.previewFix(loaded).then((result) => (previews = { ...previews, [key]: result }));
    }
  });

  function say(message: string) {
    notice = message;
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => (notice = null), 3500);
  }

  function edit(song: SongFile, isNew: boolean) {
    editing = { song, isNew, key: Date.now() };
  }

  function pick(record: LrclibRecord) {
    const today = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    edit(
      {
        id: songId(record.trackName, record.artistName),
        title: record.trackName,
        artist: record.artistName,
        videoId: '',
        altVideoIds: [],
        lrcId: record.id,
        lrcCheck: null,
        offset: 0,
        end: null,
        duration: null,
        parts: null,
        lineParts: null,
        status: 'unchecked',
        todo: [],
        note: null,
        added: `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`,
      },
      true,
    );
  }

  async function openPublished(id: string) {
    try {
      edit(await bench.openSong(id), !bench.songs.has(id));
    } catch (error) {
      say(`Couldn't open it: ${(error as Error).message}`);
    }
  }

  function done(saved: boolean) {
    const title = editing?.song.title;
    editing = null;
    if (checking) return; // back to the check routine, at the same song
    if (saved) say(`${title} is in the bundle. Download it from the Bundle tab when you're done.`);
  }

  function startChecking(mode: CheckMode) {
    const ids = runs[mode];
    if (!ids.length) return;
    checking = new CheckSession(mode, ids);
  }

  async function loadFixes(event: Event) {
    const files = [...((event.currentTarget as HTMLInputElement).files ?? [])];
    for (const file of files) {
      try {
        const n = await bench.loadFixesFile(file);
        say(`${file.name}: ${n} ${n === 1 ? 'fix' : 'fixes'} to review`);
      } catch (error) {
        say((error as Error).message);
      }
    }
    if (fileInput) fileInput.value = '';
  }

  function keepFix(loaded: LoadedFix, result: FixResult) {
    bench.keep(result.song);
    bench.setFixStatus(loaded, 'kept');
    say(`Kept: ${bench.songs.get(loaded.fix.songId)?.title ?? loaded.fix.songId} is in the bundle`);
  }

  function openFix(loaded: LoadedFix, result: FixResult) {
    bench.setFixStatus(loaded, 'kept');
    edit(result.song, false);
  }

  const fixKey = (f: LoadedFix) => `${f.fix.songId}|${f.file}|${f.fix.updatedAt}`;
  const title = (id: string) => bench.songs.get(id)?.title ?? bench.draft(id)?.song.title ?? id;
  const thumb = (v: string) => `https://i.ytimg.com/vi/${v}/mqdefault.jpg`;
</script>

<div class="bench">
  <header class="top">
    <div class="brand">kara2 <span>workbench</span></div>
    {#if !editing}
      <nav class="tabs">
        <button class:on={tab === 'add'} onclick={() => (tab = 'add')}>Add a song</button>
        <button class:on={tab === 'check'} onclick={() => (tab = 'check')}>
          Check {#if unchecked.length}<span class="count warn">{unchecked.length}</span>{/if}
        </button>
        <button class:on={tab === 'songbook'} onclick={() => (tab = 'songbook')}>Songbook <span class="count">{bench.songs.size}</span></button>
        <button class:on={tab === 'fixes'} onclick={() => (tab = 'fixes')}>
          Fixes {#if pendingFixes.length}<span class="count warn">{pendingFixes.length}</span>{/if}
        </button>
        <button class:on={tab === 'bundle'} onclick={() => (tab = 'bundle')}>
          Bundle {#if bench.drafts.length}<span class="count hot">{bench.drafts.length}</span>{/if}
        </button>
      </nav>
    {/if}
    <a class="ghost" href="#/host">Host ↗</a>
  </header>

  <main>
    {#if bench.loadError}
      <p class="error">Couldn't load the songbook: {bench.loadError}</p>
    {:else if !bench.loaded}
      <p class="muted">Loading…</p>
    {:else if editing}
      {#key editing.key}
        <SongEditor {bench} initial={editing.song} isNew={editing.isNew} onDone={done} />
      {/key}
    {:else if tab === 'add'}
      <section class="panel">
        <h2>Add a song</h2>
        <ol class="steps">
          <li><b>Find it on LRCLIB.</b> Only records with synced lyrics can be used.</li>
          <li><b>Pick its video</b> on YouTube and paste the link, plus any backups.</li>
          <li><b>Tune it:</b> play it with the lyrics, nudge the timing, set where it ends.</li>
          <li><b>Add it to the bundle,</b> then download the bundle and push it.</li>
        </ol>
        <LrclibSearch onPick={pick} {existing} />
      </section>
    {:else if tab === 'check'}
      {#if checking}
        <CheckRoutine
          {bench}
          session={checking}
          onEdit={(song) => edit(song, !bench.songs.has(song.id))}
          onExit={() => {
            const n = checking?.done ?? 0;
            checking = null;
            if (n) say(`${n} ${n === 1 ? 'song' : 'songs'} checked: they're in the bundle.`);
          }}
        />
      {:else}
        <section class="panel">
          <h2>Check songs</h2>
          <div class="runs">
            <div class="run">
              <div><b>{runs.unchecked.length}</b> unchecked</div>
              <p class="muted small">New songs. Hidden on the night until they're checked.</p>
              <button class="primary" disabled={!runs.unchecked.length} onclick={() => startChecking('unchecked')}>Check them</button>
            </div>
            <div class="run">
              <div><b>{runs.verify.length}</b> checked, not verified</div>
              <p class="muted small">They can be sung. Verify the perfect ones, or note what they still need.</p>
              <button disabled={!runs.verify.length} onclick={() => startChecking('verify')}>Go through them</button>
            </div>
            <div class="run">
              <div><b>{runs.todo.length}</b> with to-dos</div>
              <p class="muted small">Checked, but they need a better video, better lyrics or their parts split.</p>
              <button disabled={!runs.todo.length} onclick={() => startChecking('todo')}>Work through them</button>
            </div>
          </div>
          <ol class="steps">
            <li><b>Each song plays from 5 s before its first line.</b> Listen to it come in.</li>
            <li><b>Lines up?</b> <kbd>Y</kbd> marks it checked, keeping any to-dos you've ticked. <kbd>V</kbd> marks it verified: perfect, nothing left to do.</li>
            <li><b>Not quite?</b> Type an offset (62, −1.5 or 1:02) and press <kbd>Enter</kbd> to hear it again, or press <kbd>T</kbd> as the singing starts.</li>
            <li><b>A duet, or a bad video?</b> <kbd>E</kbd> opens it in the editor; you come back here after.</li>
          </ol>
          <p class="muted small">Marked songs go into the bundle, like any edit. Download it from the Bundle tab when you stop. A verified song shows a grey tick in the songbook on the night.</p>
        </section>
      {/if}
    {:else if tab === 'songbook'}
      <section class="panel">
        <div class="row between">
          <h2>Songbook</h2>
          <input class="search" type="search" bind:value={query} placeholder="Search the songbook" />
        </div>
        <p class="muted small">Open a song to retune it, change its videos or take a new LRCLIB fingerprint. Changes go into the bundle.</p>
        <ul class="songs">
          {#each listed as song (song.id)}
            {@const draft = bench.draft(song.id)}
            {@const standing = bench.standing(song.id)}
            <li>
              <img src={thumb(song.videoId)} alt="" loading="lazy" />
              <span class="s-text"><span class="strong">{song.title}</span><span class="muted">{song.artist}</span></span>
              {#if draft}<span class="tag">changed in bundle</span>{/if}
              {#if standing.status === 'unchecked'}<span class="tag dim">unchecked</span>
              {:else if standing.status === 'verified'}<span class="tag ok">verified ✓</span>{/if}
              {#each standing.todo as t (t)}<span class="tag warn">{TODO_LABEL[t]}</span>{/each}
              <button onclick={() => openPublished(song.id)}>Open</button>
            </li>
          {:else}
            <li class="muted">No songs match "{query}".</li>
          {/each}
        </ul>
      </section>
    {:else if tab === 'fixes'}
      <section class="panel">
        <div class="row between">
          <h2>Fixes from a night</h2>
          <label class="file">
            <input bind:this={fileInput} type="file" accept=".json,application/json" multiple onchange={loadFixes} />
            <span class="primary">Load fixes file…</span>
          </label>
        </div>
        <p class="muted small">
          The host's "Download fixes" saves <code>kara2-fixes-YYYY-MM-DD.json</code>. Load it here, then keep each fix
          (it goes into the bundle), open it to check first, or drop it.
        </p>

        {#if pendingFixes.length === 0}
          <p class="muted">No fixes waiting.</p>
        {:else}
          <ul class="fixes">
            {#each pendingFixes as loaded (fixKey(loaded))}
              {@const result = previews[fixKey(loaded)]}
              <li>
                <div class="f-head">
                  <span class="strong">{title(loaded.fix.songId)}</span>
                  <span class="muted small">from {loaded.file}</span>
                </div>
                {#if result === undefined}
                  <p class="muted small">Working it out…</p>
                {:else if result === null}
                  <p class="error small">This song isn't in the songbook any more.</p>
                  <div class="row"><button class="ghost" onclick={() => bench.setFixStatus(loaded, 'dropped')}>Drop</button></div>
                {:else}
                  {#if result.changes.length}
                    <ul class="changes">{#each result.changes as c (c)}<li>{c}</li>{/each}</ul>
                  {/if}
                  {#if result.attention.length}
                    <ul class="attention">{#each result.attention as a (a)}<li>{a}</li>{/each}</ul>
                  {/if}
                  {#if !result.changes.length && !result.attention.length}
                    <p class="muted small">Nothing to change: the song file already has this.</p>
                  {/if}
                  <div class="row">
                    <button class="primary" disabled={result.attention.length > 0 || result.changes.length === 0} onclick={() => keepFix(loaded, result)}>Keep</button>
                    <button onclick={() => openFix(loaded, result)}>Open to check</button>
                    <button class="ghost" onclick={() => bench.setFixStatus(loaded, 'dropped')}>Drop</button>
                  </div>
                {/if}
              </li>
            {/each}
          </ul>
        {/if}
        {#if bench.fixes.some((f) => f.status !== 'pending')}
          <button class="ghost small" onclick={() => bench.clearReviewedFixes()}>Clear reviewed fixes</button>
        {/if}
      </section>
    {:else}
      <section class="panel">
        <div class="row between">
          <h2>Bundle</h2>
          <div class="row">
            <button class="primary" disabled={!bench.drafts.length} onclick={() => bench.downloadBundle()}>Download bundle</button>
            {#if bench.drafts.length}<button class="ghost danger" onclick={() => bench.clearDrafts()}>Clear</button>{/if}
          </div>
        </div>
        {#if bench.drafts.length === 0}
          <p class="muted">Empty. Songs you add or change go here.</p>
        {:else}
          <ul class="songs">
            {#each bench.drafts as d (d.song.id)}
              <li>
                <img src={thumb(d.song.videoId)} alt="" loading="lazy" />
                <span class="s-text"><span class="strong">{d.song.title}</span><span class="muted">{d.song.artist}</span></span>
                <span class="tag" class:new={d.kind === 'new'}>{d.kind === 'new' ? 'new' : 'changed'} · {d.song.status}{d.song.todo.length ? ` · needs ${d.song.todo.join(', ')}` : ''}</span>
                <span class="row">
                  <button onclick={() => edit(structuredClone($state.snapshot(d.song)), d.kind === 'new')}>Open</button>
                  <button class="ghost danger" onclick={() => bench.removeDraft(d.song.id)}>Remove</button>
                </span>
              </li>
            {/each}
          </ul>
        {/if}
        <div class="how">
          <h3>Then, in the repo</h3>
          <pre><code>npm run add-songs ~/Downloads/kara2-songs-YYYY-MM-DD.json
git add catalog/songs && git commit -m "Add songs" && git push</code></pre>
          <p class="muted small">The script checks the whole catalog before writing anything. GitHub Actions rebuilds the songbook after the push.</p>
        </div>
      </section>
    {/if}
  </main>

  {#if notice}<div class="toast" role="status">{notice}</div>{/if}
</div>

<style>
  .bench {
    font-size: clamp(13px, min(1.05vw, 1.9vh), 17px);
    min-height: 100dvh;
    background: #0b0b12;
    color: #ececf3;
  }
  .bench :global(button),
  .bench :global(input),
  .bench :global(a.ghost) {
    font: inherit;
    color: inherit;
  }
  .bench :global(button) {
    cursor: pointer;
    background: #22223a;
    border: 1px solid #33334d;
    border-radius: 0.45em;
    padding: 0.4em 0.8em;
  }
  .bench :global(button:hover:not(:disabled)) {
    background: #2e2e4c;
  }
  .bench :global(button:disabled) {
    opacity: 0.35;
    cursor: default;
  }
  .bench :global(input:not([type='file'])) {
    padding: 0.5em 0.7em;
    border-radius: 0.45em;
    border: 1px solid #3a3a55;
    background: #0a0a12;
  }
  .bench :global(input:disabled) {
    color: #8a8aa0;
  }
  .bench :global(.primary) {
    background: #ffcc1a;
    border: 1px solid #ffcc1a;
    color: #111;
    font-weight: 750;
    border-radius: 0.45em;
    padding: 0.4em 0.9em;
  }
  .bench :global(button.primary:hover:not(:disabled)) {
    background: #ffd84d;
  }
  .bench :global(.ghost) {
    background: transparent;
    border: 1px solid #3a3a55;
    border-radius: 0.45em;
    padding: 0.4em 0.8em;
    text-decoration: none;
    display: inline-block;
  }
  .bench :global(.danger) {
    color: #ff8f8f;
  }
  .bench :global(.muted) {
    color: #9a9ab0;
  }
  .bench :global(.small) {
    font-size: 0.85em;
  }
  .bench :global(kbd) {
    font: inherit;
    font-size: 0.78em;
    padding: 0 0.35em;
    border-radius: 0.25em;
    border: 1px solid #45455f;
    background: #181826;
  }
  .top {
    position: sticky;
    top: 0;
    z-index: 10;
    display: flex;
    align-items: center;
    gap: 1.5em;
    padding: 0.7em 1.5em;
    background: rgba(11, 11, 18, 0.95);
    border-bottom: 1px solid #22223a;
  }
  .brand {
    font-weight: 800;
    font-size: 1.2em;
  }
  .brand span {
    font-weight: 400;
    color: #9a9ab0;
  }
  .tabs {
    display: flex;
    gap: 0.3em;
    flex: 1;
  }
  .tabs button {
    background: transparent;
    border: 0;
    border-bottom: 0.18em solid transparent;
    border-radius: 0;
    color: #9a9ab0;
    font-weight: 650;
  }
  .tabs button.on {
    color: #fff;
    border-bottom-color: #ffcc1a;
  }
  .count {
    display: inline-block;
    min-width: 1.5em;
    padding: 0 0.35em;
    border-radius: 1em;
    background: #2c2c44;
    font-size: 0.8em;
    color: #ececf3;
  }
  .count.warn {
    background: #a33;
  }
  .count.hot {
    background: #ffcc1a;
    color: #111;
  }
  main {
    max-width: 78em;
    margin: 0 auto;
    padding: 1.5em;
  }
  .panel {
    display: grid;
    gap: 0.9em;
  }
  h2 {
    margin: 0;
    font-size: 1.4em;
  }
  h3 {
    margin: 0;
    font-size: 0.85em;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: #9a9ab0;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5em;
    align-items: center;
  }
  .between {
    justify-content: space-between;
  }
  .steps {
    margin: 0;
    padding-left: 1.4em;
    color: #b0b0c4;
    display: grid;
    gap: 0.2em;
  }
  .steps b {
    color: #ececf3;
  }
  .search {
    width: min(22em, 60vw);
  }
  .songs {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 0.3em;
  }
  .songs li {
    display: grid;
    grid-template-columns: 5em 1fr auto auto;
    gap: 0.8em;
    align-items: center;
    padding: 0.4em 0.5em;
    border-radius: 0.5em;
    background: #13131c;
  }
  .songs img {
    width: 5em;
    aspect-ratio: 16 / 9;
    object-fit: cover;
    border-radius: 0.3em;
    background: #222;
  }
  .s-text {
    display: grid;
    min-width: 0;
  }
  .strong {
    font-weight: 650;
  }
  .tag {
    font-size: 0.8em;
    color: #ffcc1a;
  }
  .tag.new {
    color: #7ee08a;
  }
  .tag.dim {
    color: #77778f;
  }
  .tag.ok {
    color: #a8f0b4;
  }
  .tag.warn {
    color: #ffd95a;
  }
  .runs {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(14em, 1fr));
    gap: 0.8em;
  }
  .run {
    padding: 0.8em;
    border-radius: 0.6em;
    background: #1a1a27;
    border: 1px solid #26263b;
    display: grid;
    gap: 0.4em;
    align-content: start;
    justify-items: start;
  }
  .run p {
    margin: 0;
  }
  .file input {
    display: none;
  }
  .file span {
    cursor: pointer;
    display: inline-block;
  }
  .fixes {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 0.6em;
  }
  .fixes > li {
    padding: 0.8em 1em;
    border-radius: 0.6em;
    background: #15151f;
    border: 1px solid #22223a;
    display: grid;
    gap: 0.5em;
  }
  .f-head {
    display: flex;
    gap: 0.8em;
    align-items: baseline;
  }
  .changes,
  .attention {
    margin: 0;
    padding-left: 1.2em;
    font-size: 0.92em;
  }
  .attention {
    color: #ffd95a;
  }
  .how {
    margin-top: 1em;
    padding: 1em;
    border-radius: 0.6em;
    background: #13131c;
    display: grid;
    gap: 0.5em;
  }
  pre {
    margin: 0;
    padding: 0.8em;
    border-radius: 0.4em;
    background: #0a0a12;
    overflow-x: auto;
    font-size: 0.9em;
  }
  code {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  }
  .error {
    color: #ff8f8f;
  }
  .toast {
    position: fixed;
    left: 50%;
    bottom: 1.5em;
    transform: translateX(-50%);
    max-width: 90vw;
    padding: 0.7em 1.2em;
    border-radius: 2em;
    background: #2a2a40;
    box-shadow: 0 0.4em 1.5em rgba(0, 0, 0, 0.5);
    z-index: 20;
  }
</style>
