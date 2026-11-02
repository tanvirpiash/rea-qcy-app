import { PersistQueryClientProvider } from "@tanstack/react-query-persist-client";
import { NavigationBar } from "expo-navigation-bar";
import { Stack } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect, useRef } from "react";
import * as SystemUI from "expo-system-ui";
import { Appearance, AppState } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";

import { appearance as nativeAppearance } from "../../modules/qcy-native";
import {
  PERSIST_BUSTER,
  PERSIST_MAX_AGE_MS,
  queryClient,
  queryPersister,
  wireQueryRuntime,
} from "@/cloud";
import { ErrorScreen, HeroLayer, OverlayHost } from "@/components";
import { getDeviceManager } from "@/devices";
import { startApp } from "@/features/devices/linkActions";
import { LockGate } from "@/features/lock/LockGate";
import { WatchCameraOpener } from "@/features/watch/screens/WatchCamera";
import { useDeviceStore, useSettingsStore } from "@/store";
import { useTheme } from "@/theme";

export const ErrorBoundary = ErrorScreen;

/** A deep link opens over Today, so Back from it stays in the app. Used for deep links only. */
/** `screenErrorBoundary` covers every route under the root, with the navigator still mounted. */
export const unstable_settings = { anchor: "(tabs)", screenErrorBoundary: ErrorScreen };

void SplashScreen.preventAutoHideAsync();
wireQueryRuntime();

/** Only queries marked `persist` are kept, and only successes. */
const persistOptions = {
  persister: queryPersister,
  maxAge: PERSIST_MAX_AGE_MS,
  buster: PERSIST_BUSTER,
  dehydrateOptions: {
    shouldDehydrateQuery: (query: { meta?: Record<string, unknown>; state: { status: string } }) =>
      query.meta?.persist === true && query.state.status === "success",
  },
};

function useDeviceRuntime() {
  useEffect(() => {
    // Straight to home with no prompts: they come up where a device is first needed.
    startApp();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") return;
      // A failed start gets another go, or nothing would connect until the next launch.
      if (useDeviceStore.getState().startFailed) startApp();
      else
        getDeviceManager()
          .then((manager) => manager.onForeground())
          .catch(() => useDeviceStore.setState({ startFailed: true }));
    });
    return () => subscription.remove();
  }, []);
}

/**
 * Android already starts the app in the saved mode, set through `nativeAppearance`, so the splash
 * and first render match. This applies changes, and restores the mode if Android lost it.
 */
function useAppearance() {
  const choice = useSettingsStore((s) => s.appearance);
  const { colors } = useTheme();
  // The first value is the default, before the saved one arrives: Android already has the real one.
  const applied = useRef(false);
  useEffect(() => {
    if (!applied.current) {
      applied.current = true;
      return;
    }
    Appearance.setColorScheme(choice === "system" ? "unspecified" : choice);
    nativeAppearance.setNightMode(choice).catch(() => undefined);
  }, [choice]);
  useEffect(() => {
    SystemUI.setBackgroundColorAsync(colors.bg).catch(() => undefined);
  }, [colors.bg]);
}

export default function RootLayout() {
  const { scheme, colors } = useTheme();
  useAppearance();
  useDeviceRuntime();
  useEffect(() => {
    SplashScreen.hide();
  }, []);
  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: colors.bg }}>
      <PersistQueryClientProvider client={queryClient} persistOptions={persistOptions}>
        <StatusBar style={scheme === "dark" ? "light" : "dark"} />
        <NavigationBar style={scheme === "dark" ? "light" : "dark"} />
        <LockGate>
          <Stack
            screenOptions={{
              headerShown: false,
              animation: "slide_from_right",
              animationDuration: 220,
              contentStyle: { backgroundColor: colors.bg },
            }}
          >
            <Stack.Screen name="(tabs)" />
            {/* A slide would drag the destination under a flying shared element. */}
            <Stack.Screen name="metric/[metric]" options={{ animation: "fade" }} />
            <Stack.Screen name="watch" options={{ animation: "fade" }} />
            <Stack.Screen name="buds/index" options={{ animation: "fade" }} />
          </Stack>
          <HeroLayer layer="root" />
          <WatchCameraOpener />
          <OverlayHost />
        </LockGate>
      </PersistQueryClientProvider>
    </GestureHandlerRootView>
  );
}
