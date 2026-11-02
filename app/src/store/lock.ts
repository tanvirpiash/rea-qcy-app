import { create } from "zustand";

import { DEFAULT_LOCK_AFTER, type LockAfter } from "../features/lock/lockTiming";

/**
 * `covered` hides the app while it is away and the timeout has not been judged yet: it is drawn
 * before the app returns, so no content shows for the first frame back. `locked` asks to unlock.
 */
export type LockPhase = "unlocked" | "covered" | "locked";

export interface LockState {
  enabled: boolean;
  lockAfter: LockAfter;
  phase: LockPhase;
  /** False until the first unlock of this launch: routes are not even mounted before it. */
  contentReady: boolean;
  /** Why the last attempt failed. A cancel is not a failure. */
  message: string | null;
}

/** Written only by the lock controller, which fills it in before the first render. */
export const useLockStore = create<LockState>(() => ({
  enabled: false,
  lockAfter: DEFAULT_LOCK_AFTER,
  phase: "unlocked",
  contentReady: true,
  message: null,
}));
