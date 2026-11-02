import { Tabs } from "expo-router/js-tabs";
import { Easing } from "react-native";
import { useReducedMotion } from "react-native-reanimated";

import { ErrorScreen, TabBar } from "@/components";
import { motion, useTheme } from "@/theme";

/** A crash in the layout itself. */
export const ErrorBoundary = ErrorScreen;
/** A crash in a screen: every screen here and below, with the navigator still mounted. */
export const unstable_settings = { screenErrorBoundary: ErrorScreen };

/** A slight slide toward the tab's side, so the pages read as left to right like the bar. */
const TAB_TRANSITION = {
  animation: "shift",
  transitionSpec: {
    animation: "timing",
    config: { duration: motion.fast, easing: Easing.out(Easing.cubic) },
  },
} as const;

export default function TabsLayout() {
  const { colors } = useTheme();
  const reduced = useReducedMotion();
  return (
    <Tabs
      tabBar={(props) => <TabBar {...props} />}
      screenOptions={{
        headerShown: false,
        // Scenes are see-through mid-fade: without this the navigator's own background shows.
        sceneStyle: { backgroundColor: colors.bg },
        ...(reduced ? null : TAB_TRANSITION),
      }}
    >
      <Tabs.Screen name="index" />
      <Tabs.Screen name="devices" />
      <Tabs.Screen name="me" />
    </Tabs>
  );
}
