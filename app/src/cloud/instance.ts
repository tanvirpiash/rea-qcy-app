/** The app's CloudClient and QueryClient, with the React Native wiring for TanStack Query. */

import AsyncStorage from "@react-native-async-storage/async-storage";
import { createAsyncStoragePersister } from "@tanstack/query-async-storage-persister";
import { focusManager, onlineManager, QueryClient } from "@tanstack/react-query";
import { addNetworkStateListener, getNetworkStateAsync } from "expo-network";
import Constants from "expo-constants";
import { AppState, Platform } from "react-native";

import { CloudClient } from "./client";
import { QUERY_DEFAULTS } from "./queryDefaults";

export const cloud = new CloudClient({ storage: AsyncStorage });

/** Offline is normal here: nothing depends on these, and no error is ever shown. */
export const queryClient = new QueryClient({ defaultOptions: QUERY_DEFAULTS });

export const queryPersister = createAsyncStoragePersister({
  storage: AsyncStorage,
  key: "qcy.query-cache",
  throttleTime: 2_000,
});

export const PERSIST_MAX_AGE_MS = 7 * 24 * 3_600_000;

/** Bump when a persisted response changes shape. A new app version also starts clean. */
const CACHE_SCHEMA = 1;

export const PERSIST_BUSTER = `${Constants.expoConfig?.version ?? "0"}-${CACHE_SCHEMA}`;

let wired = false;

/** Idempotent. Runs at module load of the root layout, and from the background path. */
export function wireQueryRuntime(): void {
  if (wired) return;
  wired = true;
  onlineManager.setEventListener((setOnline) => {
    getNetworkStateAsync()
      .then((state) => setOnline(state.isConnected !== false))
      .catch(() => {});
    const subscription = addNetworkStateListener((state) => setOnline(state.isConnected !== false));
    return () => subscription.remove();
  });
  focusManager.setEventListener((setFocused) => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (Platform.OS === "android") setFocused(state === "active");
    });
    return () => subscription.remove();
  });
}
