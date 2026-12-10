<script lang="ts">
  // The host's control drawer: everything the laptop can do, out of sight
  // until it's wanted (Esc, or the Controls button). Sized from the screen's
  // width and height, so it fits a short laptop screen: a compact
  // now-playing strip, then Songs, Queue and Settings tabs that each scroll
  // on their own.
  import { onMount, tick } from 'svelte';
  import { GAP_CHOICES, SPLASH_CHOICES } from '../shared/queue.ts';
  import { isPlayable } from '../shared/schema.ts';
  import type { IndexEntry } from '../shared/schema.ts';
  import { Songbook, type BrowseBy } from '../shared/songbook.ts';
  import JoinQR from '../shared/JoinQR.svelte';
  import type { HostLink } from './hostLink.svelte.ts';
  import type { Party } from './party.svelte.ts';
  import type { Playback } from './playback.svelte.ts';

  type Tab = 'songs' | 'queue' | 'guests' | 'fixes' | 'settings';

  interface Props {
    party: Party;
    playback: Playback;
    link: HostLink;
    joinUrl: string | null;
    onClose: () => void;
    onFullscreen: () => void;
    onDebug: () => void;
  }
  let { party, playback, link, joinUrl, onClose, onFullscreen, onDebug }: Props = $props();

  let tab = $state<Tab>('songs');
  let query = $state('');
  let browseBy = $state<BrowseBy>('title');
  let searchEl = $state<HTMLInputElement>();
  let listEl = $state<HTMLElement>();
  let flash = $state<string | null>(null);
  let flashTimer: ReturnType<typeof setTimeout> | undefined;
  let confirmNew = $state(false);
  let now = $state(0);
  let introLeft = $state<number | null>(null);

  // Unchecked songs aren't offered on the night.
  const book = $derived(new Songbook([...party.songs.values()], isPlayable));
  const results = $derived(book.search(query));
  const letters = $derived(book.browse(browseBy));
  const queuedCount = $derived.by(() => {
    const counts = new Map<string, number>();
    for (const e of party.queue) counts.set(e.songId, (counts.get(e.songId) ?? 0) + 1);
    return counts;
  });
  const length = $derived(playback.stopAt() ?? party.playing?.length ?? 0);
  const currentFix = $derived(party.fixFor(party.playing?.id));
  const brokenCount = $derived(party.fixes.filter((f) => f.broken).length);
  const videoLabel = $derived.by(() => {
    const main = playback.song?.play.videoId;
    if (!playback.videoId) return '';
    if (playback.videoId === main) return 'Main video';
    const alts = playback.song?.play.altVideoIds ?? [];
    const n = alts.indexOf(playback.videoId);
    return n >= 0 ? `Backup video ${n + 1}` : 'Backup video';
  });

  /** What a fix changed, in a few words each. */
  function describe(fix: (typeof party.fixes)[number]): string[] {
    const out: string[] = [];
    if (fix.offset !== null) out.push(`Lyrics offset ${fix.offset > 0 ? '+' : ''}${fix.offset.toFixed(1)} s`);
    if (fix.videoId !== null) out.push('Plays a backup video');
    if (fix.unplayable.length) out.push(`${fix.unplayable.length} video${fix.unplayable.length > 1 ? 's' : ''} wouldn't play`);
    if (fix.broken) out.push('No video would play: skipped');
    if (fix.lyricsChanged) out.push('LRCLIB lyrics have changed');
    return out;
  }

  onMount(() => {
    const timer = setInterval(() => {
      now = playback.videoTime();
      introLeft = playback.introLeft();
    }, 250);
    return () => clearInterval(timer);
  });

  /** Opens the Songs tab with the search box focused. */
  export async function focusSearch() {
    tab = 'songs';
    await tick();
    searchEl?.focus();
    searchEl?.select();
  }

  function add(song: IndexEntry) {
    party.add(song.id);
    flash = song.id;
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => (flash = null), 1400);
  }

  function onSearchKey(event: KeyboardEvent) {
    if (event.key === 'Enter' && results[0]) {
      add(results[0]);
      event.preventDefault();
    }
  }

  function jump(letter: string) {
    listEl?.querySelector(`[data-letter="${letter}"]`)?.scrollIntoView({ block: 'start' });
  }

  const clock = (s: number | null | undefined) =>
    s == null || !Number.isFinite(s) ? '–:––' : `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  const thumb = (videoId: string) => `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`;
</script>

<div class="scrim" role="presentation" onclick={onClose}></div>

<aside class="drawer" aria-label="Controls">
  <header class="top">
    <span class="brand">kara2</span>
    <button class="ghost" onclick={onClose} aria-label="Close controls">Esc ✕</button>
  </header>

  <!-- Now playing: one compact strip -->
  {#if party.playing}
    <section class="now">
      <img class="now-thumb" src={thumb(party.playing.videoId)} alt="" />
      <div class="now-text">
        <div class="now-title">{party.playing.title}</div>
        <div class="now-artist">{party.playing.artist}</div>
      </div>
      <div class="now-buttons">
        <button class="icon" onclick={() => party.playPause()} title="{playback.playing ? 'Pause' : 'Play'} (Space)">
          {playback.playing ? '❚❚' : '▶'}
        </button>
        {#if (introLeft ?? 0) > 6}
          <button class="icon intro" onclick={() => playback.skipIntro()} title="Skip the intro (I)">Skip intro</button>
        {/if}
        <button class="icon" onclick={() => party.skip()} title="Skip (N)">⏭</button>
        <button class="icon" onclick={() => party.stop()} title="Stop and hold the queue (S)">■</button>
      </div>
      <div class="progress">
        <span>{clock(now)}</span>
        <div class="bar"><div style:width="{length ? Math.min(100, (now / length) * 100) : 0}%"></div></div>
        <span>{clock(length)}</span>
      </div>
    </section>
  {:else if party.phase === 'gap'}
    <section class="now quiet">Next song in a moment · <button class="link" onclick={() => party.startNext()}>start now</button></section>
  {:else if party.held && party.queue.length}
    <section class="now quiet">Stopped · <button class="link" onclick={() => party.playPause()}>play next (Space)</button></section>
  {/if}

  <section class="volume">
    <span title="Volume (↑ ↓)">Vol</span>
    <input
      type="range"
      min="0"
      max="100"
      step="5"
      value={playback.volume}
      oninput={(e) => party.setVolume(Number(e.currentTarget.value))}
      aria-label="Volume"
    />
    <span class="num">{playback.volume}</span>
  </section>

  <nav class="tabs" aria-label="Drawer sections">
    <button class:on={tab === 'songs'} onclick={() => (tab = 'songs')}>Songs</button>
    <button class:on={tab === 'queue'} onclick={() => (tab = 'queue')}>Queue <span class="count">{party.queue.length}</span></button>
    <button class:on={tab === 'guests'} onclick={() => (tab = 'guests')}>
      Guests {#if link.online.length}<span class="count">{link.online.length}</span>{/if}
    </button>
    <button class:on={tab === 'fixes'} onclick={() => (tab = 'fixes')}>
      Fixes {#if party.fixes.length}<span class="count" class:warn={brokenCount > 0}>{party.fixes.length}</span>{/if}
    </button>
    <button class:on={tab === 'settings'} onclick={() => (tab = 'settings')}>Settings</button>
  </nav>

  <div class="body">
    {#if tab === 'songs'}
      <div class="search-row">
        <input
          bind:this={searchEl}
          bind:value={query}
          onkeydown={onSearchKey}
          type="search"
          placeholder="Search title or artist  ( / )"
          autocomplete="off"
          spellcheck="false"
        />
        {#if !query}
          <div class="seg" role="group" aria-label="Browse by">
            <button class:on={browseBy === 'title'} onclick={() => (browseBy = 'title')}>Title</button>
            <button class:on={browseBy === 'artist'} onclick={() => (browseBy = 'artist')}>Artist</button>
          </div>
        {/if}
      </div>

      {#if !query && letters.length > 1}
        <div class="letters">
          {#each letters as l (l.letter)}
            <button onclick={() => jump(l.letter)}>{l.letter}</button>
          {/each}
        </div>
      {/if}

      <div class="list" bind:this={listEl}>
        {#snippet row(song: IndexEntry)}
          <button class="song" onclick={() => add(song)}>
            <img src={thumb(song.videoId)} alt="" loading="lazy" />
            <span class="s-title">{song.title}{#if song.status === 'verified'}<span class="verified" title="Verified">✓</span>{/if}</span>
            <span class="s-artist">{song.artist}</span>
            <span class="s-meta">
              {#if flash === song.id}
                <span class="ok">Queued ✓</span>
              {:else}
                {#if song.parts >= 2}<span class="duet">Duet</span>{/if}
                {#if queuedCount.get(song.id)}<span class="inq">in queue</span>{/if}
                <span class="len">{clock(song.length)}</span>
              {/if}
            </span>
          </button>
        {/snippet}

        {#if query}
          {#each results as song (song.id)}
            {@render row(song)}
          {:else}
            <p class="empty">No songs match "{query}".</p>
          {/each}
          {#if results.length}<p class="hint"><kbd>Enter</kbd> queues the top result</p>{/if}
        {:else}
          {#each letters as l (l.letter)}
            <div class="letter" data-letter={l.letter}>{l.letter}</div>
            {#each l.songs as song (song.id)}
              {@render row(song)}
            {/each}
          {/each}
        {/if}
      </div>
    {:else if tab === 'queue'}
      <div class="list">
        {#if party.queue.length === 0}
          <p class="empty">The queue is empty. Pick songs in the Songs tab.</p>
        {:else}
          <ol class="queue">
            {#each party.queue as entry, i (entry.uid)}
              {@const song = party.song(entry.songId)}
              <li>
                <span class="pos">{i + 1}</span>
                {#if song}<img src={thumb(song.videoId)} alt="" loading="lazy" />{/if}
                <span class="q-text">
                  <span class="s-title">{song?.title ?? entry.songId}</span>
                  <span class="s-artist">{song?.artist ?? ''}{#if entry.singers.length}<span class="singers"> · 🎤 {entry.singers.join(' & ')}</span>{/if}</span>
                </span>
                <span class="q-buttons">
                  <button class="icon sm" disabled={i === 0} onclick={() => party.move(entry.uid, 0)} title="Move to the top">⤒</button>
                  <button class="icon sm" disabled={i === 0} onclick={() => party.move(entry.uid, i - 1)} title="Move up">↑</button>
                  <button class="icon sm" disabled={i === party.queue.length - 1} onclick={() => party.move(entry.uid, i + 1)} title="Move down">↓</button>
                  <button class="icon sm danger" onclick={() => party.remove(entry.uid)} title="Remove">✕</button>
                </span>
              </li>
            {/each}
          </ol>
          <div class="list-foot">
            <button class="ghost danger" onclick={() => party.clear()}>Clear the queue</button>
          </div>
        {/if}
      </div>
    {:else if tab === 'guests'}
      <div class="list settings">
        <div class="join-box">
          {#if joinUrl}
            <JoinQR url={joinUrl} size="8em" />
          {/if}
          <div class="join-info">
            <div class="s-label">Room</div>
            <div class="room-code">{party.roomCode}</div>
            <div class="small muted">
              {#if link.status === 'ready'}Phones scan the code to join.{:else}Opening the room…{/if}
            </div>
          </div>
        </div>

        <div class="setting">
          <div class="s-label">Here tonight · {link.online.length}</div>
          {#if link.guests.length === 0}
            <p class="muted small">Nobody yet. Guests appear here by the username they pick when they join. The queue never shows who added which song.</p>
          {:else}
            <ul class="guests">
              {#each [...link.guests].sort((a, b) => Number(b.online) - Number(a.online) || a.username.localeCompare(b.username)) as guest (guest.userId)}
                <li class:away={!guest.online}>
                  <span class="dot" class:on={guest.online}></span>
                  <span class="g-name">{guest.username}</span>
                  {#if !guest.online}<span class="muted small">left</span>{/if}
                </li>
              {/each}
            </ul>
          {/if}
        </div>
      </div>
    {:else if tab === 'fixes'}
      <div class="list settings">
        {#if party.playing}
          <div class="fix-now">
            <div class="s-label">This song · {party.playing.title}</div>

            <div class="setting">
              <div class="s-label">Lyrics timing <span class="muted">(+ = lyrics later)</span></div>
              <div class="seg">
                <button onclick={() => playback.nudge(-0.5)}>−0.5</button>
                <button onclick={() => playback.nudge(-0.1)}>−0.1 <kbd>[</kbd></button>
                <input
                  class="offset-in"
                  type="number"
                  step="0.1"
                  value={playback.offset}
                  onchange={(e) => {
                    const v = Number(e.currentTarget.value);
                    if (e.currentTarget.value.trim() !== '' && Number.isFinite(v)) playback.setOffset(v);
                    e.currentTarget.value = String(playback.offset);
                  }}
                  onkeydown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                  title="Type any offset in seconds, then Enter"
                  aria-label="Lyrics offset in seconds"
                /><span class="muted">s</span>
                <button onclick={() => playback.nudge(0.1)}>+0.1 <kbd>]</kbd></button>
                <button onclick={() => playback.nudge(0.5)}>+0.5</button>
              </div>
            </div>

            <div class="setting">
              <div class="s-label">Video · {videoLabel}{playback.videos.length > 1 ? ` (${playback.videos.length} to try)` : ''}</div>
              <div class="row">
                <button disabled={playback.videos.length < 2} onclick={() => playback.switchVideo()}>Try another video</button>
                <button onclick={() => playback.restart()}>Restart song</button>
                <button onclick={() => party.skip()}>Skip <kbd>N</kbd></button>
              </div>
            </div>

            {#if playback.lyricsChanged}
              <p class="flag">LRCLIB's lyrics for this song have changed since it was added. It's flagged for checking in the workbench.</p>
            {/if}
            {#if currentFix}
              <button class="ghost small" onclick={() => party.resetFix(currentFix.songId)}>Undo tonight's fix for this song</button>
            {/if}
          </div>
        {/if}

        <div class="setting">
          <div class="s-label">Tonight's fixes · {party.fixes.length}</div>
          {#if party.fixes.length === 0}
            <p class="muted small">None yet. Timing nudges, backup videos and videos that won't play are listed here, kept for the rest of the night, and can be downloaded for the workbench.</p>
          {:else}
            <ul class="fixes">
              {#each party.fixes as fix (fix.songId)}
                {@const song = party.song(fix.songId)}
                <li class:broken={fix.broken}>
                  <div class="f-text">
                    <span class="s-title">{song?.title ?? fix.songId}</span>
                    <span class="s-artist">{describe(fix).join(' · ')}</span>
                  </div>
                  <button class="icon sm" onclick={() => party.resetFix(fix.songId)} title="Undo this fix">↺</button>
                </li>
              {/each}
            </ul>
            <div class="row">
              <button class="primary" onclick={() => party.downloadFixes()}>Download fixes</button>
              <button class="ghost danger" onclick={() => party.clearFixes()}>Clear all</button>
            </div>
          {/if}
        </div>
      </div>
    {:else}
      <div class="list settings">
        <div class="setting">
          <div class="s-label">Gap between songs</div>
          <div class="seg">
            {#each GAP_CHOICES as g (g)}
              <button class:on={party.settings.gap === g} onclick={() => party.setGap(g)}>{g === 0 ? 'Off' : `${g} s`}</button>
            {/each}
          </div>
        </div>

        <div class="setting">
          <div class="s-label">Title screen before each song <span class="muted">(at least; longer if there's an ad)</span></div>
          <div class="seg">
            {#each SPLASH_CHOICES as s (s)}
              <button class:on={party.settings.splash === s} onclick={() => party.setSplash(s)}>{s === 0 ? 'Off' : `${s} s`}</button>
            {/each}
          </div>
        </div>

        <div class="setting row">
          <button class="ghost" onclick={onFullscreen}>Full screen <kbd>F</kbd></button>
          <button class="ghost" onclick={onDebug}>Debug <kbd>D</kbd></button>
          <a class="ghost" href="#/workbench" target="_blank" rel="noopener">Workbench ↗</a>
        </div>

        <div class="setting">
          <div class="s-label">Keys</div>
          <p class="keys">
            <kbd>Space</kbd> play/pause · <kbd>N</kbd> skip · <kbd>S</kbd> stop · <kbd>[</kbd> <kbd>]</kbd> nudge lyrics
            (Shift ±0.5) · <kbd>I</kbd> skip intro · <kbd>↑</kbd> <kbd>↓</kbd> volume · <kbd>F</kbd> full screen · <kbd>/</kbd> search ·
            <kbd>Esc</kbd> this drawer
          </p>
        </div>

        <div class="setting">
          {#if confirmNew}
            <div class="s-label">Clear the queue and tonight's history?</div>
            <div class="row">
              <button class="ghost danger" onclick={() => { party.newParty(); confirmNew = false; }}>Yes, new party</button>
              <button class="ghost" onclick={() => (confirmNew = false)}>Cancel</button>
            </div>
          {:else}
            <button class="ghost" onclick={() => (confirmNew = true)}>New party…</button>
          {/if}
        </div>
      </div>
    {/if}
  </div>
</aside>

<style>
  .scrim {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.3);
  }

  /* Everything inside is sized in em from this one font size, which follows
     both the width and the height of the screen. */
  .drawer {
    font-size: clamp(12px, min(1.05vw, 1.95vh), 18px);
    position: fixed;
    top: 0;
    right: 0;
    height: 100dvh;
    width: min(30em, 94vw);
    display: flex;
    flex-direction: column;
    background: rgba(13, 13, 21, 0.97);
    border-left: 1px solid #2a2a3a;
    box-shadow: -1em 0 3em rgba(0, 0, 0, 0.5);
    animation: slide 0.16s ease-out both;
    color: #ececf3;
  }

  button,
  input,
  a.ghost {
    font: inherit;
    color: inherit;
  }
  button {
    cursor: pointer;
    background: #22223a;
    border: 1px solid #33334d;
    border-radius: 0.4em;
    padding: 0.35em 0.7em;
  }
  button:hover:not(:disabled) {
    background: #2e2e4c;
  }
  button:disabled {
    opacity: 0.3;
    cursor: default;
  }
  .ghost {
    background: transparent;
    border: 1px solid #3a3a55;
    border-radius: 0.4em;
    padding: 0.35em 0.8em;
    text-decoration: none;
    display: inline-block;
  }
  .danger {
    color: #ff8f8f;
  }
  .link {
    background: none;
    border: 0;
    padding: 0;
    color: #ffcc1a;
    text-decoration: underline;
  }
  kbd {
    font: inherit;
    font-size: 0.78em;
    padding: 0 0.35em;
    border-radius: 0.25em;
    border: 1px solid #45455f;
    background: #181826;
  }

  .top {
    flex: none;
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 0.7em 1em 0.5em;
  }
  .brand {
    font-weight: 800;
    font-size: 1.15em;
    letter-spacing: -0.02em;
  }
  .top .ghost {
    font-size: 0.85em;
  }

  .now {
    flex: none;
    margin: 0 1em;
    padding: 0.6em;
    border-radius: 0.6em;
    background: #1b1b2b;
    display: grid;
    grid-template-columns: 4.4em 1fr auto;
    grid-template-rows: auto auto;
    gap: 0.45em 0.7em;
    align-items: center;
  }
  .now.quiet {
    display: block;
    color: #b0b0c4;
  }
  .now-thumb {
    width: 4.4em;
    aspect-ratio: 16 / 9;
    object-fit: cover;
    border-radius: 0.3em;
  }
  .now-text {
    min-width: 0;
  }
  .now-title {
    font-weight: 700;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .now-artist {
    color: #9a9ab0;
    font-size: 0.9em;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .now-buttons {
    display: flex;
    gap: 0.3em;
  }
  .icon {
    width: 2.2em;
    height: 2.2em;
    padding: 0;
    display: grid;
    place-items: center;
  }
  .icon.sm {
    width: 1.8em;
    height: 1.8em;
    font-size: 0.9em;
  }
  .progress {
    grid-column: 1 / -1;
    display: grid;
    grid-template-columns: auto 1fr auto;
    gap: 0.6em;
    align-items: center;
    font-size: 0.8em;
    color: #9a9ab0;
    font-variant-numeric: tabular-nums;
  }
  .bar {
    height: 0.35em;
    border-radius: 1em;
    background: #2c2c44;
    overflow: hidden;
  }
  .bar div {
    height: 100%;
    background: #ffcc1a;
  }

  .volume {
    flex: none;
    display: grid;
    grid-template-columns: auto 1fr 2em;
    gap: 0.7em;
    align-items: center;
    padding: 0.55em 1.2em 0.2em;
    font-size: 0.9em;
    color: #9a9ab0;
  }
  .volume input {
    accent-color: #ffcc1a;
    width: 100%;
  }
  .num {
    text-align: right;
    font-variant-numeric: tabular-nums;
  }

  .tabs {
    flex: none;
    display: flex;
    gap: 0.3em;
    padding: 0.5em 1em 0;
    border-bottom: 1px solid #26263a;
  }
  .tabs button {
    flex: 1;
    background: transparent;
    border: 0;
    border-bottom: 0.18em solid transparent;
    border-radius: 0;
    padding: 0.55em 0.4em;
    color: #9a9ab0;
    font-weight: 600;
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
  }

  /* The tab's body takes all the height left and scrolls on its own. */
  .body {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
  .search-row {
    flex: none;
    display: flex;
    gap: 0.5em;
    padding: 0.7em 1em 0.4em;
  }
  .search-row input {
    flex: 1;
    min-width: 0;
    padding: 0.5em 0.75em;
    border-radius: 0.45em;
    border: 1px solid #3a3a55;
    background: #0a0a12;
  }
  .search-row input:focus {
    outline: 2px solid #ffcc1a;
    outline-offset: -1px;
  }
  .seg {
    display: flex;
    gap: 0.25em;
    align-items: center;
    flex-wrap: wrap;
  }
  .seg button {
    padding: 0.35em 0.6em;
    font-size: 0.9em;
  }
  .seg button.on {
    background: #ffcc1a;
    border-color: #ffcc1a;
    color: #111;
  }
  .letters {
    flex: none;
    display: flex;
    flex-wrap: wrap;
    gap: 0.15em;
    padding: 0 1em 0.4em;
  }
  .letters button {
    padding: 0.1em 0.4em;
    font-size: 0.78em;
    background: transparent;
    border-color: #2c2c44;
  }

  .list {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 0.2em 0.6em 1em;
  }
  .letter {
    position: sticky;
    top: 0;
    z-index: 1;
    padding: 0.3em 0.5em;
    font-size: 0.8em;
    font-weight: 700;
    color: #ffcc1a;
    background: rgba(13, 13, 21, 0.97);
  }
  .song {
    width: 100%;
    display: grid;
    grid-template-columns: 4em 1fr auto;
    grid-template-rows: auto auto;
    column-gap: 0.7em;
    align-items: center;
    text-align: left;
    background: transparent;
    border: 0;
    border-radius: 0.45em;
    padding: 0.35em 0.4em;
    content-visibility: auto;
    contain-intrinsic-size: auto 3em;
  }
  .song img,
  .queue img {
    grid-row: span 2;
    width: 4em;
    aspect-ratio: 16 / 9;
    object-fit: cover;
    border-radius: 0.25em;
    background: #222;
  }
  .s-title {
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .s-artist {
    grid-column: 2;
    font-size: 0.88em;
    color: #9a9ab0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .s-meta {
    grid-column: 3;
    grid-row: 1 / span 2;
    display: flex;
    gap: 0.4em;
    align-items: center;
    font-size: 0.8em;
    color: #9a9ab0;
  }
  .len {
    font-variant-numeric: tabular-nums;
  }
  .singers {
    color: #ffcc1a;
  }
  .verified {
    margin-left: 0.4em;
    color: #6f6f86;
    font-weight: 700;
    font-size: 0.9em;
  }
  .duet {
    padding: 0.05em 0.45em;
    border-radius: 1em;
    background: #5b3cc4;
    color: #fff;
  }
  .inq {
    color: #ffcc1a;
  }
  .ok {
    color: #7ee08a;
    font-weight: 700;
  }
  .empty,
  .hint {
    padding: 0.6em;
    color: #9a9ab0;
  }
  .hint {
    font-size: 0.85em;
  }

  .queue {
    list-style: none;
    margin: 0;
    padding: 0.4em 0 0;
    display: grid;
    gap: 0.2em;
  }
  .queue li {
    display: grid;
    grid-template-columns: 1.4em 4em 1fr auto;
    gap: 0.6em;
    align-items: center;
    padding: 0.3em 0.4em;
    border-radius: 0.45em;
  }
  .queue li:hover {
    background: #1b1b2b;
  }
  .queue img {
    grid-row: auto;
  }
  .pos {
    text-align: right;
    font-variant-numeric: tabular-nums;
    color: #8a8aa0;
    font-size: 0.9em;
  }
  .q-text {
    display: grid;
    min-width: 0;
  }
  .q-buttons {
    display: flex;
    gap: 0.2em;
  }
  .list-foot {
    padding: 0.8em 0.4em;
  }

  .settings {
    padding: 0.8em 1em;
    display: grid;
    align-content: start;
    gap: 1.1em;
  }
  .setting {
    display: grid;
    gap: 0.45em;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5em;
  }
  .s-label {
    font-size: 0.85em;
    color: #9a9ab0;
  }
  .offset-in {
    width: 5.5em;
    padding: 0.3em 0.4em;
    border-radius: 0.4em;
    border: 1px solid #3a3a55;
    background: #0a0a12;
    text-align: center;
    font-variant-numeric: tabular-nums;
    font-weight: 700;
  }
  .icon.intro {
    width: auto;
    height: 2.75em;
    padding: 0 0.7em;
    font-size: 0.8em;
    font-weight: 700;
  }
  .muted {
    color: #8a8aa0;
  }
  .small {
    font-size: 0.85em;
  }
  .count.warn {
    background: #a33;
    color: #fff;
  }
  .fix-now {
    display: grid;
    gap: 0.8em;
    padding: 0.8em;
    border-radius: 0.6em;
    background: #1b1b2b;
  }
  .flag {
    margin: 0;
    padding: 0.5em 0.7em;
    border-radius: 0.4em;
    background: rgba(255, 204, 26, 0.12);
    color: #ffd95a;
    font-size: 0.88em;
  }
  .fixes {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 0.25em;
  }
  .fixes li {
    display: grid;
    grid-template-columns: 1fr auto;
    gap: 0.6em;
    align-items: center;
    padding: 0.4em 0.5em;
    border-radius: 0.45em;
    background: #17172a;
  }
  .fixes li.broken {
    box-shadow: inset 0.2em 0 0 #e05555;
  }
  .f-text {
    display: grid;
    min-width: 0;
  }
  .primary {
    background: #ffcc1a;
    border-color: #ffcc1a;
    color: #111;
    font-weight: 700;
  }
  .primary:hover:not(:disabled) {
    background: #ffd84d;
  }
  .join-box {
    display: flex;
    gap: 1em;
    align-items: center;
    padding: 0.8em;
    border-radius: 0.6em;
    background: #1b1b2b;
  }
  .join-info {
    display: grid;
    gap: 0.2em;
  }
  .room-code {
    font-size: 1.6em;
    font-weight: 800;
    letter-spacing: 0.12em;
  }
  .guests {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 0.2em;
  }
  .guests li {
    display: flex;
    align-items: center;
    gap: 0.6em;
    padding: 0.35em 0.5em;
    border-radius: 0.4em;
    background: #17172a;
  }
  .guests li.away {
    opacity: 0.55;
  }
  .g-name {
    flex: 1;
    font-weight: 600;
  }
  .dot {
    width: 0.6em;
    height: 0.6em;
    border-radius: 50%;
    background: #55556e;
  }
  .dot.on {
    background: #4cd97b;
  }
  .keys {
    margin: 0;
    font-size: 0.85em;
    line-height: 1.9;
    color: #b0b0c4;
  }

  @keyframes slide {
    from {
      transform: translateX(2em);
      opacity: 0;
    }
  }
</style>
