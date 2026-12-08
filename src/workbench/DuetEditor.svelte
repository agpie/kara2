<script lang="ts">
  // Splitting a song into parts. Name the parts, then go down the lyrics:
  // click a line (or use ↑ ↓) and press 1–4 for a part or A for everyone;
  // the next line is picked for you. S opens the split view for lines where
  // the singers swap mid-line: click the word where a new singer starts.
  import {
    ALL_COLOUR,
    MAX_PARTS,
    colourOf,
    countLines,
    nameOf,
    segmentsOf,
    simplify,
    wordStarts,
    type Who,
  } from '../shared/duet.ts';
  import type { TimedLine } from '../shared/lrc.ts';
  import type { LinePart, Part } from '../shared/schema.ts';

  interface Props {
    lines: TimedLine[];
    parts: Part[] | null;
    lineParts: LinePart[] | null;
    /** The line playing in the preview, highlighted. */
    playingLine: number;
    offset: number;
    onJump: (line: number) => void;
  }
  let { lines, parts = $bindable(), lineParts = $bindable(), playingLine, offset, onJump }: Props = $props();

  let selected = $state(-1);
  let splitting = $state(false);
  let confirmRemove = $state(false);
  let listEl = $state<HTMLElement>();

  const sung = (i: number) => (lines[i]?.[1].trim() ?? '') !== '';
  const mismatch = $derived(parts !== null && lineParts !== null && lineParts.length !== lines.length);
  const counts = $derived(parts && lineParts ? countLines(lineParts, parts.length) : []);
  const choices = $derived<Who[]>(parts ? [...parts.map((_, i) => i), 'all'] : []);

  function start() {
    parts = [{ name: 'Part 1' }, { name: 'Part 2' }];
    lineParts = lines.map(() => 'all');
    selected = nextSung(-1);
  }

  function resetToLyrics() {
    lineParts = lines.map(() => 'all');
  }

  function removeAll() {
    parts = null;
    lineParts = null;
    confirmRemove = false;
    splitting = false;
  }

  function addPart() {
    if (!parts || parts.length >= MAX_PARTS) return;
    parts = [...parts, { name: `Part ${parts.length + 1}` }];
  }

  /** Removes part k: its lines go to everyone, later parts move up one. */
  function removePart(k: number) {
    if (!parts || !lineParts || parts.length <= 2) return;
    const shift = (w: Who): Who => (w === 'all' ? 'all' : w === k ? 'all' : w > k ? w - 1 : w);
    parts = parts.filter((_, i) => i !== k);
    lineParts = lineParts.map((p) => simplify(Array.isArray(p) ? p.map(([at, w]) => [at, shift(w)] as [number, Who]) as LinePart : shift(p)));
  }

  function rename(k: number, name: string) {
    if (!parts) return;
    parts = parts.map((p, i) => (i === k ? { name } : p));
  }

  function nextSung(from: number): number {
    for (let i = from + 1; i < lines.length; i++) if (sung(i)) return i;
    return from;
  }
  function prevSung(from: number): number {
    for (let i = from - 1; i >= 0; i--) if (sung(i)) return i;
    return from;
  }

  function assign(line: number, who: Who) {
    if (!lineParts) return;
    lineParts = lineParts.map((p, i) => (i === line ? who : p));
  }

  function select(line: number) {
    selected = line;
    splitting = false;
    queueMicrotask(() => listEl?.querySelector(`[data-line="${line}"]`)?.scrollIntoView({ block: 'nearest' }));
  }

  /**
   * In the split view: word `w`, and the words after it sung by the same
   * singer, move on to the next singer in turn. One click handles a
   * call-and-response line; click again to go round the singers.
   */
  function cycleFromWord(line: number, w: number) {
    if (!lineParts || !parts) return;
    const text = lines[line]![1];
    const starts = wordStarts(text);
    const segs = segmentsOf(text, lineParts[line]);
    const who: Who[] = starts.map((at) => segs.find((sg) => at >= sg.start && at < sg.end)?.who ?? 'all');
    const old = who[w]!;
    const next = choices[(choices.indexOf(old) + 1) % choices.length]!;
    for (let k = w; k < who.length && who[k] === old; k++) who[k] = next;
    const split: [number, Who][] = [];
    who.forEach((x, k) => {
      if (k === 0 || x !== who[k - 1]) split.push([k === 0 ? 0 : starts[k]!, x]);
    });
    lineParts = lineParts.map((p, i) => (i === line ? simplify(split as LinePart) : p));
  }

  function onKey(event: KeyboardEvent) {
    if (!parts || !lineParts || selected < 0) return;
    const target = event.target;
    if (target instanceof Element && target.closest('input, textarea, select')) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const key = event.key.toLowerCase();
    if (/^[1-4]$/.test(key) && Number(key) <= parts.length) {
      assign(selected, Number(key) - 1);
      select(nextSung(selected));
    } else if (key === 'a') {
      assign(selected, 'all');
      select(nextSung(selected));
    } else if (key === 's') {
      splitting = !splitting;
    } else if (event.key === 'ArrowDown') {
      select(nextSung(selected));
    } else if (event.key === 'ArrowUp') {
      select(prevSung(selected));
    } else {
      return;
    }
    event.preventDefault();
  }

  const clock = (s: number) => {
    const m = Math.floor(s / 60);
    return `${m}:${(s - m * 60).toFixed(1).padStart(4, '0')}`;
  };
</script>

<svelte:window onkeydown={onKey} />

<section class="card">
  <h3>Duet parts</h3>

  {#if !parts || !lineParts}
    <p class="muted small">A solo song. For a duet or group song, split the lyrics into parts and each part shows in its own colour on the stage.</p>
    <div><button disabled={lines.length === 0} onclick={start}>Split into parts</button></div>
  {:else}
    <div class="names">
      {#each parts as part, k (k)}
        <label class="name">
          <span class="swatch" style:background={colourOf(k)}>{k + 1}</span>
          <input value={part.name} maxlength="40" oninput={(e) => rename(k, e.currentTarget.value)} aria-label="Name of part {k + 1}" />
          {#if parts.length > 2}<button class="ghost small" onclick={() => removePart(k)} title="Remove this part">✕</button>{/if}
        </label>
      {/each}
      <span class="name all"><span class="swatch" style:background={ALL_COLOUR}>A</span> Everyone</span>
      {#if parts.length < MAX_PARTS}<button class="ghost small" onclick={addPart}>+ Part</button>{/if}
    </div>

    {#if mismatch}
      <p class="flag">
        The parts were made for {lineParts.length} lines, but LRCLIB has {lines.length} now.
        <button onclick={resetToLyrics}>Start the split again (names kept)</button>
      </p>
    {:else}
      <p class="muted small">
        Click a line, then press <kbd>1</kbd>–<kbd>{parts.length}</kbd> for a part or <kbd>A</kbd> for everyone; the next line is picked for you.
        <kbd>↑</kbd> <kbd>↓</kbd> move, <kbd>S</kbd> splits a line where the singers swap mid-line.
      </p>
      <div class="counts">
        {#each counts as c (c.who)}
          <span style:color={colourOf(c.who)}>{nameOf(c.who, parts)} {c.lines}</span>
        {/each}
      </div>

      <ol class="lines" bind:this={listEl}>
        {#each lines as [t, text], i (i)}
          {@const segs = segmentsOf(text, lineParts[i])}
          <li data-line={i} class:sel={i === selected} class:playing={i === playingLine} class:gap={!text.trim()}>
            <button class="time" onclick={() => onJump(i)} title="Play from just before this line">{clock(t + offset)}</button>
            {#if text.trim()}
              <button class="text" onclick={() => select(i)}>
                {#each segs as seg, s (s)}<span style:color={colourOf(seg.who)}>{text.slice(seg.start, seg.end)}</span>{/each}
              </button>
              {#if i === selected}
                <span class="pick">
                  {#each choices as who (who)}
                    <button class="chip" style:--c={colourOf(who)} onclick={() => { assign(i, who); select(nextSung(i)); }}>{who === 'all' ? 'A' : who + 1}</button>
                  {/each}
                  <button class="chip split" class:on={splitting} onclick={() => (splitting = !splitting)} title="Split this line (S)">Split</button>
                </span>
              {/if}
            {:else}
              <span class="text dim">·</span>
            {/if}
          </li>
          {#if i === selected && splitting && text.trim()}
            <li class="splitter">
              <span class="muted small">Click the word where a new singer starts: it and the words after it move to the next singer. Click again to go round the singers.</span>
              <span class="words">
                {#each wordStarts(text) as at, w (w)}
                  {@const who = segs.find((sg) => at >= sg.start && at < sg.end)?.who ?? 'all'}
                  <button class="word" style:color={colourOf(who)} onclick={() => cycleFromWord(i, w)}>{text.slice(at).split(/\s/)[0]}</button>
                {/each}
              </span>
            </li>
          {/if}
        {/each}
      </ol>
    {/if}

    <div class="row">
      {#if confirmRemove}
        <span class="muted small">Make it a solo song again?</span>
        <button class="ghost danger" onclick={removeAll}>Remove parts</button>
        <button class="ghost" onclick={() => (confirmRemove = false)}>Cancel</button>
      {:else}
        <button class="ghost small" onclick={() => (confirmRemove = true)}>Remove parts…</button>
      {/if}
    </div>
  {/if}
</section>

<style>
  .card {
    padding: 1em;
    border-radius: 0.7em;
    background: #15151f;
    border: 1px solid #22223a;
    display: grid;
    gap: 0.6em;
  }
  h3 {
    margin: 0;
    font-size: 0.85em;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: #9a9ab0;
  }
  .names {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5em;
    align-items: center;
  }
  .name {
    display: flex;
    align-items: center;
    gap: 0.35em;
  }
  .name input {
    width: 8em;
  }
  .name.all {
    color: #b0b0c4;
    font-size: 0.9em;
  }
  .swatch {
    display: grid;
    place-items: center;
    width: 1.6em;
    height: 1.6em;
    border-radius: 0.35em;
    color: #111;
    font-weight: 800;
    font-size: 0.85em;
  }
  .counts {
    display: flex;
    flex-wrap: wrap;
    gap: 0.9em;
    font-size: 0.85em;
    font-weight: 650;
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
  .lines {
    list-style: none;
    margin: 0;
    padding: 0;
    max-height: 26em;
    overflow-y: auto;
    border-top: 1px solid #22223a;
  }
  .lines li {
    display: grid;
    grid-template-columns: 4.6em 1fr auto;
    gap: 0.5em;
    align-items: center;
    padding: 0.1em 0.3em;
    border-radius: 0.35em;
  }
  .lines li.sel {
    background: #22223a;
  }
  .lines li.playing .time {
    color: #ffcc1a;
  }
  .lines li.gap {
    opacity: 0.5;
  }
  .time {
    background: transparent;
    border: 0;
    padding: 0.2em;
    color: #8a8aa0;
    font-size: 0.85em;
    font-variant-numeric: tabular-nums;
    text-align: left;
  }
  .text {
    background: transparent;
    border: 0;
    padding: 0.25em 0.2em;
    text-align: left;
    font-weight: 600;
  }
  .dim {
    color: #55556e;
  }
  .pick {
    display: flex;
    gap: 0.25em;
  }
  .chip {
    min-width: 1.9em;
    padding: 0.15em 0.4em;
    border-radius: 0.35em;
    background: transparent;
    border: 1px solid var(--c, #55556e);
    color: var(--c, #ececf3);
    font-weight: 800;
    font-size: 0.85em;
  }
  .chip.split {
    --c: #b0b0c4;
  }
  .chip.split.on {
    background: #b0b0c4;
    color: #111;
  }
  .splitter {
    display: grid !important;
    grid-template-columns: 1fr !important;
    gap: 0.4em;
    padding: 0.5em 0.6em 0.7em 5.2em !important;
    background: #1c1c2c;
  }
  .words {
    display: flex;
    flex-wrap: wrap;
    gap: 0.3em;
  }
  .word {
    background: #13131c;
    border: 1px solid #33334d;
    border-radius: 0.35em;
    padding: 0.2em 0.5em;
    font-weight: 700;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5em;
    align-items: center;
  }
</style>
