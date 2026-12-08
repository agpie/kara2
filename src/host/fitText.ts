/**
 * Shrinks a one-line element's font until it fits its parent's width.
 * Use on an inline-block, nowrap element: `<span use:fitText={text}>`.
 */
export function fitText(node: HTMLElement, _text?: string) {
  const fit = () => {
    node.style.fontSize = '';
    const room = node.parentElement?.clientWidth ?? 0;
    const width = node.scrollWidth;
    if (room > 0 && width > room) {
      const size = parseFloat(getComputedStyle(node).fontSize);
      node.style.fontSize = `${Math.floor(((size * room) / width) * 0.94)}px`;
    }
  };

  const observer = new ResizeObserver(fit);
  if (node.parentElement) observer.observe(node.parentElement);
  fit();

  return {
    update: () => requestAnimationFrame(fit),
    destroy: () => observer.disconnect(),
  };
}
