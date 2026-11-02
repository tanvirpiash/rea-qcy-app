/** App lock rules with no platform in them. The controller supplies the clock and the events. */

export const LOCK_AFTER_OPTIONS = [
  { value: "immediately", label: "Immediately" },
  { value: "1m", label: "1 minute" },
  { value: "5m", label: "5 minutes" },
] as const;

export type LockAfter = (typeof LOCK_AFTER_OPTIONS)[number]["value"];

export const DEFAULT_LOCK_AFTER: LockAfter = "1m";
/** A stored value that can't be read must not weaken the lock. */
const UNREADABLE_LOCK_AFTER: LockAfter = "immediately";

const LOCK_AFTER_MS: Record<LockAfter, number> = {
  immediately: 0,
  "1m": 60_000,
  "5m": 300_000,
};

/** How long after a prompt ends its own background event still counts as the prompt. */
export const PROMPT_SETTLE_MS = 2_000;

export function parseLockAfter(value: unknown): LockAfter {
  if (value === null || value === undefined) return DEFAULT_LOCK_AFTER;
  return LOCK_AFTER_OPTIONS.some((option) => option.value === value)
    ? (value as LockAfter)
    : UNREADABLE_LOCK_AFTER;
}

export interface StoredLock {
  enabled: boolean;
  lockAfter: string | null;
}

/**
 * The state of a launch. The flag is read synchronously from native storage, so unlike settings it
 * has no hydration to wait for or fail. An unreadable flag is not a flag that is on.
 */
export function initialLock(stored: StoredLock | null) {
  const enabled = stored?.enabled === true;
  return {
    enabled,
    lockAfter: parseLockAfter(stored?.lockAfter),
    phase: enabled ? ("locked" as const) : ("unlocked" as const),
    contentReady: !enabled,
    message: null,
  };
}

export interface ReturnCheck {
  /** Elapsed-realtime when the app left. Null when it could not be read. */
  leftAt: number | null;
  /** Elapsed-realtime now. Null when it could not be read. */
  now: number | null;
  lockAfter: LockAfter;
  /** Until this time a return is the end of a prompt, not a visit. */
  settleUntil?: number | null;
}

/** Anything that cannot be measured locks, and so does a clock that runs backward. */
export function lockOnReturn({ leftAt, now, lockAfter, settleUntil = null }: ReturnCheck): boolean {
  if (leftAt === null || now === null) return true;
  if (!Number.isFinite(leftAt) || !Number.isFinite(now)) return true;
  const away = now - leftAt;
  if (away < 0) return true;
  if (settleUntil !== null && now <= settleUntil) return false;
  return away >= LOCK_AFTER_MS[lockAfter];
}

export type AuthOutcome =
  | "success"
  | "cancelled"
  | "lockout"
  /** The phone has no PIN, pattern or password. */
  | "noCredential"
  /** No biometric or credential could be used right now. Could be either. */
  | "unavailable"
  /** The native module still thinks an earlier prompt is open. */
  | "busy"
  | "failed";

export type AuthResult = { success: true } | { success: false; error: string };

export function authOutcome(result: AuthResult): AuthOutcome {
  if (result.success) return "success";
  switch (result.error) {
    case "user_cancel":
    case "system_cancel":
      return "cancelled";
    case "app_cancel":
      return "busy";
    case "lockout":
      return "lockout";
    case "not_enrolled":
    case "passcode_not_set":
      return "noCredential";
    case "not_available":
      return "unavailable";
    default:
      return "failed";
  }
}

/** The route of one of this app's own links, null for anything else. */
export function routeOfLink(url: string): string | null {
  const match = /^qcyapp:\/\/([^?#]*)/.exec(url);
  if (!match) return null;
  return `/${match[1]!.replace(/^\/+/, "")}`;
}
