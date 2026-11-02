import { Stack } from "expo-router";

import { ErrorScreen } from "@/components";
import { useTheme } from "@/theme";

export const ErrorBoundary = ErrorScreen;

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
