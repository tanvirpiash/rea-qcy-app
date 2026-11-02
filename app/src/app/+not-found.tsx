import { useRouter } from "expo-router";
import { Compass } from "lucide-react-native";
import { View } from "react-native";

import { EmptyState } from "@/components";
import { GUTTER, useTheme } from "@/theme";

export default function NotFound() {
  const router = useRouter();
  const { colors } = useTheme();
  return (
    <View
      style={{ flex: 1, justifyContent: "center", padding: GUTTER, backgroundColor: colors.bg }}
    >
      <EmptyState
        icon={Compass}
        title="Page not found"
        actionLabel="Go to Today"
        onAction={() => router.replace("/")}
      />
    </View>
  );
}
