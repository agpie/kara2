<script lang="ts">
  // Between songs: a full-screen "Up next" card with the gap counting down.
  // Also the screen when nothing is playing: stopped, or the queue is empty.
  // The join QR code joins this card in milestone 3.
  import { onMount } from 'svelte';
  import JoinQR from '../shared/JoinQR.svelte';
  import type { Party } from './party.svelte.ts';

  interface Props {
    party: Party;
    joinUrl: string | null;
    /** The song that just ended, playing quietly behind the card. */
    outro?: { title: string; artist: string } | null;
  }
  let { party, joinUrl, outro = null }: Props = $props();

  let now = $state(Date.now());
  onMount(() => {
    const timer = setInterval(() => (now = Date.now()), 200);
    return () => clearInterval(timer);
  });

  const next = $derived(party.next);
  const secondsLeft = $derived(Math.max(0, Math.ceil((party.gapEndsAt - now) / 1000)));
  const fraction = $derived(
    party.settings.gap > 0 ? Math.min(1, Math.max(0, (party.gapEndsAt - now) / (party.settings.gap * 1000))) : 0,
  );
  const together = (names: string[]) =>
    names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} & ${names[names.length - 1]}`;
  const later = $derived(party.queue.slice(1, 4).map((e) => party.song(e.songId)).filter((s) => s !== undefined));
</script>

<div class="card" class:see-through={outro !== null}>
  {#if next && !outro}
    <div class="bg" style:background-image="url(https://i.ytimg.com/vi/{next.videoId}/hqdefault.jpg)"></div>
  {/if}

  {#if joinUrl}
    <div class="join">
      <JoinQR url={joinUrl} size="clamp(7rem, min(16vw, 28vh), 15rem)" />
      <div class="join-text">
        <div class="join-title">Scan to queue songs</div>
        <div class="join-code">Room {party.roomCode}</div>
      </div>
    </div>
  {/if}

  <div class="content">
    {#if next}
      {#if outro}<div class="just">Just played · {outro.title}</div>{/if}
      <div class="label">Up next</div>
      <div class="title">{next.title}</div>
      <div class="artist">{next.artist}</div>
      {#if party.queue[0]?.singers.length}<div class="singers">🎤 {together(party.queue[0].singers)}</div>{/if}
      {#if next.parts >= 2}<div class="duet">Duet</div>{/if}

      {#if party.phase === 'gap'}
        <div class="countdown" style:--f={fraction}>
          <span>{secondsLeft}</span>
        </div>
        <div class="hint"><kbd>Space</kbd> start now · <kbd>S</kbd> hold</div>
      {:else}
        <div class="hint big"><kbd>Space</kbd> to play</div>
      {/if}

      {#if later.length}
        <div class="later">
          Then: {#each later as song, i (i)}{i > 0 ? ' · ' : ''}{song.title}{/each}{party.queue.length > 4
            ? ` · +${party.queue.length - 4} more`
            : ''}
        </div>
      {/if}
    {:else}
      <div class="label">Nothing queued</div>
      <div class="title small">Pick a song to get started</div>
      <div class="hint big"><kbd>Esc</kbd> songs · <kbd>/</kbd> search</div>
    {/if}
  </div>
</div>

<style>
  .card {
    position: fixed;
    inset: 0;
    display: grid;
    place-items: center;
    background: radial-gradient(circle at 50% 40%, #1d1636, #07070c 70%);
    overflow: hidden;
  }
  /* During the outro the last song's video shows through, dimmed. */
  .card.see-through {
    background: radial-gradient(circle at 50% 45%, rgba(10, 8, 20, 0.55), rgba(5, 5, 10, 0.88) 75%);
    transition: background 0.6s;
  }
  .just {
    margin-bottom: 2vh;
    font-size: clamp(0.8rem, min(1.3vw, 2.3vh), 1.2rem);
    color: #c0c0d0;
  }
  .bg {
    position: absolute;
    inset: -5%;
    background-size: cover;
    background-position: center;
    filter: blur(40px) brightness(0.3) saturate(1.3);
    transform: scale(1.1);
  }
  .join {
    position: absolute;
    right: 4vw;
    bottom: 5vh;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.8vh;
    z-index: 1;
  }
  .join-title {
    font-size: clamp(0.85rem, min(1.4vw, 2.4vh), 1.3rem);
    font-weight: 700;
    text-align: center;
  }
  .join-code {
    font-size: clamp(0.75rem, min(1.1vw, 2vh), 1.05rem);
    color: #b0b0c4;
    text-align: center;
    letter-spacing: 0.1em;
  }
  .content {
    position: relative;
    text-align: center;
    padding: 0 6vw;
    display: grid;
    justify-items: center;
  }
  .label {
    font-size: clamp(0.8rem, min(1.6vw, 2.6vh), 1.4rem);
    letter-spacing: 0.2em;
    text-transform: uppercase;
    color: #ffcc1a;
  }
  .title {
    margin-top: 1vh;
    font-size: clamp(2rem, min(7vw, 12vh), 8rem);
    font-weight: 800;
    line-height: 1.05;
    letter-spacing: -0.02em;
  }
  .title.small {
    font-size: clamp(1.6rem, min(4.5vw, 8vh), 5rem);
  }
  .artist {
    margin-top: 1.5vh;
    font-size: clamp(1.1rem, min(3vw, 5vh), 3rem);
    color: #d0d0dc;
  }
  .duet {
    margin-top: 2vh;
    padding: 0.2rem 0.8rem;
    border-radius: 1rem;
    background: #5b3cc4;
    font-weight: 700;
  }
  .countdown {
    --size: clamp(4rem, min(11vw, 18vh), 10rem);
    margin-top: 4vh;
    width: var(--size);
    height: var(--size);
    border-radius: 50%;
    display: grid;
    place-items: center;
    background: conic-gradient(#ffcc1a calc(var(--f) * 360deg), rgba(255, 255, 255, 0.12) 0);
  }
  .countdown span {
    display: grid;
    place-items: center;
    width: calc(var(--size) - 0.9rem);
    height: calc(var(--size) - 0.9rem);
    border-radius: 50%;
    background: #0d0b18;
    font-size: calc(var(--size) * 0.42);
    font-weight: 800;
    font-variant-numeric: tabular-nums;
  }
  .hint {
    margin-top: 2.5vh;
    color: #9a9ab0;
    font-size: clamp(0.85rem, min(1.2vw, 2.2vh), 1.1rem);
  }
  .hint.big {
    margin-top: 5vh;
    font-size: clamp(1rem, min(1.5vw, 2.8vh), 1.4rem);
  }
  .later {
    margin-top: 5vh;
    max-width: 70vw;
    color: #8a8aa0;
    font-size: clamp(0.85rem, min(1.3vw, 2.4vh), 1.2rem);
  }
  kbd {
    font: inherit;
    padding: 0.05rem 0.45rem;
    border-radius: 0.3rem;
    border: 1px solid #55556e;
    background: rgba(255, 255, 255, 0.06);
    color: #e0e0ea;
  }
  .singers {
    margin-top: 0.4em;
    color: #ffcc1a;
    font-weight: 700;
    font-size: clamp(1rem, min(2.4vw, 4vh), 2.2rem);
  }
</style>
