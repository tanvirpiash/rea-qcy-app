/**
 * What a screen should do about a device's connection. The one place that turns the connection
 * store into a state and its wording, so every screen agrees. Pure, so it is tested.
 */

import type { AdapterState } from "../../../modules/qcy-native/types";
import type { DeviceKind } from "../../db/repositories/devices";
import type { DevicePhase } from "../../store/device";

export type LinkState =
  | "loading"
  /** The app could not read its own data, so it knows nothing about the devices. */
  | "failed"
  /** Never paired, or unpaired. Reconnecting cannot help. */
  | "unbound"
  /** Bound, but the phone itself is the problem. Nothing retries until it is back. */
  | "bluetoothOff"
  /** An attempt is running now. */
  | "connecting"
  /** Watch only: waiting for a tap on the watch, or for its restart. */
  | "confirming"
  /** The last attempt failed and the next one is scheduled. */
  | "retrying"
  /** Down with nothing pending. */
  | "offline"
  | "connected";

export type LinkAction = "reconnect" | "bluetooth" | "add" | "restart";

export interface LinkInput {
  loaded: boolean;
  /** The first load failed. It is retried on request and on return to the app. */
  startFailed?: boolean;
  bound: boolean;
  phase: DevicePhase;
  bluetooth: AdapterState;
  /** Epoch ms of the next automatic attempt. */
  nextRetryAt: number | null;
  now: number;
}

export interface LinkView {
  state: LinkState;
  /** Commands will work right now. */
  ready: boolean;
  /** Something is happening by itself: show progress, offer nothing to press. */
  busy: boolean;
  title: string;
  reason: string;
  /** What the user can do about it. Empty when there is nothing. */
  hint: string;
  /** A few words for a tile or a disabled row. */
  short: string;
  action: LinkAction | null;
  actionLabel: string;
}

const NOUN: Record<DeviceKind, string> = { watch: "watch", buds: "buds" };

const RANGE_HINT: Record<DeviceKind, string> = {
  watch: "Keep the watch charged and close to this phone. The app keeps trying by itself.",
  buds: "Take the buds out of the case and keep them close. The app keeps trying by itself.",
};

export const LAST_KNOWN = "Last known";

export function linkState(input: LinkInput): LinkState {
  const { loaded, startFailed, bound, phase, bluetooth, nextRetryAt } = input;
  if (!loaded) return startFailed ? "failed" : "loading";
  if (!bound) return "unbound";
  if (phase === "connected") return "connected";
  if (phase === "awaitingConfirm" || phase === "restarting") return "confirming";
  if (bluetooth === "turningOn") return "connecting";
  if (bluetooth !== "on") return "bluetoothOff";
  if (phase === "connecting") return "connecting";
  return nextRetryAt === null ? "offline" : "retrying";
}

/** Whole seconds, never below 1: at zero the attempt is about to start, not finished. */
export const retrySeconds = (nextRetryAt: number, now: number): number =>
  Math.max(1, Math.ceil((nextRetryAt - now) / 1000));

export function linkView(kind: DeviceKind, input: LinkInput): LinkView {
  const state = linkState(input);
  const noun = NOUN[kind];
  const base = { state, ready: false, busy: false, hint: "", action: null, actionLabel: "" };
  switch (state) {
    case "loading":
      return { ...base, busy: true, title: "Loading", reason: "", short: "Loading" };
    case "failed":
      return {
        ...base,
        title: "Could not load your devices",
        reason: "The app could not read its data on this phone.",
        short: "Could not load",
        action: "restart",
        actionLabel: "Try again",
      };
    case "connected":
      return { ...base, ready: true, title: "Connected", reason: "", short: "Connected" };
    case "unbound":
      return {
        ...base,
        title: kind === "watch" ? "No watch paired" : "No buds added",
        reason:
          kind === "watch"
            ? "Pair your QCY Active GT to use this."
            : "Add your QCY Buds ANC to use this.",
        short: "Not paired",
        action: "add",
        actionLabel: "Add a device",
      };
    case "bluetoothOff":
      return {
        ...base,
        title: "Bluetooth is off",
        reason: `Turn Bluetooth on so your ${noun} can connect.`,
        hint: "The app reconnects by itself once it is on.",
        short: "Bluetooth is off",
        action: "bluetooth",
        actionLabel: "Open Bluetooth settings",
      };
    case "connecting":
      return {
        ...base,
        busy: true,
        title: "Connecting",
        reason: `Connecting to your ${noun}. This screen updates by itself.`,
        short: "Connecting",
      };
    case "confirming":
      return {
        ...base,
        busy: true,
        title: input.phase === "restarting" ? "Restarting" : "Confirm on the watch",
        reason:
          input.phase === "restarting"
            ? "The watch is restarting and will reconnect by itself."
            : "Accept the request on the watch screen.",
        short: input.phase === "restarting" ? "Restarting" : "Confirm on the watch",
      };
    case "retrying": {
      const seconds = retrySeconds(input.nextRetryAt!, input.now);
      return {
        ...base,
        title: "Out of reach",
        reason: `Could not reach your ${noun}. Trying again in ${seconds} s.`,
        hint: RANGE_HINT[kind],
        short: "Reconnecting",
        action: "reconnect",
        actionLabel: "Try now",
      };
    }
    case "offline":
      return {
        ...base,
        title: "Not connected",
        reason: `Your ${noun} ${kind === "buds" ? "are" : "is"} not connected.`,
        hint: RANGE_HINT[kind],
        short: "Not connected",
        action: "reconnect",
        actionLabel: "Reconnect",
      };
  }
}
