/** The one BleManager. ble-plx keeps its state in the JS runtime, so it must be a singleton. */

import { BleManager } from "react-native-ble-plx";

import { PlxCentral } from "./plxCentral";
import type { BleCentral } from "./types";

let central: BleCentral | null = null;

export function getBleCentral(): BleCentral {
  central ??= new PlxCentral(new BleManager());
  return central;
}

export type * from "./types";
export { attachWireLogStore, wireLog } from "./wireLogInstance";
