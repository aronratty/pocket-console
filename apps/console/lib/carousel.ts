// The mouse and phone cursor share the same edge zones.
export function scrollAtEdge(rail: HTMLElement, x: number, dt: number) {
  const bounds = rail.getBoundingClientRect();
  const edge = Math.min(124, bounds.width * .18);
  const left = (bounds.left + edge - x) / edge;
  const right = (x - bounds.right + edge) / edge;
  const direction = left > 0 ? -1 : right > 0 ? 1 : 0;
  const max = rail.scrollWidth - rail.clientWidth;
  if (!direction || max <= 0) return;
  const speed = 260 + 360 * Math.min(1, Math.max(left, right));
  rail.scrollLeft = Math.min(max, Math.max(0, rail.scrollLeft + direction * speed * dt));
}
