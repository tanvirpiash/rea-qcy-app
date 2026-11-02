import { Redirect } from "expo-router";
import { type ComponentType, useSyncExternalStore } from "react";

import { useProfileStore } from "@/store";

import { cycleAvailable } from "./model/cycle";

/** Wraps a cycle route. The data stays, so it all comes back if the profile changes. */
export function requireCycle(Content: ComponentType): ComponentType {
  return function CycleRoute() {
    const gender = useProfileStore((s) => s.gender);
    // Waits for the saved profile: the default is male, which would send a cold start home.
    const hydrated = useSyncExternalStore(
      (changed) => useProfileStore.persist.onFinishHydration(changed),
      () => useProfileStore.persist.hasHydrated(),
    );
    if (!hydrated) return null;
    if (!cycleAvailable(gender)) return <Redirect href="/" />;
    return <Content />;
  };
}
