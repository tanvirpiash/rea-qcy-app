/**
 * One shared element flight at a time, kept fail safe. A flight only takes over the screen once
 * both ends have been measured, and every path out of it (landed, target never appeared, back
 * pressed, a lost animation callback) ends in `flight: null`, where everything renders normally.
 */

import type { ReactNode } from "react";
import { create } from "zustand";

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Bounds {
  width: number;
  height: number;
}

/** `root` flies above the navigator, `sheet` inside a bottom sheet's own window. */
export type HeroLayerName = "root" | "sheet";

export interface Flight {
  token: number;
  id: string;
  layer: HeroLayerName;
  from: Rect;
  /** Null until the destination is measured. Nothing is drawn or hidden on the source before. */
  to: Rect | null;
  /** Rendered at the destination's size and scaled down to the source. */
  content: ReactNode;
}

/** How long the destination may take to appear. Longer and the flight is dropped unseen. */
export const HERO_WAIT_MS = 320;
/** Margin on top of the animation, for a completion callback that never arrives. */
export const HERO_LAND_GRACE_MS = 240;

/** Off the screen or empty means a measurement taken before layout, or of a hidden view. */
export function isUsableRect(rect: Rect, bounds: Bounds): boolean {
  const { x, y, width, height } = rect;
  if (![x, y, width, height].every(Number.isFinite)) return false;
  if (width <= 0 || height <= 0) return false;
  return x < bounds.width && y < bounds.height && x + width > 0 && y + height > 0;
}

export interface FlightDelta {
  dx: number;
  dy: number;
  scale: number;
}

/**
 * The transform that places a box of `to`'s size over `from`, for transforms applied around the
 * box's centre. Scale comes from the height and the top left corners meet: text keeps its left
 * edge whatever its width, and a same-shaped image lands exactly on the source either way.
 */
export function flightDelta(from: Rect, to: Rect): FlightDelta {
  const scale = from.height / to.height;
  return {
    dx: from.x + (to.width * scale) / 2 - (to.x + to.width / 2),
    dy: from.y + (to.height * scale) / 2 - (to.y + to.height / 2),
    scale,
  };
}

export const useHeroStore = create<{ flight: Flight | null }>(() => ({ flight: null }));

let lastToken = 0;
let watchdog: ReturnType<typeof setTimeout> | null = null;

function arm(token: number, delay: number): void {
  if (watchdog) clearTimeout(watchdog);
  watchdog = setTimeout(() => finishFlight(token), delay);
}

export function beginFlight(request: Pick<Flight, "id" | "layer" | "from" | "content">): number {
  const token = ++lastToken;
  useHeroStore.setState({ flight: { ...request, token, to: null } });
  arm(token, HERO_WAIT_MS);
  return token;
}

/** The destination reports where it is. Only the first good report counts. */
export function landFlight(id: string, to: Rect, bounds: Bounds, flyMs: number): void {
  const { flight } = useHeroStore.getState();
  if (flight?.id !== id || flight.to || !isUsableRect(to, bounds)) return;
  useHeroStore.setState({ flight: { ...flight, to } });
  arm(flight.token, flyMs + HERO_LAND_GRACE_MS);
}

/** Token guarded: a late callback from an old flight must not end the current one. */
export function finishFlight(token: number): void {
  if (useHeroStore.getState().flight?.token !== token) return;
  if (watchdog) clearTimeout(watchdog);
  watchdog = null;
  useHeroStore.setState({ flight: null });
}

/** The destination went away, for example back was pressed mid flight. */
export function abortFlight(id: string): void {
  const { flight } = useHeroStore.getState();
  if (flight?.id === id) finishFlight(flight.token);
}
