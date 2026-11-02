/**
 * What the firmware lookup can honestly say. Findings are in docs/work/screens-watch.md: the watch
 * reports `002464`, the vendor screen adds the V, and the server answers 500 to a V-prefixed value.
 * It answers `data: null` to every valid version tried, old or new, so null means "no release
 * listed", never "up to date".
 */

import { compareFirmwareVersions, type FirmwareRelease } from "../protocols/watch/firmware";

export type FirmwareVerdict = "updateAvailable" | "upToDate" | "unknown";

/** Value for `currentVersion`, with no V. */
export const watchFirmwareParam = (version: string): string => version.trim().replace(/^v/i, "");

/** As the watch's own About screen prints it. */
export const watchFirmwareLabel = (version: string): string => {
  const bare = watchFirmwareParam(version);
  return bare ? `V${bare}` : "";
};

const digitRuns = (version: string): number => version.match(/\d+/g)?.length ?? 0;

export function watchFirmwareVerdict(
  current: string,
  release: FirmwareRelease | null,
): FirmwareVerdict {
  // The vendor treats an empty url or version as no update.
  if (!current || !release?.firmwareUrl || !release.currentVersion) return "unknown";
  const ours = watchFirmwareParam(current);
  const theirs = watchFirmwareParam(release.currentVersion);
  // 002464 against 2.5.0 has no defined order.
  if (digitRuns(ours) === 0 || digitRuns(ours) !== digitRuns(theirs)) return "unknown";
  return compareFirmwareVersions(ours, theirs) < 0 ? "updateAvailable" : "upToDate";
}
