/** Live state of the buds: the protocol client's snapshot, replaced on every change. */

import { create } from "zustand";

import type { BudsSnapshot } from "../protocols/buds";
import { loadBundledPanel, type PanelModel } from "../protocols/buds/panel";

export interface BudsState {
  snapshot: BudsSnapshot | null;
  /** The one panel: BudsClient and the screens both use this. The capture until the server answers. */
  panel: PanelModel;
}

export const useBudsStore = create<BudsState>(() => ({
  snapshot: null,
  panel: loadBundledPanel(),
}));
