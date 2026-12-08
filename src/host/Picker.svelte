<script lang="ts">
  // A stand-in for the control drawer until slice 3: pick a song to play
  // now, see what's playing, pause or stop it. Esc opens and closes it.
  import type { IndexEntry } from '../shared/schema.ts';
  import type { Playback } from './playback.svelte.ts';

  interface Props {
    songs: IndexEntry[];
    playback: Playback;
    onPick: (song: IndexEntry) => void;
    onClose: () => void;
  }
  let { songs, playback, onPick, onClose }: Props = $props();

  let query = $state('');
  let search: HTMLInputElement;

  const shown = $derived.by(() => {
    const q = query.trim().toLowerCase();
    return q ? songs.filter((s) => `${s.title} ${s.artist}`.toLowerCase().includes(q)) : songs;
  });

  export function focusSearch() {
    search?.focus();
    search?.select();
  }

  const minutes = (s: number | null) =>
    s === null ? '' : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
</script>

<div class="scrim" role="presentation" onclick={onClose}></div>

<aside class="drawer" aria-label="Songs">
  <header>
    <h2>Songs</h2>
    <button class="close" onclick={onClose} aria-label="Close (Esc)">Esc ✕</button>
  </header>

  {#if playback.song}
    <section class="now">
      <div class="now-label">Now playing</div>
      <div class="now-title">{playback.song.entry.title} <span>— {playback.song.entry.artist}</span></div>
      <div class="buttons">
        <button onclick={() => playback.toggle()}>{playback.playing ? 'Pause' : 'Play'} <kbd>Space</kbd></button>
        <button onclick={() => playback.stop()}>Stop <kbd>S</kbd></button>
        <button onclick={() => playback.nudge(-0.1)}>Lyrics −0.1 <kbd>[</kbd></button>
        <button onclick={() => playback.nudge(0.1)}>Lyrics +0.1 <kbd>]</kbd></button>
      </div>
      <div class="offset">Lyrics offset {playback.offset > 0 ? '+' : ''}{playback.offset.toFixed(1)} s</div>
    </section>
  {/if}

  <input bind:this={search} bind:value={query} type="search" placeholder="Search songs  ( / )" autocomplete="off" />

  <ul>
    {#each shown as song (song.id)}
      <li>
        <button class="song" onclick={() => onPick(song)}>
          <img src="https://i.ytimg.com/vi/{song.videoId}/mqdefault.jpg" alt="" loading="lazy" />
          <span class="title">{song.title}</span>
          <span class="artist">{song.artist}</span>
          <span class="length">{minutes(song.length)}</span>
        </button>
      </li>
    {:else}
      <li class="empty">No songs match "{query}".</li>
    {/each}
  </ul>

  <footer>
    <kbd>Space</kbd> pause · <kbd>S</kbd> stop · <kbd>[</kbd> <kbd>]</kbd> nudge (Shift ±0.5) · <kbd>↑</kbd>
    <kbd>↓</kbd> volume · <kbd>F</kbd> full screen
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
    width: min(30rem, 92vw);
    display: flex;
    flex-direction: column;
    gap: 0.8rem;
    padding: 1.2rem;
    background: rgba(14, 14, 22, 0.96);
    border-left: 1px solid #2a2a3a;
    box-shadow: -1rem 0 3rem rgba(0, 0, 0, 0.5);
    animation: slide 0.18s ease-out both;
  }
  header {
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
  h2 {
    margin: 0;
    font-size: 1.4rem;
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
  button:hover {
    background: #30304c;
  }
  .close {
    font-size: 0.85rem;
  }
  .now {
    padding: 0.8rem;
    border-radius: 0.5rem;
    background: #1c1c2c;
  }
  .now-label {
    font-size: 0.75rem;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: #ffcc1a;
  }
  .now-title {
    font-weight: 700;
    margin: 0.2rem 0 0.6rem;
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
  .offset {
    margin-top: 0.5rem;
    font-size: 0.85rem;
    color: #9a9ab0;
  }
  input {
    font: inherit;
    padding: 0.6rem 0.8rem;
    border-radius: 0.4rem;
    border: 1px solid #34344e;
    background: #0b0b12;
    color: inherit;
  }
  ul {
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
  .empty {
    color: #9a9ab0;
    padding: 0.5rem;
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
