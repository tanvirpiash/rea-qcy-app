/**
 * Replacing a damaged database. This only ever runs because the owner pressed Reset app data and
 * confirmed: nothing here is called from the startup path, and a failed open never leads here.
 * Pure of expo-sqlite, so the order of the steps is tested.
 */

import type { BoundDevice, DeviceKind } from "./repositories/devices";

/** How a database failure reads. Only `damaged` is worth offering a reset for. */
export type DatabaseHealth = "ok" | "transient" | "damaged";

/** Locks, a full disk, memory and deadlines pass by themselves. A reset would not fix them. */
const TRANSIENT =
  /SQLITE_BUSY|SQLITE_LOCKED|SQLITE_FULL|SQLITE_NOMEM|is locked|is busy|disk is full|out of memory|timed out/i;

export function classifyDatabaseError(error: unknown): DatabaseHealth {
  const text = error instanceof Error ? `${error.name} ${error.message}` : String(error);
  return TRANSIENT.test(text) ? "transient" : "damaged";
}

/** `PRAGMA quick_check` answers "ok", or a line per problem. */
export async function probeDatabase(
  check: () => Promise<{ quick_check?: unknown } | null>,
): Promise<DatabaseHealth> {
  try {
    const row = await check();
    return row?.quick_check === "ok" ? "ok" : "damaged";
  } catch (error) {
    return classifyDatabaseError(error);
  }
}

export interface ResetSteps {
  /** Stops new work. False while a transaction is running: then nothing else may happen. */
  hold(): Promise<boolean>;
  /** Null when they cannot be read. */
  readDevices(): Promise<BoundDevice[] | null>;
  close(): Promise<void>;
  remove(): Promise<void>;
  /** Opens and migrates. After a failed reset this brings back whatever is still on disk. */
  reopen(): Promise<void>;
  saveDevice(device: BoundDevice): Promise<void>;
  /** Always the last step. */
  release(): void;
}

export type ResetResult =
  | { status: "busy" }
  | { status: "failed"; error: unknown }
  /** `kept` is empty when the devices must be added again. */
  | { status: "done"; kept: DeviceKind[] };

const usable = (device: BoundDevice): boolean =>
  (device.kind === "watch" || device.kind === "buds") &&
  typeof device.deviceId === "string" &&
  device.deviceId !== "";

/** `known` is what the running app still holds, for when the table itself is what broke. */
export async function resetDatabase(
  steps: ResetSteps,
  known: readonly BoundDevice[] = [],
): Promise<ResetResult> {
  if (!(await steps.hold())) return { status: "busy" };
  let replaced = false;
  try {
    const stored = await steps.readDevices().catch(() => null);
    await steps.close();
    await steps.remove();
    replaced = true;
    await steps.reopen();
    const devices = (stored ?? [...known]).filter(usable);
    const kept: DeviceKind[] = [];
    for (const device of devices) {
      // One damaged record must not lose the other, or fail a reset that has already happened.
      await steps.saveDevice(device).then(
        () => kept.push(device.kind),
        () => undefined,
      );
    }
    return { status: "done", kept };
  } catch (error) {
    if (!replaced) await steps.reopen().catch(() => undefined);
    return { status: "failed", error };
  } finally {
    steps.release();
  }
}
