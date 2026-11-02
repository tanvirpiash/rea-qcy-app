/** Plain words for the firmware card. The verdict itself comes from the cloud query. */

import type { FirmwareVerdict } from "@/cloud/firmware";

export type FirmwareCheck = "checking" | FirmwareVerdict;

export interface FirmwareCopy {
  title: string;
  detail: string;
}

export interface FirmwareQueryState {
  isPending: boolean;
  fetchStatus: "fetching" | "paused" | "idle";
  verdict: FirmwareVerdict | undefined;
}

/** `isPending` alone stays true for ever on a query that is switched off: nothing will answer it. */
export function firmwareCheck(current: string, query: FirmwareQueryState): FirmwareCheck {
  if (!current) return "unknown";
  if (query.isPending && query.fetchStatus !== "idle") return "checking";
  return query.verdict ?? "unknown";
}

export function firmwareCopy(check: FirmwareCheck, latest: string): FirmwareCopy {
  switch (check) {
    case "checking":
      return { title: "Checking for updates", detail: "" };
    case "updateAvailable":
      return {
        title: latest ? `Version ${latest} is available` : "A newer version is available",
        detail: "Update using the QCY app",
      };
    case "upToDate":
      return { title: "Up to date", detail: "" };
    default:
      return {
        title: "Update status unknown",
        detail: "Could not confirm whether a newer version exists.",
      };
  }
}
