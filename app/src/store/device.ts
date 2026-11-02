/** Connection state of both devices. Written only by DeviceManager. */

import { create } from "zustand";

import type { BoundDevice, DeviceKind } from "../db/repositories/devices";
import type { AdapterState } from "../../modules/qcy-native/types";

export type DevicePhase =
  | "unbound"
  | "disconnected"
  | "connecting"
  /** Watch only: the watch screen is asking the user to confirm. */
  | "awaitingConfirm"
  /** Watch only: it restarts to take a new user id. */
  | "restarting"
  | "connected";

export interface DeviceSlot {
  bound: BoundDevice | null;
  phase: DevicePhase;
  /** Percent, null until known. For buds the lower of the two. */
  battery: number | null;
  /** Epoch ms of the next automatic attempt. */
  nextRetryAt: number | null;
}

export interface FoundDevice {
  kind: DeviceKind;
  id: string;
  name: string;
  rssi: number;
  battery: number | null;
  classicMac: string | null;
  otherMac: string | null;
  colorIndex: number | null;
  seenAt: number;
}

export interface DeviceState {
  /** The bound devices were loaded from the database. */
  loaded: boolean;
  /** Loading them failed. Without this `loaded` alone would read as loading for ever. */
  startFailed: boolean;
  bluetooth: AdapterState;
  watch: DeviceSlot;
  buds: DeviceSlot;
  scanning: boolean;
  found: FoundDevice[];
  syncing: boolean;
  /** Epoch ms, the "Last sync time" of the status card. */
  lastSyncAt: number | null;
  /** Changes when the phone's clock or time zone does, so anything holding a day can recheck. */
  clockChanges: number;
}

const emptySlot = (): DeviceSlot => ({
  bound: null,
  phase: "unbound",
  battery: null,
  nextRetryAt: null,
});

export const initialDeviceState = (): DeviceState => ({
  loaded: false,
  startFailed: false,
  bluetooth: "on",
  watch: emptySlot(),
  buds: emptySlot(),
  scanning: false,
  found: [],
  syncing: false,
  lastSyncAt: null,
  clockChanges: 0,
});

export const useDeviceStore = create<DeviceState>(initialDeviceState);

export function patchSlot(kind: DeviceKind, patch: Partial<DeviceSlot>): void {
  useDeviceStore.setState((state) => ({ [kind]: { ...state[kind], ...patch } }));
}

/** Which page the Device tab shows, `checkMainFragmentShow`. */
export function useDeviceHome(): "none" | "watch" | "buds" | "both" {
  return useDeviceStore((s) => {
    const watch = s.watch.bound !== null;
    const buds = s.buds.bound !== null;
    if (watch && buds) return "both";
    if (watch) return "watch";
    return buds ? "buds" : "none";
  });
}
