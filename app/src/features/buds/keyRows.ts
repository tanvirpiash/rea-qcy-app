/**
 * Touch rows for one bud: the panel's rows, then gestures the panel leaves out but the buds' own key
 * table (`FE 01 2B`) carries. Firmware 2.0.5 returns events 7..10 there, so four touches and touch
 * and hold can be set although panel 32882 lists only single, double and triple.
 */

import type {
  KeyGesture,
  PanelKeyFunction,
  PanelKeyRow,
  PanelKeySide,
} from "@/protocols/buds/panel";

type Side = PanelKeyRow["side"];

interface ExtraGesture {
  gesture: KeyGesture;
  name: string;
  event: Record<Side, number>;
}

/** Section 5.9 events, in the order they follow the panel's rows. */
const EXTRA_GESTURES: readonly ExtraGesture[] = [
  { gesture: "quad", name: "Quadruple touch", event: { left: 7, right: 8 } },
  { gesture: "long", name: "Touch and hold", event: { left: 9, right: 10 } },
];

/** Every function the panel offers on this bud, once each, in the panel's order. */
function sideFunctions(rows: readonly PanelKeyRow[]): PanelKeyFunction[] {
  const seen = new Map<number, PanelKeyFunction>();
  for (const fn of rows.flatMap((row) => row.functions)) {
    if (!seen.has(fn.id)) seen.set(fn.id, fn);
  }
  return [...seen.values()];
}

/**
 * A gesture is added only when the buds reported its event and the panel has no row for it, so a
 * newer panel's own row wins and nothing appears that the firmware lacks. It has no panel default:
 * what it shows is always what the buds reported.
 */
export function keyRows(
  side: Side,
  panel: PanelKeySide,
  reported: ReadonlyMap<number, number>,
): PanelKeyRow[] {
  const functions = sideFunctions(panel.rows);
  if (functions.length === 0) return panel.rows;
  const events = new Set(panel.rows.map((row) => row.event));
  const extras = EXTRA_GESTURES.filter(
    (extra) => !events.has(extra.event[side]) && reported.has(extra.event[side]),
  ).map((extra): PanelKeyRow => ({
    side,
    gesture: extra.gesture,
    name: extra.name,
    event: extra.event[side],
    character: "",
    defaultFunctionName: "",
    defaultFunctionId: null,
    callFunctionName: null,
    functions,
  }));
  return [...panel.rows, ...extras];
}
