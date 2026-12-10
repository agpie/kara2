<script lang="ts">
  // #/host — the laptop: Start, the stage, the queue with the gap between
  // songs, the control drawer, and the night saved across reloads. The
  // fixes panel comes in slice 4.
  import { onMount } from 'svelte';
  import { loadIndex } from '../shared/catalog.ts';
  import { joinLink } from '../shared/protocol.ts';
  import { HostLink } from './hostLink.svelte.ts';
  import { lrcFacts } from './lyricsStore.ts';
  import { Party } from './party.svelte.ts';
  import ControlDrawer from './ControlDrawer.svelte';
  import { Playback } from './playback.svelte.ts';
  import Stage from './Stage.svelte';
  import UpNext from './UpNext.svelte';

  const playback = new Playback();
  const party = new Party(playback);
  const link = new HostLink(party, playback);

  let loaded = $state(false);
  let loadError = $state<string | null>(null);
  let started = $state(false);
  let drawerOpen = $state(false);
  let debug = $state(false);
  let drawer = $state<ReturnType<typeof ControlDrawer>>();
  /** The Controls button shows for a moment after the mouse moves. */
  let mouseAwake = $state(false);
  let mouseTimer: ReturnType<typeof setTimeout> | undefined;

  function onMouseMove() {
    if (!started || drawerOpen) return;
    mouseAwake = true;
    clearTimeout(mouseTimer);
    mouseTimer = setTimeout(() => (mouseAwake = false), 2500);
  }

  function openDrawer(search = false) {
    drawerOpen = true;
    mouseAwake = false;
    if (search) requestAnimationFrame(() => drawer?.focusSearch());
  }

  const joinUrl = $derived(
    link.hostId ? joinLink(location.origin + location.pathname, party.roomCode, link.hostId) : null,
  );

  // Phones can join as soon as the night is loaded, even before Start.
  $effect(() => {
    if (loaded) void link.open(party.roomCode);
  });
  // Every change to the night goes to every phone.
  $effect(() => {
    void party.version;
    void link.guests.length;
    link.broadcastState();
  });

  const resumeSong = $derived(party.resume ? party.song(party.resume.entry.songId) : undefined);
  const showCard = $derived(started && party.phase !== 'playing');

  onMount(() => {
    loadIndex()
      .then((index) => party.load(index.songs))
      .then(() => (loaded = true))
      .catch((error: Error) => (loadError = error.message));

    // For the developer, from the browser console: kara2.lrcFacts(36891458)
    Object.assign(globalThis, { kara2: { lrcFacts, playback, party, link } });

    const relock = () => {
      if (started && document.visibilityState === 'visible') void keepAwake();
    };
    document.addEventListener('visibilitychange', relock);
    return () => {
      document.removeEventListener('visibilitychange', relock);
      void link.close();
    };
  });

  async function keepAwake() {
    try {
      await navigator.wakeLock?.request('screen');
    } catch {
      // Not allowed here (e.g. battery saver): the night still works.
    }
  }

  // The player is created when the stage mounts; begin once it's ready.
  function whenReady(run: () => void) {
    const wait = () => (playback.ready ? run() : setTimeout(wait, 100));
    wait();
  }

  function start(fresh = false) {
    if (fresh) party.newParty();
    started = true;
    void keepAwake();
    whenReady(() => {
      party.begin();
      if (party.phase === 'idle' && party.queue.length === 0) openDrawer();
    });
  }

  function toggleFullscreen() {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen().catch(() => {});
  }

  function onKey(event: KeyboardEvent) {
    if (!started) return;
    if (event.key === 'Escape') {
      if (drawerOpen) drawerOpen = false;
      else openDrawer();
      event.preventDefault();
      return;
    }
    const target = event.target;
    if (target instanceof Element && target.closest('input, textarea, select')) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;

    // Match the character, not the key position, so the shortcuts follow
    // the keyboard layout ([ is somewhere else on some layouts).
    const step = event.shiftKey ? 0.5 : 0.1;
    switch (event.key) {
      case ' ':
        party.playPause();
        break;
      case 'n':
      case 'N':
        party.skip();
        break;
      case 's':
      case 'S':
        party.stop();
        break;
      case '[':
      case '{':
        playback.nudge(-step);
        break;
      case ']':
      case '}':
        playback.nudge(step);
        break;
      case 'i':
      case 'I':
        playback.skipIntro();
        break;
      case 'ArrowUp':
        party.setVolume(playback.volume + 10);
        break;
      case 'ArrowDown':
        party.setVolume(playback.volume - 10);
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
        openDrawer(true);
        break;
      default:
        return;
    }
    event.preventDefault();
  }

  const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
</script>

<svelte:window onkeydown={onKey} onmousemove={onMouseMove} />

{#if !started}
  <div class="start">
    <h1>kara2</h1>
    {#if loadError}
      <p class="error">Couldn't load the songbook: {loadError}</p>
    {:else if !loaded}
      <p>Loading…</p>
    {:else}
      {#if resumeSong || party.queue.length}
        <p class="resume">
          Picking up where you left off:
          {#if resumeSong && party.resume}
            <b>{resumeSong.title}</b> at {clock(party.resume.position)}{party.queue.length ? ',' : '.'}
          {/if}
          {#if party.queue.length}{party.queue.length} {party.queue.length === 1 ? 'song' : 'songs'} queued.{/if}
        </p>
      {/if}
      <button class="go" onclick={() => start()}>Start</button>
      {#if resumeSong || party.queue.length || party.history.length}
        <button class="fresh" onclick={() => start(true)}>New party</button>
      {/if}
      <p class="muted">One click lets the browser play sound. Press <kbd>F</kbd> for full screen once you're in.</p>
    {/if}
  </div>
{:else}
  <div class="host" class:quiet={!mouseAwake && !drawerOpen}>
    <Stage
      {playback}
      next={party.next}
      {joinUrl}
      code={party.roomCode}
      {debug}
      singers={party.current?.entry.singers ?? []}
      nextSingers={party.queue[0]?.singers ?? []}
    />
    {#if showCard}
      <UpNext {party} {joinUrl} outro={playback.outro} />
    {/if}
    {#if mouseAwake && !drawerOpen}
      <button class="controls" onclick={() => openDrawer()}>☰ Controls <kbd>Esc</kbd></button>
    {/if}
    {#if drawerOpen}
      <ControlDrawer
        bind:this={drawer}
        {party}
        {playback}
        {link}
        {joinUrl}
        onClose={() => (drawerOpen = false)}
        onFullscreen={toggleFullscreen}
        onDebug={() => (debug = !debug)}
      />
    {/if}
  </div>
{/if}

<style>
  /* The cursor hides on the stage until the mouse moves. */
  .host.quiet {
    cursor: none;
  }
  .controls {
    position: fixed;
    right: 2vw;
    bottom: 3vh;
    z-index: 10;
    font: inherit;
    font-size: clamp(13px, min(1.1vw, 2vh), 18px);
    padding: 0.6em 1.1em;
    border-radius: 2em;
    border: 1px solid rgba(255, 255, 255, 0.25);
    background: rgba(10, 10, 18, 0.85);
    color: #fff;
    cursor: pointer;
    animation: appear 0.15s ease-out both;
  }
  .controls kbd {
    font-size: 0.8em;
    margin-left: 0.3em;
  }
  @keyframes appear {
    from {
      opacity: 0;
    }
  }
  .start {
    font-size: clamp(14px, min(1.3vw, 2.4vh), 20px);
    position: fixed;
    inset: 0;
    display: grid;
    place-content: center;
    justify-items: center;
    gap: 1.3rem;
    text-align: center;
    background: radial-gradient(circle at 50% 40%, #1d1636, #0b0b12 70%);
  }
  h1 {
    margin: 0;
    font-size: 5em;
    letter-spacing: -0.03em;
  }
  .go {
    font: inherit;
    font-size: 1.7em;
    font-weight: 800;
    padding: 0.55em 1.9em;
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
  .fresh {
    font: inherit;
    padding: 0.5rem 1.4rem;
    border-radius: 2rem;
    border: 1px solid #44445e;
    background: transparent;
    color: #d0d0dc;
    cursor: pointer;
  }
  .resume {
    max-width: 30rem;
    color: #d0d0dc;
  }
  .muted {
    color: #9a9ab0;
    max-width: 26rem;
  }
  .error {
    color: #ff7a7a;
  }
  kbd {
    font: inherit;
    padding: 0.05rem 0.4rem;
    border-radius: 0.25rem;
    border: 1px solid #44445e;
  }
</style>
