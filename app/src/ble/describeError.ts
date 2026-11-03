/**
 * Wire log text for a BLE failure. `String(error)` keeps only the message ("Operation was
 * cancelled"), which says nothing about why. ble-plx errors also carry its own code, the Android
 * GATT status (on a drop, the status the link went down with) and the stack's reason.
 */

/** Android GATT and HCI statuses seen on connects and drops, named for the wire log. */
const GATT_STATUS: Record<number, string> = {
  0: "success",
  1: "unknown connection",
  5: "insufficient authentication",
  8: "supervision timeout, out of range or stopped answering",
  19: "closed by the device",
  22: "closed by the phone",
  34: "link layer response timeout",
  40: "instant passed",
  59: "unacceptable connection parameters",
  61: "MIC failure",
  62: "connection could not be established",
  133: "GATT error, the stack's catch-all",
  147: "GATT connection timeout",
  257: "GATT failure",
};

export function gattStatusName(status: number): string {
  return `${status} ${GATT_STATUS[status] ?? "unnamed"}`;
}

interface BleErrorShape {
  errorCode?: number | null;
  androidErrorCode?: number | null;
  attErrorCode?: number | null;
  reason?: string | null;
}

export function describeBleError(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const ble = error as Error & BleErrorShape;
  const parts = [`${error.name}: ${error.message}`];
  if (typeof ble.errorCode === "number") parts.push(`code ${ble.errorCode}`);
  if (typeof ble.androidErrorCode === "number") {
    parts.push(`gatt ${gattStatusName(ble.androidErrorCode)}`);
  }
  if (typeof ble.attErrorCode === "number") parts.push(`att ${ble.attErrorCode}`);
  if (ble.reason && ble.reason !== error.message) parts.push(`reason ${ble.reason}`);
  return parts.join(", ");
}
