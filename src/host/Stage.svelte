<script lang="ts">
  // The stage: the video fills the screen and the lyrics sit in a dark band
  // along the bottom, classic karaoke style. The lyrics follow the video's
  // own clock, redrawn every frame.
  import { onMount } from 'svelte';
  import { fade } from 'svelte/transition';
  import { Fitter } from './fitText.ts';
  import { frameAt, sweepIndex, type Frame } from './lyricsEngine.ts';
  import type { Playback } from './playback.svelte.ts';
  import type { IndexEntry } from '../shared/schema.ts';
  import JoinQR from '../shared/JoinQR.svelte';
  import { colourOf, lastWho, nameOf, segmentsOf, tagged, type Segment, type Who } from '../shared/duet.ts';

  interface Props {
    playback: Playback;
    /** The next song in the queue, for the corner card. */
    next?: IndexEntry;
    /** The join link, for the corner card's QR code. */
    joinUrl?: string | null;
    code?: string;
    debug?: boolean;
    /** Fill a box (the workbench preview) instead of the whole screen. */
    contained?: boolean;
  }
  let { playback, next, joinUrl = null, code = '', debug = false, contained = false }: Props = $props();

  const NONE: Frame = { kind: 'none', index: -1, progress: 0, dots: 0, next: -1 };

  let videoHost: HTMLDivElement;
  let frame = $state.raw<Frame>(NONE);
  let videoTime = $state(0);
  /** Seconds of intro left before the first line (null when there's none to show). */
  let introLeft = $state<number | null>(null);
  /** How far the sweep has got across the current line, in px. */
  let sweepX = $state(0);
  let baseEl = $state<HTMLSpanElement>();
  let lineEl = $state<HTMLSpanElement>();
  let nextEl = $state<HTMLSpanElement>();
  const fitCurrent = new Fitter();
  const fitNext = new Fitter();

  // Where each character boundary of the current line sits, in px from its
  // left edge, re-measured when the text or its fitted size changes.
  let edges: number[] = [];
  let measuredText = '';
  let measuredWidth = -1;
  let measuredSegments: unknown = null;

  function measure(el: HTMLSpanElement) {
    const width = el.offsetWidth;
    measuredText = el.textContent ?? '';
    measuredWidth = width;
    edges = [];
    const left = el.getBoundingClientRect().left;
    const range = document.createRange();
    // Every text node in order: a duet line is split into coloured spans.
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const length = node.textContent?.length ?? 0;
      for (let i = 0; i < length; i++) {
        range.setStart(node, i);
        range.setEnd(node, i + 1);
        edges.push(range.getBoundingClientRect().left - left);
      }
    }
    edges.push(el.getBoundingClientRect().width);
    measuredSegments = currentSegments;
    tagXs = (currentSegments ?? []).map((seg) => edges[seg.start] ?? 0);
  }

  function sweepPx(text: string, progress: number): number {
    if (progress >= 1) return measuredWidth;
    const at = sweepIndex(text, progress);
    const i = Math.floor(at);
    const a = edges[i] ?? measuredWidth;
    const b = edges[i + 1] ?? measuredWidth;
    return a + (b - a) * (at - i);
  }

  const lines = $derived(playback.lyrics?.lines ?? []);
  const current = $derived(frame.index >= 0 ? (lines[frame.index]?.[1] ?? '') : '');
  const upcoming = $derived(frame.next >= 0 ? (lines[frame.next]?.[1] ?? '') : '');

  // Duets: each part in its own colour, with a name tag where the singer
  // changes. Off if the lyrics on LRCLIB have changed since the split was
  // made (the split may no longer line up).
  const duet = $derived.by(() => {
    const play = playback.song?.play;
    if (!play?.parts || !play.lineParts || playback.lyricsChanged) return null;
    if (play.lineParts.length !== lines.length) return null;
    return { parts: play.parts, lineParts: play.lineParts };
  });
  /** Who sang last before line `i` (the nearest line with words). */
  function whoBefore(i: number): Who | null {
    if (!duet) return null;
    for (let k = i - 1; k >= 0; k--) if (lines[k]?.[1].trim()) return lastWho(duet.lineParts[k]);
    return null;
  }
  const currentSegments = $derived<Segment[] | null>(
    duet && frame.index >= 0 ? segmentsOf(current, duet.lineParts[frame.index]) : null,
  );
  const currentTags = $derived(currentSegments ? tagged(currentSegments, whoBefore(frame.index)) : []);
  const nextSegments = $derived<Segment[] | null>(
    duet && frame.next >= 0 ? segmentsOf(upcoming, duet.lineParts[frame.next]) : null,
  );
  const nextTag = $derived.by(() => {
    if (!duet || !nextSegments?.length) return null;
    const first = nextSegments[0]!.who;
    return first !== whoBefore(frame.next) ? first : null;
  });
  /** Where each name tag sits over the current line, in px (from the measured letters). */
  let tagXs = $state<number[]>([]);
  // The splash covers the video from the moment a song is picked until the
  // song itself plays: through loading, buffering and a blocked ad. A real
  // ad is never covered (YouTube's terms), so the splash steps aside for it.
  const splash = $derived(playback.picked !== null && !playback.started && !playback.adPlaying);
  const showTitle = $derived(
    playback.song !== null && (frame.kind === 'intro' || frame.kind === 'none') && videoTime < 8,
  );

  onMount(() => {
    void playback.attach(videoHost).catch((error: Error) => playback.show(error.message));
    let raf = 0;
    const draw = () => {
      videoTime = playback.videoTime();
      const left = playback.introLeft();
      introLeft = left === null ? null : Math.ceil(left);
      // Until the song itself is playing (not an ad, not still loading), the
      // lyrics stay before their first line: title card and first line waiting.
      const t = playback.started && !playback.adPlaying ? playback.lyricTime() : -Infinity;
      if (playback.song && lines.length) frame = frameAt(lines, t);
      else if (frame !== NONE) frame = NONE;
      // Runs after the last frame's text reached the screen: fit long lines,
      // then measure where each letter sits for the sweep.
      fitNext.fit(nextEl);
      if (fitCurrent.fit(lineEl)) measuredText = '';
      if (baseEl && (frame.kind === 'line' || frame.kind === 'gap')) {
        if (
          baseEl.textContent !== measuredText ||
          baseEl.offsetWidth !== measuredWidth ||
          currentSegments !== measuredSegments
        ) {
          measure(baseEl);
        }
        sweepX = sweepPx(measuredText, frame.progress);
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      playback.destroy();
    };
  });
</script>

<div class="stage" class:contained>
  <div class="video" class:hidden={!playback.song && !playback.outro} class:ad={playback.adPlaying}>
    <div bind:this={videoHost}></div>
  </div>

  {#if playback.song}
    {#if showTitle}
      <div class="title-card">
        <div class="song-title">{playback.song.entry.title}</div>
        <div class="song-artist">{playback.song.entry.artist}</div>
      </div>
    {/if}

    {#if playback.adPlaying}
      <div class="ad-note">Ad playing · the lyrics start with the song</div>
    {/if}

    <div class="band" class:away={playback.adPlaying}>
      <div class="dots" aria-hidden="true">
        {#if frame.kind === 'countdown'}
          {#each [3, 2, 1] as n (n)}
            <span class="dot" class:on={frame.dots >= n}></span>
          {/each}
        {/if}
      </div>

      <div class="current">
        {#if frame.kind === 'line' || frame.kind === 'gap'}
          <!-- style:--x, not style="…": a whole style attribute would wipe the fitted font size every frame -->
          <span class="line" class:duet={!!currentSegments} style:--x="{sweepX}px" bind:this={lineEl}>
            {#if currentSegments && duet}
              {#each currentSegments as seg, i (i)}
                {#if currentTags[i]}
                  <span class="tag" style:left="{tagXs[i] ?? 0}px" style:background={colourOf(seg.who)}>{nameOf(seg.who, duet.parts)}</span>
                {/if}
              {/each}
              <span class="base" bind:this={baseEl}>{#each currentSegments as seg, i (i)}<span style:color={colourOf(seg.who)}>{current.slice(seg.start, seg.end)}</span>{/each}</span>
            {:else}
              <span class="base" bind:this={baseEl}>{current}</span>
            {/if}
            <span class="fill" aria-hidden="true">{current}</span>
          </span>
        {:else if frame.kind === 'instrumental'}
          <span class="marker">♪ instrumental</span>
        {:else if playback.lyricsStatus === 'loading' && !playback.lyrics}
          <span class="marker quiet">Loading lyrics…</span>
        {/if}
      </div>

      <div class="next">
        {#if upcoming && frame.kind !== 'outro'}
          {#if nextSegments && duet}
            <span class="line duet-next" bind:this={nextEl}>{#if nextTag !== null}<span class="next-name" style:color={colourOf(nextTag)}>{nameOf(nextTag, duet.parts)} · </span>{/if}{#each nextSegments as seg, i (i)}<span style:color={colourOf(seg.who)}>{upcoming.slice(seg.start, seg.end)}</span>{/each}</span>
          {:else}
            <span class="line" bind:this={nextEl}>{upcoming}</span>
          {/if}
        {/if}
      </div>
    </div>

    {#if playback.started && !showTitle && (next || joinUrl)}
      <div class="next-card">
        {#if joinUrl}
          <div class="corner-qr">
            <JoinQR url={joinUrl} size="clamp(3.5rem, min(6vw, 10vh), 6.5rem)" />
            <span>Scan to queue<br />{code}</span>
          </div>
        {/if}
        {#if next}
          <div class="next-label">Next</div>
          <div class="next-title">{next.title}</div>
          <div class="next-artist">{next.artist}</div>
        {/if}
      </div>
    {/if}

    {#if playback.paused}
      <div class="paused">Paused</div>
    {/if}

    {#if introLeft !== null && introLeft > 10 && !playback.paused}
      <button class="skip-intro" onclick={() => playback.skipIntro()} title="Skip to just before the first line (I)">
        Skip intro <span>{introLeft} s</span>
      </button>
    {/if}
  {/if}

  {#if splash && playback.picked}
    {@const song = playback.picked}
    <div class="splash" out:fade={{ duration: 400 }}>
      <div class="splash-bg" style:background-image="url(https://i.ytimg.com/vi/{song.videoId}/hqdefault.jpg)"></div>
      <div class="splash-card">
        <div class="splash-label">Up now</div>
        <div class="splash-title">{song.title}</div>
        <div class="splash-artist">{song.artist}</div>
        {#if song.parts >= 2}<div class="splash-duet">Duet</div>{/if}
        <div class="splash-wait" aria-label="Getting the video ready"><span></span><span></span><span></span></div>
      </div>
    </div>
  {/if}

  {#if playback.notice}
    <div class="notice" role="status">{playback.notice}</div>
  {/if}

  {#if debug}
    <pre class="debug">{JSON.stringify(
        {
          song: playback.song?.entry.id ?? null,
          ad: playback.adPlaying,
          video: videoTime.toFixed(2),
          lyric: (videoTime - playback.offset).toFixed(2),
          offset: playback.offset,
          frame,
          lyrics: playback.lyricsStatus,
          lines: lines.length,
          fetchedCheck: playback.lyrics?.check ?? null,
          fileCheck: playback.song?.play.lrcCheck ?? null,
          changed: playback.lyricsChanged,
          lrclibDuration: playback.lyrics?.duration ?? null,
          videoDuration: playback.videoDuration,
          stopAt: playback.stopAt(),
        },
        null,
        1,
      )}</pre>
  {/if}
</div>

<style>
  .stage {
    --vw: 1vw;
    --vh: 1vh;
    position: fixed;
    inset: 0;
    background: #000;
    overflow: hidden;
    --sweep: #ffcc1a;
    --ink: #fff;
    --stroke: rgba(0, 0, 0, 0.85);
  }

  /* In a box: sizes come from the box (container units), not the screen. */
  .stage.contained {
    position: absolute;
    container-type: size;
    --vw: 1cqw;
    --vh: 1cqh;
  }

  .video,
  .video :global(iframe) {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    border: 0;
    pointer-events: none; /* the mouse is for the host's controls, not YouTube's */
  }
  .video.hidden {
    visibility: hidden;
  }
  /* During an ad the video takes clicks, so the host can press Skip. */
  .video.ad :global(iframe) {
    pointer-events: auto;
  }

  .splash {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    background: #07070c;
    overflow: hidden;
  }
  .splash-bg {
    position: absolute;
    inset: -5%;
    background-size: cover;
    background-position: center;
    filter: blur(40px) brightness(0.35) saturate(1.3);
    transform: scale(1.1);
  }
  .splash-card {
    position: relative;
    text-align: center;
    padding: 0 calc(var(--vw) * 6);
    animation: rise 0.5s ease-out both;
  }
  .splash-label {
    font-size: clamp(0.8rem, min(calc(var(--vw) * 1.6), calc(var(--vh) * 2.6)), 1.4rem);
    letter-spacing: 0.2em;
    text-transform: uppercase;
    color: var(--sweep);
  }
  .splash-title {
    margin-top: calc(var(--vh) * 1);
    font-size: clamp(2rem, min(calc(var(--vw) * 7), calc(var(--vh) * 12)), 8rem);
    font-weight: 800;
    line-height: 1.05;
    letter-spacing: -0.02em;
  }
  .splash-artist {
    margin-top: calc(var(--vh) * 1.5);
    font-size: clamp(1.1rem, min(calc(var(--vw) * 3), calc(var(--vh) * 5)), 3rem);
    color: #d0d0dc;
  }
  .splash-duet {
    display: inline-block;
    margin-top: calc(var(--vh) * 2);
    padding: 0.2rem 0.8rem;
    border-radius: 1rem;
    background: #5b3cc4;
    font-weight: 700;
  }
  .splash-wait {
    display: flex;
    justify-content: center;
    gap: 0.7rem;
    margin-top: calc(var(--vh) * 5);
  }
  .splash-wait span {
    width: 0.8rem;
    height: 0.8rem;
    border-radius: 50%;
    background: rgba(255, 255, 255, 0.7);
    animation: breathe 1.2s ease-in-out infinite;
  }
  .splash-wait span:nth-child(2) {
    animation-delay: 0.2s;
  }
  .splash-wait span:nth-child(3) {
    animation-delay: 0.4s;
  }

  .title-card {
    position: absolute;
    top: calc(var(--vh) * 6);
    left: calc(var(--vw) * 5);
    padding: 1.2rem 1.6rem;
    border-left: 0.4rem solid var(--sweep);
    background: rgba(0, 0, 0, 0.6);
    animation: rise 0.6s ease-out both;
  }
  .song-title {
    font-size: clamp(1.4rem, min(calc(var(--vw) * 3.6), calc(var(--vh) * 6)), 3.6rem);
    font-weight: 800;
    line-height: 1.1;
  }
  .song-artist {
    font-size: clamp(0.9rem, min(calc(var(--vw) * 2), calc(var(--vh) * 3.4)), 2rem);
    color: #d0d0dc;
  }

  .band {
    pointer-events: none;
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    padding: calc(var(--vh) * 5) calc(var(--vw) * 4) calc(var(--vh) * 5);
    display: grid;
    /* minmax(0, 1fr): the column stays the screen's width however long the
       line, so fitText can see that a long line is too wide. */
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: clamp(1.2rem, calc(var(--vh) * 3.5), 2.4rem) auto auto;
    justify-items: center;
    gap: calc(var(--vh) * 1.2);
    background: linear-gradient(to bottom, transparent, rgba(0, 0, 0, 0.72) 30%, rgba(0, 0, 0, 0.88));
  }

  /* Out of the way during an ad, so YouTube's own ad controls show. */
  .band.away {
    opacity: 0;
  }
  .ad-note {
    position: absolute;
    top: calc(var(--vh) * 3);
    left: 50%;
    transform: translateX(-50%);
    padding: 0.5rem 1.2rem;
    border-radius: 2rem;
    background: rgba(0, 0, 0, 0.7);
    color: #d0d0dc;
    font-size: clamp(0.8rem, min(calc(var(--vw) * 1.1), calc(var(--vh) * 2)), 1.05rem);
  }

  .current,
  .next {
    width: 100%;
    min-width: 0;
    text-align: center;
    white-space: nowrap;
  }
  .current {
    min-height: 1.25em;
    font-size: clamp(1.8rem, min(calc(var(--vw) * 6), calc(var(--vh) * 10.5)), 7.5rem);
    font-weight: 800;
    line-height: 1.2;
  }
  .next {
    min-height: 1.25em;
    font-size: clamp(1.1rem, min(calc(var(--vw) * 3.4), calc(var(--vh) * 6)), 4.2rem);
    font-weight: 700;
    line-height: 1.2;
    color: rgba(255, 255, 255, 0.55);
  }

  .line {
    position: relative;
    display: inline-block;
    white-space: nowrap;
    paint-order: stroke fill;
    -webkit-text-stroke: 0.12em var(--stroke);
  }
  .base {
    color: var(--ink);
  }
  .fill {
    position: absolute;
    inset: 0;
    color: var(--sweep);
    clip-path: inset(-0.3em calc(100% - var(--x)) -0.3em -0.15em);
    text-shadow: 0 0 0.35em rgba(255, 204, 26, 0.45);
  }

  /* Duets: the letters carry the part's colour; the sweep fills them white. */
  .line.duet .fill {
    color: #fff;
    text-shadow: 0 0 0.35em rgba(255, 255, 255, 0.45);
  }
  .tag {
    position: absolute;
    top: -0.15em;
    transform: translateY(-100%);
    padding: 0.08em 0.45em;
    border-radius: 0.3em;
    font-size: 0.3em;
    font-weight: 800;
    letter-spacing: 0.02em;
    color: #111;
    white-space: nowrap;
    -webkit-text-stroke: 0;
    pointer-events: none;
  }
  .duet-next span {
    opacity: 0.8;
  }
  .next-name {
    font-size: 0.75em;
    font-weight: 800;
  }

  .marker {
    font-size: 0.6em;
    font-style: italic;
    color: rgba(255, 255, 255, 0.8);
    animation: breathe 2.4s ease-in-out infinite;
  }
  .marker.quiet {
    font-size: 0.45em;
    animation: none;
    color: rgba(255, 255, 255, 0.5);
  }

  .dots {
    display: flex;
    gap: 1rem;
    align-items: center;
  }
  .dot {
    width: clamp(0.9rem, min(calc(var(--vw) * 1.6), calc(var(--vh) * 2.8)), 1.8rem);
    height: clamp(0.9rem, min(calc(var(--vw) * 1.6), calc(var(--vh) * 2.8)), 1.8rem);
    border-radius: 50%;
    border: 0.2rem solid var(--sweep);
    transition: background 0.15s;
  }
  .dot.on {
    background: var(--sweep);
  }

  .next-card {
    position: absolute;
    top: calc(var(--vh) * 3);
    right: calc(var(--vw) * 2.5);
    max-width: calc(var(--vw) * 24);
    padding: 0.6rem 0.9rem;
    border-radius: 0.5rem;
    background: rgba(0, 0, 0, 0.55);
    border-left: 0.25rem solid var(--sweep);
    font-size: clamp(0.75rem, min(calc(var(--vw) * 1.1), calc(var(--vh) * 2)), 1.1rem);
  }
  .corner-qr {
    display: flex;
    align-items: center;
    gap: 0.6em;
    margin-bottom: 0.5em;
    font-size: 0.85em;
    color: #c0c0d0;
    line-height: 1.3;
  }
  .next-label {
    font-size: 0.75em;
    letter-spacing: 0.15em;
    text-transform: uppercase;
    color: var(--sweep);
  }
  .next-title {
    font-weight: 700;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .next-artist {
    color: #c0c0d0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .paused {
    position: absolute;
    top: 45%;
    left: 50%;
    transform: translate(-50%, -50%);
    padding: 0.5rem 1rem;
    font-size: clamp(1rem, min(calc(var(--vw) * 1.6), calc(var(--vh) * 3)), 1.6rem);
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    background: rgba(0, 0, 0, 0.7);
    border-radius: 0.4rem;
  }

  .skip-intro {
    position: absolute;
    right: calc(var(--vw) * 2.5);
    bottom: calc(var(--vh) * 30);
    padding: 0.55rem 1.1rem;
    border-radius: 2rem;
    border: 1px solid rgba(255, 255, 255, 0.35);
    background: rgba(10, 10, 16, 0.75);
    color: #fff;
    font: inherit;
    font-weight: 700;
    font-size: clamp(0.8rem, min(calc(var(--vw) * 1.1), calc(var(--vh) * 2)), 1.1rem);
    cursor: pointer;
    animation: fade 0.25s ease-out both;
  }
  .skip-intro:hover {
    background: rgba(255, 204, 26, 0.9);
    color: #111;
  }
  .skip-intro span {
    font-weight: 400;
    opacity: 0.7;
    font-variant-numeric: tabular-nums;
  }

  .notice {
    position: absolute;
    top: calc(var(--vh) * 3);
    left: 50%;
    transform: translateX(-50%);
    padding: 0.7rem 1.4rem;
    border-radius: 2rem;
    background: rgba(20, 20, 30, 0.92);
    font-size: clamp(0.85rem, min(calc(var(--vw) * 1.2), calc(var(--vh) * 2.2)), 1.2rem);
    animation: fade 0.25s ease-out both;
  }

  .debug {
    position: absolute;
    top: 1rem;
    left: 1rem;
    margin: 0;
    padding: 0.6rem;
    max-width: 30rem;
    font-size: 0.75rem;
    background: rgba(0, 0, 0, 0.8);
    color: #9f9;
    pointer-events: none;
  }

  @keyframes rise {
    from {
      opacity: 0;
      transform: translateY(0.6rem);
    }
  }
  @keyframes fade {
    from {
      opacity: 0;
    }
  }
  @keyframes breathe {
    50% {
      opacity: 0.45;
    }
  }
</style>
