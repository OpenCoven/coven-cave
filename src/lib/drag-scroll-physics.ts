/**
 * The motion of a strip you drag: how it stretches past an end, where a throw
 * comes to rest, and the spring that carries it there. Pure numbers in CSS
 * pixels and milliseconds, so it can be tested without a browser.
 */

/** How far a throw travels: its speed (px/ms) carried for this long. */
const GLIDE_MS = 320;
/** Critically damped: it settles on a card without wobbling past it. */
const STIFFNESS = 150;
const DAMPING = 2 * Math.sqrt(STIFFNESS);
/** Only the end of the gesture counts, so a pause before letting go stops it. */
const VELOCITY_WINDOW_MS = 90;

export type DragSample = { x: number; t: number };

/** Past an end the strip follows less and less, up to a third of its width. */
export function rubberBand(position: number, max: number, width: number): number {
  const limit = Math.max(1, width / 3);
  const give = (over: number) => limit * (1 - 1 / (over / limit + 1));
  if (position < 0) return -give(-position);
  if (position > max) return max + give(position - max);
  return position;
}

/** Speed at release, in px/ms of scroll (dragging left scrolls right). */
export function releaseVelocity(samples: readonly DragSample[], now: number): number {
  const recent = samples.filter((sample) => now - sample.t <= VELOCITY_WINDOW_MS);
  const first = recent[0];
  const last = recent.at(-1);
  if (!first || !last || last.t - first.t < 1) return 0;
  return -(last.x - first.x) / (last.t - first.t);
}

/** The card edge nearest to where the throw would end. */
export function restingPoint(position: number, velocity: number, stops: readonly number[], max: number): number {
  const end = Math.min(max, Math.max(0, position + velocity * GLIDE_MS));
  let best = end;
  let gap = Infinity;
  for (const stop of [...stops, max]) {
    const at = Math.min(max, Math.max(0, stop));
    const distance = Math.abs(at - end);
    if (distance < gap) [best, gap] = [at, distance];
  }
  return best;
}

export type SpringState = { position: number; velocity: number };

/** One frame of the spring. Long frames are split so it never overshoots. */
export function stepSpring(state: SpringState, target: number, elapsedMs: number): SpringState {
  let { position, velocity } = state;
  let left = Math.min(elapsedMs, 64) / 1000;
  let speed = velocity * 1000;
  while (left > 0) {
    const dt = Math.min(left, 1 / 240);
    speed += (-STIFFNESS * (position - target) - DAMPING * speed) * dt;
    position += speed * dt;
    left -= dt;
  }
  velocity = speed / 1000;
  return { position, velocity };
}

export function isSettled(state: SpringState, target: number): boolean {
  return Math.abs(state.position - target) < 0.5 && Math.abs(state.velocity) < 0.02;
}
