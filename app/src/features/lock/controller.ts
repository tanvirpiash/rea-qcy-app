/**
 * App lock state machine. Platform calls come in as dependencies, so all of it is tested.
 *
 * - The clock is elapsed-realtime: it runs through deep sleep and ignores the wall clock.
 * - A prompt sends the app to the background on some paths and returns it later, in either order
 *   with its own result. Events during a prompt are noted, never acted on, or it would relock
 *   itself.
 * - Only a new lock arms the automatic prompt, and starting it disarms it, so no AppState event can
 *   start another one.
 */

import { withDeadline } from "../../lib/deadline";
import { useLockStore } from "../../store/lock";
import {
  type AuthOutcome,
  authOutcome,
  type AuthResult,
  type LockAfter,
  lockOnReturn,
  PROMPT_SETTLE_MS,
} from "./lockTiming";

/** `SecurityLevel.NONE`: no biometric, PIN, pattern or password. */
const NO_SECURITY = 0;
/** A prompt can wait for the user, but a promise that never settles must not hold the lock. */
const PROMPT_DEADLINE_MS = 120_000;

const TOO_MANY_ATTEMPTS = "Too many attempts. Wait a moment, or use your screen lock.";
const UNLOCK_FAILED = "Could not unlock. Try again.";

export interface LockDeps {
  /** Elapsed-realtime in ms. Null when it cannot be read. */
  clock(): number | null;
  isActive(): boolean;
  enrolledLevel(): Promise<number>;
  authenticate(promptMessage: string): Promise<AuthResult>;
  cancelAuth(): Promise<void>;
  /** Rejects when not saved. Also applies the recent-apps privacy flag. */
  save(enabled: boolean, lockAfter: LockAfter): Promise<void>;
  /** The lock was turned off because the phone no longer has a screen lock. */
  noticeTurnedOff(): void;
  unlocked(): void;
}

export type ToggleResult = "done" | "cancelled" | "noCredential" | "failed";

export function createLockController(deps: LockDeps) {
  const state = () => useLockStore.getState();
  const set = useLockStore.setState;

  let active = deps.isActive();
  let leftAt: number | null = null;
  let settleUntil: number | null = null;
  let autoPrompt = state().phase === "locked";
  let screenReady = false;
  let rootSeen = false;
  let authenticating = false;
  /** Set while a prompt runs and the app is away. Its end decides whether that was the prompt. */
  let awayDuringPrompt: number | null = null;
  let attempt = 0;

  const lockNow = () => {
    autoPrompt = true;
    leftAt = null;
    settleUntil = null;
    set({ phase: "locked", message: null });
  };

  const cover = (at: number | null, until: number | null) => {
    const { enabled, phase } = state();
    if (!enabled || phase !== "unlocked") return;
    leftAt = at;
    settleUntil = until;
    set({ phase: "covered" });
  };

  const judgeReturn = () => {
    if (state().phase !== "covered") return;
    const lock = lockOnReturn({
      leftAt,
      now: deps.clock(),
      lockAfter: state().lockAfter,
      settleUntil,
    });
    if (lock) {
      lockNow();
      return;
    }
    leftAt = null;
    settleUntil = null;
    set({ phase: "unlocked" });
  };

  const maybeAutoPrompt = () => {
    if (!autoPrompt || !active || !screenReady || authenticating) return;
    if (state().phase !== "locked") return;
    autoPrompt = false;
    void unlock();
  };

  /** After a prompt ends with the app still away: cover it, unless the return is on its way. */
  const settle = () => {
    if (active) return;
    const now = deps.clock();
    cover(awayDuringPrompt ?? now, now === null ? null : now + PROMPT_SETTLE_MS);
  };

  const prompt = async (promptMessage: string): Promise<AuthOutcome> => {
    const level = await deps.enrolledLevel().catch(() => null);
    if (level === NO_SECURITY) return "noCredential";
    const outcome = authOutcome(await deps.authenticate(promptMessage));
    if (outcome !== "unavailable") return outcome;
    const recheck = await deps.enrolledLevel().catch(() => null);
    return recheck === NO_SECURITY ? "noCredential" : "unavailable";
  };

  /** Null when a newer attempt took over: the newer one owns the result. */
  const runAuth = async (promptMessage: string): Promise<AuthOutcome | null> => {
    // A prompt on screen takes every touch, so a press here means the last one never ended.
    if (authenticating) await deps.cancelAuth().catch(() => undefined);
    const id = ++attempt;
    authenticating = true;
    awayDuringPrompt = null;
    set({ message: null });
    const outcome = await withDeadline(prompt(promptMessage), PROMPT_DEADLINE_MS, "Prompt").catch(
      (): AuthOutcome => "busy",
    );
    if (id !== attempt) return null;
    authenticating = false;
    // Native refuses every later prompt until its state is cleared.
    if (outcome === "busy") await deps.cancelAuth().catch(() => undefined);
    return outcome;
  };

  const accept = () => {
    autoPrompt = false;
    set({ phase: "unlocked", contentReady: true, message: null });
  };

  /** Without a screen lock nothing can unlock the app, and the owner must never be locked out. */
  const turnOffForNoCredential = async () => {
    await deps.save(false, state().lockAfter).catch(() => undefined);
    set({ enabled: false });
    accept();
    deps.noticeTurnedOff();
  };

  async function unlock(): Promise<void> {
    if (state().phase !== "locked") return;
    const outcome = await runAuth("Unlock QCY");
    switch (outcome) {
      case null:
      case "cancelled":
        break;
      case "success":
        accept();
        deps.unlocked();
        break;
      case "noCredential":
        await turnOffForNoCredential();
        break;
      case "lockout":
        set({ message: TOO_MANY_ATTEMPTS });
        break;
      default:
        set({ message: UNLOCK_FAILED });
    }
    settle();
  }

  async function setEnabled(next: boolean): Promise<ToggleResult> {
    if (next === state().enabled) return "done";
    if (authenticating) return "cancelled";
    const outcome = await runAuth(next ? "Turn on app lock" : "Turn off app lock");
    // With no screen lock left there is nothing to prove, so turning off goes through.
    const allowed = outcome === "success" || (!next && outcome === "noCredential");
    if (!allowed) {
      settle();
      if (outcome === "noCredential") return "noCredential";
      return outcome === "cancelled" || outcome === null ? "cancelled" : "failed";
    }
    try {
      await deps.save(next, state().lockAfter);
    } catch {
      settle();
      return "failed";
    }
    set({ enabled: next });
    settle();
    return "done";
  }

  async function setLockAfter(lockAfter: LockAfter): Promise<boolean> {
    try {
      await deps.save(state().enabled, lockAfter);
    } catch {
      return false;
    }
    set({ lockAfter });
    return true;
  }

  function onAppState(next: string): void {
    if (next === "active") {
      active = true;
      if (authenticating) {
        awayDuringPrompt = null;
        return;
      }
      judgeReturn();
      maybeAutoPrompt();
    } else if (next === "background") {
      active = false;
      if (authenticating) awayDuringPrompt = deps.clock();
      else cover(deps.clock(), null);
    }
  }

  /**
   * Runs before the root's first read of the store. A second root in one JS runtime is a new
   * activity: the service keeps the runtime alive after the app is swiped away, so this is a launch
   * to the user, and `Lock after` does not apply.
   */
  function rootMounted(): void {
    screenReady = false;
    if (authenticating) {
      attempt += 1;
      authenticating = false;
      void deps.cancelAuth().catch(() => undefined);
    }
    if (rootSeen && state().enabled) {
      lockNow();
      set({ contentReady: false });
    }
    rootSeen = true;
  }

  /** Only a mounted lock screen prompts, which a headless start never has. */
  function screenMounted(): void {
    screenReady = true;
    active = deps.isActive();
    maybeAutoPrompt();
  }

  function screenUnmounted(): void {
    screenReady = false;
  }

  return {
    unlock,
    setEnabled,
    setLockAfter,
    onAppState,
    rootMounted,
    screenMounted,
    screenUnmounted,
  };
}

export type LockController = ReturnType<typeof createLockController>;
