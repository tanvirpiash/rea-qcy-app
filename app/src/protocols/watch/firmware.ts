/** Firmware version check. Updates happen in the vendor app: this app never installs firmware. */

export interface FirmwareRelease {
  firmwareUrl: string;
  currentVersion: string;
  remarks: string;
}

/** `data` of getFirmwareVersion, spec 5c.6. Null when the server has no release. */
export function parseFirmwareRelease(data: unknown): FirmwareRelease | null {
  if (typeof data !== "object" || data === null) return null;
  const { firmwareUrl, currentVersion, remarks } = data as Record<string, unknown>;
  if (typeof firmwareUrl !== "string" || typeof currentVersion !== "string") return null;
  return { firmwareUrl, currentVersion, remarks: typeof remarks === "string" ? remarks : "" };
}

/** Negative when a is older. Compares the digit runs, as in `V002464` or `1.0.2`. */
export function compareFirmwareVersions(a: string, b: string): number {
  const runs = (v: string) => (v.match(/\d+/g) ?? []).map(Number);
  const left = runs(a);
  const right = runs(b);
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export interface FirmwareCheck {
  current: string;
  latest: string;
  updateAvailable: boolean;
  remarks: string;
}

export function checkFirmware(current: string, release: FirmwareRelease | null): FirmwareCheck {
  return {
    current,
    latest: release?.currentVersion ?? current,
    updateAvailable: !!release && compareFirmwareVersions(current, release.currentVersion) < 0,
    remarks: release?.remarks ?? "",
  };
}
