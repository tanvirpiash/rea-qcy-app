/** The watch rings on after the hub is left, so this outlives the screen. */

import { create } from "zustand";

export const useFindWatch = create<{ ringing: boolean }>(() => ({ ringing: false }));

let timer: ReturnType<typeof setTimeout> | null = null;

export function markStopped(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  useFindWatch.setState({ ringing: false });
}

/** The watch stops by itself and may not say so, hence the deadline. */
export function markRinging(forMs: number): void {
  if (timer) clearTimeout(timer);
  timer = setTimeout(markStopped, forMs);
  useFindWatch.setState({ ringing: true });
}
