import type { ErrorBoundaryProps } from "expo-router";
import { TriangleAlert } from "lucide-react-native";
import { View } from "react-native";

import { ResetAppData } from "../features/devices/ResetAppData";
import { GUTTER, space, useTheme } from "../theme";
import { EmptyState } from "./status";

/** Shared `ErrorBoundary` export for routes. BLE keeps running behind it. */
export function ErrorScreen({ error, retry }: ErrorBoundaryProps) {
  const { colors } = useTheme();
  return (
    <View
      style={{
        flex: 1,
        justifyContent: "center",
        gap: space.md,
        padding: GUTTER,
        backgroundColor: colors.bg,
      }}
    >
      <EmptyState
        icon={TriangleAlert}
        title="Something went wrong"
        message={error.message}
        actionLabel="Try again"
        onAction={() => void retry()}
      />
      {error.name === "LocalReadError" && <ResetAppData onDone={() => void retry()} />}
    </View>
  );
}
