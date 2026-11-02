/** Everything a buds screen needs to know before it renders a control. */

import { useBudsStore, useDeviceStore } from "@/store";

import { buildPanelView } from "./panelView";

export function useBuds() {
  const slot = useDeviceStore((state) => state.buds);
  // A failed start is over too: screens must leave their skeleton and reach the gate's retry.
  const loaded = useDeviceStore((state) => state.loaded || state.startFailed);
  const bluetooth = useDeviceStore((state) => state.bluetooth);
  const snapshot = useBudsStore((state) => state.snapshot);
  const firmware = snapshot?.firmware?.left || slot.bound?.firmwareVersion || "";
  const panel = useBudsStore((state) => state.panel);
  return {
    loaded,
    bluetooth,
    bound: slot.bound,
    phase: slot.phase,
    connected: slot.phase === "connected",
    /** The lower of the two, kept across launches. Last known while not connected. */
    battery: slot.battery,
    snapshot,
    firmware,
    view: buildPanelView(panel),
    /** Rename, balance, touch controls and resets need both buds, like the vendor app. */
    missingBud: snapshot?.battery != null && !snapshot.bothBudsAvailable,
  };
}
