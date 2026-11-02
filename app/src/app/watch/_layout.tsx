import { Stack } from "expo-router";

import { ErrorScreen } from "@/components";
import { useTheme } from "@/theme";

/** A crash in the layout itself. */
export const ErrorBoundary = ErrorScreen;
/** A crash in a screen: every screen here and below, with the navigator still mounted. */
export const unstable_settings = { screenErrorBoundary: ErrorScreen };

export default function WatchLayout() {
  const { colors } = useTheme();
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        animation: "slide_from_right",
        animationDuration: 220,
        contentStyle: { backgroundColor: colors.bg },
      }}
    >
      <Stack.Screen name="camera" options={{ animation: "fade" }} />
    </Stack>
  );
}
