/** Where a step of the story is on the page, in pixels. */
export interface Step {
  top: number;
  height: number;
}

/** Where to scroll for a point of the story: the other way around. */
export function scrollFor(steps: readonly Step[], progress: number, window: number): number {
  const index = Math.floor(progress);
  const [step, next] = [steps[index], steps[index + 1]];
  if (!step || index === 0 && progress === 0) return 0;
  if (progress === index || !next) return step.top;
  const leaves = step.top + step.height - window;
  return leaves + (progress - index) * (next.top - leaves);
}

/**
 * How far the story is: 0 is the first screen, 1 the plan, and so on. A step
 * stands still for as long as it is higher than the window. The way to the next
 * one takes a whole window.
 */
export function progressOf(steps: readonly Step[], scrolled: number, window: number): number {
  for (const [index, { top, height }] of steps.entries()) {
    const leaves = top + height - window;
    if (scrolled <= leaves) return index;
    const next = steps[index + 1];
    if (!next) return index;
    if (scrolled < next.top) return index + (scrolled - leaves) / (next.top - leaves);
  }
  return 0;
}
