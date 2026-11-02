import Constants from "expo-constants";
import { Globe, Watch } from "lucide-react-native";
import { Linking, View } from "react-native";

import { ErrorScreen, ListRow, Screen, Text, toast, Section } from "@/components";
import { MEDICAL_NOTE } from "@/features/health/model/metricMeta";
import { useDeviceStore, useWatchStore } from "@/store";
import { ICON_STROKE, iconSize, radius, space, useTheme } from "@/theme";

export const ErrorBoundary = ErrorScreen;

const VENDOR_SITE = "https://www.qcy.com/";

export default function About() {
  const { colors } = useTheme();
  const version = Constants.expoConfig?.version ?? "--";
  const firmware = useWatchStore((s) => s.firmwareVersion);
  const watch = useDeviceStore((s) => s.watch.bound?.productName);
  const buds = useDeviceStore((s) => s.buds.bound?.productName);
  return (
    <Screen title="About" back>
      <View style={{ alignItems: "center", gap: space.sm }}>
        <View
          accessibilityLabel="App icon"
          style={{
            width: 80,
            height: 80,
            alignItems: "center",
            justifyContent: "center",
            borderRadius: radius.inner,
            backgroundColor: colors.surfaceRaised,
          }}
        >
          <Watch size={iconSize.xxl} color={colors.accent} strokeWidth={ICON_STROKE} />
        </View>
        <Text variant="heading">QCY</Text>
        <Text variant="label" tone="muted" numeric>
          Version {version}
        </Text>
      </View>
      <Section>
        {watch && <ListRow title={watch} value={firmware ? `V${firmware}` : undefined} />}
        {buds && <ListRow title={buds} />}
        <ListRow
          title="QCY website"
          icon={Globe}
          onPress={() => void Linking.openURL(VENDOR_SITE).catch(() => toast("No browser found"))}
        />
      </Section>
      <Text variant="label" tone="muted">
        Your health data stays on this phone. The app only goes online for weather, watch faces,
        firmware version checks and the buds control layout.
      </Text>
      <Text variant="caption" tone="muted">
        {MEDICAL_NOTE}
      </Text>
    </Screen>
  );
}
