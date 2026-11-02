import * as ExpoLinking from "expo-linking";
import { type Href, useRouter } from "expo-router";
import { Lock } from "lucide-react-native";
import { type ReactNode, useEffect, useEffectEvent, useState } from "react";
import { BackHandler, Keyboard, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { findPhone } from "../../../modules/qcy-native";
import { Button, Text } from "../../components";
import { useWatchStore } from "../../store";
import { useLockStore } from "../../store/lock";
import { GUTTER, ICON_STROKE, iconSize, space, useTheme } from "../../theme";
import { lockController } from "./instance";
import { routeOfLink } from "./lockTiming";

/** A link that arrived before the routes were mounted, with no navigator to take it. */
let waitingRoute: string | null = null;

/** Mounted with the routes, after the navigator. */
function WaitingLink() {
  const router = useRouter();
  const open = useEffectEvent((route: string) => {
    try {
      router.navigate(route as Href);
    } catch (error) {
      console.warn("Could not open the waiting link", error);
    }
  });
  // Runs once, when the routes first appear.
  useEffect(() => {
    const route = waitingRoute;
    waitingRoute = null;
    if (!route) return;
    // The navigator mounted in this same commit, so give it a turn to register.
    const timer = setTimeout(() => open(route));
    return () => clearTimeout(timer);
  }, []);
  return null;
}

function LockPanel() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const message = useLockStore((s) => s.message);
  const ringing = useWatchStore((s) => s.findPhoneRinging);
  useEffect(() => {
    lockController.screenMounted();
    return () => lockController.screenUnmounted();
  }, []);
  return (
    <View
      style={{
        flex: 1,
        justifyContent: "center",
        gap: space.xxl,
        paddingHorizontal: GUTTER,
        paddingTop: insets.top,
        paddingBottom: insets.bottom,
      }}
    >
      <View style={{ alignItems: "center", gap: space.md }}>
        <Lock size={iconSize.xxl} color={colors.textMuted} strokeWidth={ICON_STROKE} />
        <Text variant="title" accessibilityRole="header">
          QCY is locked
        </Text>
        <Text
          tone={message ? "danger" : "muted"}
          accessibilityLiveRegion="polite"
          style={{ textAlign: "center" }}
        >
          {message ?? "Your devices stay connected while it is locked."}
        </Text>
      </View>
      <View style={{ gap: space.md }}>
        <Button label="Unlock" onPress={() => void lockController.unlock()} />
        {ringing && (
          <Button
            label="Stop ringing"
            variant="secondary"
            onPress={() => void findPhone.stop().catch(() => undefined)}
          />
        )}
      </View>
    </View>
  );
}

/**
 * Sits above every route. Until the first unlock of a launch the routes are not mounted at all, so
 * nothing can render or flash. The link that launched the app waits in the navigation state, and
 * one that arrives meanwhile waits here. A later lock covers the routes instead: a screen in the
 * middle of something keeps its state, and a link lands underneath it.
 */
export function LockGate({ children }: { children: ReactNode }) {
  useState(lockController.rootMounted);
  const { colors } = useTheme();
  const phase = useLockStore((s) => s.phase);
  const contentReady = useLockStore((s) => s.contentReady);
  const hidden = phase !== "unlocked";

  useEffect(() => {
    if (!hidden) return;
    Keyboard.dismiss();
    // Back would pop the route under the lock.
    const back = BackHandler.addEventListener("hardwareBackPress", () => true);
    return () => back.remove();
  }, [hidden]);

  useEffect(() => {
    if (contentReady) return;
    const links = ExpoLinking.addEventListener("url", ({ url }) => {
      waitingRoute = routeOfLink(url) ?? waitingRoute;
    });
    return () => links.remove();
  }, [contentReady]);

  return (
    <>
      {contentReady && (
        <View
          collapsable={false}
          importantForAccessibility={hidden ? "no-hide-descendants" : "auto"}
          style={{ flex: 1 }}
        >
          {children}
          <WaitingLink />
        </View>
      )}
      {hidden && (
        <View
          accessibilityViewIsModal
          style={{ position: "absolute", inset: 0, backgroundColor: colors.bg }}
        >
          {phase === "locked" && <LockPanel />}
        </View>
      )}
    </>
  );
}
