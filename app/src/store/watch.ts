/** Live state of the watch. Written by DeviceManager; history lives in the database. */

import { create } from "zustand";

import type { BatteryInfo, Bt3State, DeviceInfo, MotionSummary } from "../protocols/watch";

export interface WatchState {
  batteryInfo: BatteryInfo | null;
  deviceInfo: DeviceInfo | null;
  /** Empty until read. Compare with the cloud firmware check. */
  firmwareVersion: string;
  /** The day's totals, from the watch. */
  summary: MotionSummary | null;
  /**
   * The day `summary` was read on, kept as text: working it out later from a timestamp would give
   * a different day once the time zone has moved.
   */
  summaryDay: string | null;
  /** Latest pushed heart rate. */
  liveHeartRate: { rate: number; time: number } | null;
  /** Latest camera request: 1 open, 2 take photo, 3 close. `seq` changes on each. */
  camera: { instruction: number; seq: number } | null;
  /** True while the watch is ringing the phone. */
  findPhoneRinging: boolean;
  /** Latest Bluetooth call state read from the watch. */
  bt3: Bt3State | null;
  /** Find watch: 0 off, 1 ringing, 2 stopped on the watch. */
  findWatch: number;
  /** Changes when the watch reports a face change. */
  faceReportSeq: number;
  /** Settings the watch has not accepted yet. They retry on the next change or session. */
  configFailed: string[];
}

export const initialWatchState = (): WatchState => ({
  batteryInfo: null,
  deviceInfo: null,
  firmwareVersion: "",
  summary: null,
  summaryDay: null,
  liveHeartRate: null,
  camera: null,
  findPhoneRinging: false,
  bt3: null,
  findWatch: 0,
  faceReportSeq: 0,
  configFailed: [],
});

export const useWatchStore = create<WatchState>(initialWatchState);
