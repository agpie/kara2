<script lang="ts">
  // A stand-in for the control drawer until slice 3: the song playing, the
  // queue (reorder, remove, clear), the gap setting, and the songbook to
  // queue from. Esc opens and closes it.
  import { GAP_CHOICES } from '../shared/queue.ts';
  import type { IndexEntry } from '../shared/schema.ts';
  import type { Party } from './party.svelte.ts';
  import type { Playback } from './playback.svelte.ts';

  interface Props {
    party: Party;
    playback: Playback;
    onClose: () => void;
  }
  let { party, playback, onClose }: Props = $props();

  let query = $state('');
  let search: HTMLInputElement;
  let added = $state<string | null>(null);
  let addedTimer: ReturnType<typeof setTimeout> | undefined;

  const songs = $derived([...party.songs.values()]);
  const shown = $derived.by(() => {
    const q = query.trim().toLowerCase();
    return q ? songs.filter((s) => `${s.title} ${s.artist}`.toLowerCase().includes(q)) : songs;
  });

  export function focusSearch() {
    search?.focus();
    search?.select();
  }

  function add(song: IndexEntry) {
    party.add(song.id);
    added = song.id;
    clearTimeout(addedTimer);
    addedTimer = setTimeout(() => (added = null), 1500);
  }

  const minutes = (s: number | null | undefined) =>
    s == null ? '' : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
</script>

<div class="scrim" role="presentation" onclick={onClose}></div>

<aside class="drawer" aria-label="Songs and queue">
  <header>
    <h2>kara2</h2>
    <button class="close" onclick={onClose} aria-label="Close (Esc)">Esc ✕</button>
  </header>

  {#if party.playing}
    <section class="now">
      <div class="label">Now playing</div>
      <div class="now-title">{party.playing.title} <span>— {party.playing.artist}</span></div>
      <div class="buttons">
        <button onclick={() => party.playPause()}>{playback.playing ? 'Pause' : 'Play'} <kbd>Space</kbd></button>
        <button onclick={() => party.skip()}>Skip <kbd>N</kbd></button>
        <button onclick={() => party.stop()}>Stop <kbd>S</kbd></button>
        <button onclick={() => playback.nudge(-0.1)}>Lyrics −0.1 <kbd>[</kbd></button>
        <button onclick={() => playback.nudge(0.1)}>+0.1 <kbd>]</kbd></button>
      </div>
      <div class="muted small">Lyrics offset {playback.offset > 0 ? '+' : ''}{playback.offset.toFixed(1)} s</div>
    </section>
  {:else if party.held && party.queue.length}
    <section class="now">
      <div class="label">Stopped</div>
      <div class="buttons"><button onclick={() => party.playPause()}>Play next <kbd>Space</kbd></button></div>
    </section>
  {/if}

  <section class="queue">
    <div class="row">
      <div class="label">Queue · {party.queue.length}</div>
      {#if party.queue.length}<button class="small-btn" onclick={() => party.clear()}>Clear</button>{/if}
    </div>
    {#if party.queue.length === 0}
      <div class="muted small">Empty. Pick songs below to queue them.</div>
    {:else}
      <ol>
        {#each party.queue as entry, i (entry.uid)}
          {@const song = party.song(entry.songId)}
          <li>
            <span class="pos">{i + 1}</span>
            <span class="q-title">{song?.title ?? entry.songId} <span class="muted">— {song?.artist}</span></span>
            <span class="q-buttons">
              <button class="icon" disabled={i === 0} onclick={() => party.move(entry.uid, i - 1)} aria-label="Move up">↑</button>
              <button class="icon" disabled={i === party.queue.length - 1} onclick={() => party.move(entry.uid, i + 1)} aria-label="Move down">↓</button>
              <button class="icon" onclick={() => party.remove(entry.uid)} aria-label="Remove">✕</button>
            </span>
          </li>
        {/each}
      </ol>
    {/if}
    <div class="row gap">
      <span class="muted small">Gap between songs</span>
      <span class="choices">
        {#each GAP_CHOICES as g (g)}
          <button class="small-btn" class:on={party.settings.gap === g} onclick={() => party.setGap(g)}>{g === 0 ? 'Off' : `${g}s`}</button>
        {/each}
      </span>
    </div>
  </section>

  <input bind:this={search} bind:value={query} type="search" placeholder="Search songs  ( / )" autocomplete="off" />

  <ul class="songs">
    {#each shown as song (song.id)}
      <li>
        <button class="song" onclick={() => add(song)}>
          <img src="https://i.ytimg.com/vi/{song.videoId}/mqdefault.jpg" alt="" loading="lazy" />
          <span class="title">{song.title}</span>
          <span class="artist">{song.artist}</span>
          <span class="length">{added === song.id ? 'Queued ✓' : minutes(song.length)}</span>
        </button>
      </li>
    {:else}
      <li class="muted small">No songs match "{query}".</li>
    {/each}
  </ul>

  <footer>
    <kbd>Space</kbd> play/pause · <kbd>N</kbd> skip · <kbd>S</kbd> stop · <kbd>[</kbd> <kbd>]</kbd> nudge (Shift ±0.5) ·
    <kbd>↑</kbd> <kbd>↓</kbd> volume · <kbd>F</kbd> full screen
  </footer>
</aside>

<style>
  .scrim {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.35);
  }
  .drawer {
    position: fixed;
    top: 0;
    right: 0;
    bottom: 0;
    width: min(32rem, 94vw);
    display: flex;
    flex-direction: column;
    gap: 0.8rem;
    padding: 1.2rem;
    background: rgba(14, 14, 22, 0.97);
    border-left: 1px solid #2a2a3a;
    box-shadow: -1rem 0 3rem rgba(0, 0, 0, 0.5);
    animation: slide 0.18s ease-out both;
  }
  header,
  .row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 0.5rem;
  }
  h2 {
    margin: 0;
    font-size: 1.3rem;
  }
  button {
    font: inherit;
    color: inherit;
    background: #24243a;
    border: 1px solid #34344e;
    border-radius: 0.4rem;
    padding: 0.4rem 0.7rem;
    cursor: pointer;
  }
  button:hover:not(:disabled) {
    background: #30304c;
  }
  button:disabled {
    opacity: 0.35;
    cursor: default;
  }
  .close {
    font-size: 0.85rem;
  }
  .label {
    font-size: 0.75rem;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: #ffcc1a;
  }
  .muted {
    color: #9a9ab0;
  }
  .small {
    font-size: 0.85rem;
  }
  .now,
  .queue {
    padding: 0.8rem;
    border-radius: 0.5rem;
    background: #1c1c2c;
    display: grid;
    gap: 0.5rem;
  }
  .now-title {
    font-weight: 700;
  }
  .now-title span {
    font-weight: 400;
    color: #9a9ab0;
  }
  .buttons {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
  }
  .queue ol {
    list-style: none;
    margin: 0;
    padding: 0;
    max-height: 30vh;
    overflow-y: auto;
    display: grid;
    gap: 0.25rem;
  }
  .queue li {
    display: grid;
    grid-template-columns: 1.5rem 1fr auto;
    align-items: center;
    gap: 0.4rem;
  }
  .pos {
    color: #8a8aa0;
    font-variant-numeric: tabular-nums;
    text-align: right;
  }
  .q-title {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .q-buttons {
    display: flex;
    gap: 0.2rem;
  }
  .icon {
    padding: 0.15rem 0.45rem;
    font-size: 0.85rem;
  }
  .small-btn {
    padding: 0.2rem 0.55rem;
    font-size: 0.8rem;
  }
  .small-btn.on {
    background: #ffcc1a;
    color: #111;
    border-color: #ffcc1a;
  }
  .choices {
    display: flex;
    gap: 0.25rem;
  }
  input {
    font: inherit;
    padding: 0.6rem 0.8rem;
    border-radius: 0.4rem;
    border: 1px solid #34344e;
    background: #0b0b12;
    color: inherit;
  }
  .songs {
    list-style: none;
    margin: 0;
    padding: 0;
    overflow-y: auto;
    flex: 1;
  }
  .song {
    width: 100%;
    display: grid;
    grid-template-columns: 4.5rem 1fr auto;
    grid-template-rows: auto auto;
    column-gap: 0.7rem;
    align-items: center;
    text-align: left;
    background: transparent;
    border: 0;
    padding: 0.4rem;
  }
  .song img {
    grid-row: span 2;
    width: 4.5rem;
    aspect-ratio: 16 / 9;
    object-fit: cover;
    border-radius: 0.25rem;
    background: #222;
  }
  .title {
    font-weight: 600;
  }
  .artist {
    grid-column: 2;
    color: #9a9ab0;
    font-size: 0.9rem;
  }
  .length {
    grid-column: 3;
    grid-row: 1 / span 2;
    color: #9a9ab0;
    font-variant-numeric: tabular-nums;
  }
  footer {
    font-size: 0.75rem;
    color: #8a8aa0;
    line-height: 1.8;
  }
  kbd {
    font: inherit;
    font-size: 0.75em;
    padding: 0.05rem 0.35rem;
    border-radius: 0.25rem;
    border: 1px solid #44445e;
    background: #1a1a28;
  }
  @keyframes slide {
    from {
      transform: translateX(2rem);
      opacity: 0;
    }
  }
</style>
