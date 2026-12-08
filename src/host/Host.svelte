<script lang="ts">
  // #/host — the laptop. Slice 1 of milestone 2: Start, the stage, and a
  // temporary song picker. The queue, the real control drawer and the fixes
  // panel come in slices 2–4.
  import { onMount } from 'svelte';
  import { loadIndex } from '../shared/catalog.ts';
  import type { IndexEntry } from '../shared/schema.ts';
  import { lrcFacts } from './lyricsStore.ts';
  import Picker from './Picker.svelte';
  import { Playback } from './playback.svelte.ts';
  import Stage from './Stage.svelte';

  const playback = new Playback();

  let started = $state(false);
  let drawerOpen = $state(true);
  let debug = $state(false);
  let songs = $state<IndexEntry[]>([]);
  let picker = $state<ReturnType<typeof Picker>>();

  playback.onEnded = () => {
    drawerOpen = true;
  };

  onMount(() => {
    loadIndex()
      .then((index) => (songs = index.songs))
      .catch((error: Error) => playback.show(`Couldn't load the songbook: ${error.message}`));

    // For the developer, from the browser console: kara2.lrcFacts(36891458)
    Object.assign(globalThis, { kara2: { lrcFacts, playback } });

    const relock = () => {
      if (started && document.visibilityState === 'visible') void keepAwake();
    };
    document.addEventListener('visibilitychange', relock);
    return () => document.removeEventListener('visibilitychange', relock);
  });

  async function keepAwake() {
    try {
      await navigator.wakeLock?.request('screen');
    } catch {
      // Not allowed here (e.g. battery saver): the night still works.
    }
  }

  function start() {
    started = true;
    void keepAwake();
  }

  function pick(song: IndexEntry) {
    drawerOpen = false;
    playback.play(song).catch((error: Error) => playback.show(`Couldn't play that song: ${error.message}`));
  }

  function toggleFullscreen() {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen().catch(() => {});
  }

  function onKey(event: KeyboardEvent) {
    if (!started) return;
    if (event.key === 'Escape') {
      drawerOpen = !drawerOpen;
      event.preventDefault();
      return;
    }
    const target = event.target as HTMLElement | null;
    if (target?.closest('input, textarea, select')) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;

    // Match the character, not the key position, so the shortcuts follow
    // the keyboard layout ([ is somewhere else on some layouts).
    const step = event.shiftKey ? 0.5 : 0.1;
    switch (event.key) {
      case ' ':
        playback.toggle();
        break;
      case 's':
      case 'S':
        playback.stop();
        break;
      case '[':
      case '{':
        playback.nudge(-step);
        break;
      case ']':
      case '}':
        playback.nudge(step);
        break;
      case 'ArrowUp':
        playback.setVolume(playback.volume + 10);
        break;
      case 'ArrowDown':
        playback.setVolume(playback.volume - 10);
        break;
      case 'f':
      case 'F':
        toggleFullscreen();
        break;
      case 'd':
      case 'D':
        debug = !debug;
        break;
      case '/':
        drawerOpen = true;
        requestAnimationFrame(() => picker?.focusSearch());
        break;
      default:
        return;
    }
    event.preventDefault();
  }
</script>

<svelte:window onkeydown={onKey} />

{#if !started}
  <div class="start">
    <h1>kara2</h1>
    <button class="go" onclick={start}>Start</button>
    <p>One click lets the browser play sound. Press <kbd>F</kbd> for full screen once you're in.</p>
  </div>
{:else}
  <Stage {playback} {debug} />
  {#if drawerOpen}
    <Picker bind:this={picker} {songs} {playback} onPick={pick} onClose={() => (drawerOpen = false)} />
  {/if}
{/if}

<style>
  .start {
    position: fixed;
    inset: 0;
    display: grid;
    place-content: center;
    justify-items: center;
    gap: 1.5rem;
    text-align: center;
    background: radial-gradient(circle at 50% 40%, #1d1636, #0b0b12 70%);
  }
  h1 {
    margin: 0;
    font-size: clamp(3rem, 10vw, 7rem);
    letter-spacing: -0.03em;
  }
  .go {
    font: inherit;
    font-size: 1.8rem;
    font-weight: 800;
    padding: 1rem 3.5rem;
    border-radius: 3rem;
    border: 0;
    color: #111;
    background: #ffcc1a;
    cursor: pointer;
    box-shadow: 0 0 2.5rem rgba(255, 204, 26, 0.35);
  }
  .go:hover {
    transform: scale(1.03);
  }
  p {
    color: #9a9ab0;
    max-width: 26rem;
  }
  kbd {
    font: inherit;
    padding: 0.05rem 0.4rem;
    border-radius: 0.25rem;
    border: 1px solid #44445e;
  }
</style>
