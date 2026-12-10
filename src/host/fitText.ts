/**
 * Shrinks a one-line element's font until it fits its parent's width.
 * The element should be inline-block and nowrap. Call it after the text is
 * on screen; `Fitter` re-fits only when the text or the room changes.
 */
export function fitToParent(node: HTMLElement): void {
  node.style.fontSize = '';
  const room = node.parentElement?.clientWidth ?? 0;
  const width = node.scrollWidth;
  if (room > 0 && width > room) {
    const size = parseFloat(getComputedStyle(node).fontSize);
    node.style.fontSize = `${Math.floor(((size * room) / width) * 0.94)}px`;
  }
}

/** Remembers what it last fitted, so calling it every frame is cheap. */
export class Fitter {
  #node: HTMLElement | null = null;
  #text = '';
  #room = -1;

  /** Fits `node` if its text or its parent's width has changed. Returns true if it re-fitted. */
  fit(node: HTMLElement | undefined | null): boolean {
    if (!node) return false;
    const text = node.textContent ?? '';
    const room = node.parentElement?.clientWidth ?? 0;
    if (node === this.#node && text === this.#text && room === this.#room) return false;
    this.#node = node;
    this.#text = text;
    this.#room = room;
    fitToParent(node);
    return true;
  }
}

// ---------------------------------------------------------------- long lines

/** Characters [start, end) of a line's text shown on one row. */
export type Row = [start: number, end: number];

export interface LinePlan {
  text: string;
  /** Font size in px, or null for the natural size. */
  size: number | null;
  /** One row, or two when the line won't fit even at the smallest size. */
  rows: Row[];
}

/** The smallest a line may shrink to (of its natural size) before it wraps. */
export const MIN_SCALE = 0.6;
/** Room kept spare so the letters' outline doesn't touch the edge. */
const SLACK = 0.94;

/**
 * How to show a line in `room` px: at its natural size if it fits; shrunk to
 * fit, down to MIN_SCALE of the natural size; past that, wrapped over two
 * rows at the word break that balances them, and shrunk again only if a row
 * is still too wide. `width` measures text at the natural size.
 */
export function planLine(text: string, width: (s: string) => number, room: number, natural: number): LinePlan {
  const one: Row[] = [[0, text.length]];
  if (room <= 0 || !text) return { text, size: null, rows: one };
  const fit = room * SLACK;
  const full = width(text);
  if (full <= fit) return { text, size: null, rows: one };
  const shrunk = (natural * fit) / full;
  if (shrunk >= natural * MIN_SCALE) return { text, size: Math.floor(shrunk), rows: one };

  // Too long even at the smallest size: two rows, split at the space that
  // makes the wider row as narrow as it can be.
  let best: { rows: Row[]; widest: number } | null = null;
  for (let i = text.indexOf(' '); i > 0; i = text.indexOf(' ', i + 1)) {
    const a = text.slice(0, i).trimEnd();
    const b = text.slice(i + 1).trimStart();
    if (!a || !b) continue;
    const widest = Math.max(width(a), width(b));
    if (!best || widest < best.widest) {
      const start2 = i + 1 + (text.slice(i + 1).length - text.slice(i + 1).trimStart().length);
      best = { rows: [[0, a.length], [start2, text.length]], widest };
    }
  }
  if (!best) return { text, size: Math.floor(shrunk), rows: one }; // one long word: shrink it
  const size = best.widest <= fit ? null : Math.floor((natural * fit) / best.widest);
  return { text, size, rows: best.rows };
}

let canvas: CanvasRenderingContext2D | null | undefined;

/** Measures text in a CSS font (e.g. "800 96px Inter"), with a canvas. */
export function textWidth(text: string, font: string): number {
  if (canvas === undefined) canvas = document.createElement('canvas').getContext('2d');
  if (!canvas) return text.length * parseFloat(font.match(/(\d+(?:\.\d+)?)px/)?.[1] ?? '16') * 0.55;
  canvas.font = font;
  return canvas.measureText(text).width;
}

/** The CSS font an element's text is drawn in, and its size in px. */
export function fontOf(el: HTMLElement): { font: string; size: number } {
  const style = getComputedStyle(el);
  return { font: `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`, size: parseFloat(style.fontSize) };
}
