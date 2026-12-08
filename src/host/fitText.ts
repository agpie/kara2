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
