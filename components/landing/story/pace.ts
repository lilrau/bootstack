/** The part of the page that is told while somebody scrolls, in pixels. */
export interface Told {
  end: number;
  window: number;
}

/** Windows per second, at most. A step of the story is one and a half. */
const FASTEST = 1.7;
/** How much of the way that is left the page goes in a second, at first. */
export const PULL = 6;
/** What a strong turn of the wheel can still leave to go, in windows. */
const AHEAD = 1.4;

/** Where the wheel wants to go. Turning back counts at once, whatever was left to go. */
export function wish(at: number, wanted: number | null, delta: number, { window }: Told): number {
  const from = wanted === null || Math.sign(wanted - at) !== Math.sign(delta) ? at : wanted;
  return Math.min(at + AHEAD * window, Math.max(at - AHEAD * window, from + delta));
}

/** How far of that to aim for now. The page follows its aim, so a near one is what keeps it from going too fast. */
export function aim(at: number, wanted: number, { end, window }: Told): number {
  const most = (FASTEST * window) / PULL;
  // Under the story the page is a page like any other.
  if (at >= end) return Math.max(wanted, end - most);
  return Math.min(at + most, Math.max(at - most, wanted));
}
