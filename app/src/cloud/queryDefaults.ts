/** QueryClient defaults. Pure, so what they promise offline can be tested. */

import { type DefaultOptions, onlineManager } from "@tanstack/react-query";

import { CloudError } from "./client";

const MAX_RETRIES = 2;

/**
 * `always`: TanStack's default pauses a request while offline, with no deadline. A paused
 * `fetchQuery` or mutation never settles until the network returns, and a paused first load stays
 * `isPending`. Here offline is normal, so a request simply fails and the screen shows its empty
 * state. `refetchOnReconnect` must then be set: that mode turns it off.
 */
export const QUERY_DEFAULTS: DefaultOptions = {
  queries: {
    networkMode: "always",
    refetchOnReconnect: true,
    retry: (failures, error) =>
      failures < MAX_RETRIES &&
      onlineManager.isOnline() &&
      !(error instanceof CloudError && error.code === 404),
    staleTime: 60_000,
    // Must outlast the persister's maxAge, or restored entries are dropped straight away.
    gcTime: 7 * 24 * 3_600_000,
    throwOnError: false,
  },
  mutations: { networkMode: "always" },
};
