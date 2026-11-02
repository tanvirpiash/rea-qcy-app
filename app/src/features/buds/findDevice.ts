/**
 * Find device states and wording. The sound comes from a tone over the Bluetooth audio link, which
 * works on any firmware. Opcode 0x19 is sent as well, in case the firmware rings by itself.
 */

import {
  BudsStatusError,
  BudsDisconnectedError,
  BudsFindDeviceRefusedError,
  BudsTimeoutError,
} from "@/protocols/buds/errors";

export const FIND_SECONDS = 60;

export type FindFailure = "unsupported" | "noAnswer" | "offline";

export function classifyFindFailure(error: unknown): FindFailure {
  if (error instanceof BudsTimeoutError) return "noAnswer";
  if (error instanceof BudsDisconnectedError) return "offline";
  if (error instanceof BudsStatusError || error instanceof BudsFindDeviceRefusedError) {
    return "unsupported";
  }
  return "noAnswer";
}

export const NO_AUDIO_TEXT =
  "The buds aren't connected for audio. Take them out of the case, connect them in Bluetooth settings, and try again.";

export const FIND_FAILURE_TEXT: Record<FindFailure, string> = {
  unsupported: NO_AUDIO_TEXT,
  noAnswer: NO_AUDIO_TEXT,
  offline: "The buds disconnected. If they were ringing, they stop by themselves within a minute.",
};

/** A drop during a start or a ring is news. A drop with nothing going on is not. */
export const failureAfterDrop = (
  active: boolean,
  current: FindFailure | null,
): FindFailure | null => (active ? "offline" : current);

export const secondsLeft = (until: number, now: number): number =>
  Math.max(0, Math.ceil((until - now) / 1000));

/** The device said its ring ended: search type device, op stop. */
export const isRingStopNotice = (notice: { type: number; op: number } | null): boolean =>
  notice !== null && notice.type === 1 && notice.op === 0;

export interface RingSteps {
  /** True when the tone is playing. */
  tone(): Promise<boolean>;
  device(): Promise<void>;
  /** The screen went away or the buds dropped while this was starting. */
  cancelled(): boolean;
  stop(): void;
}

/**
 * Starts a ring. Starting takes seconds, and the user can leave in the meantime: a tone that begins
 * after that has nobody left to stop it, so whatever started late is stopped here.
 */
export async function startRing(steps: RingSteps): Promise<"started" | "cancelled"> {
  const playing = await steps.tone();
  const landed = () => {
    if (!steps.cancelled()) return "started";
    steps.stop();
    return "cancelled";
  };
  if (playing) {
    const outcome = landed();
    // The sound is already playing, so the firmware's answer doesn't matter.
    if (outcome === "started") void steps.device().catch(() => undefined);
    return outcome;
  }
  await steps.device();
  return landed();
}
