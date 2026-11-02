import { Image } from "expo-image";
import { useRouter } from "expo-router";
import { Bug, Download, Info, Settings, ShieldCheck, UserRound } from "lucide-react-native";
import { View } from "react-native";

import { Card, ListRow, Screen, Text, Section } from "@/components";
import { heightText, weightText } from "@/features/health/model/format";
import { missingEssential, permissionItems } from "@/features/me/model/permissions";
import { usePermissionHealth } from "@/features/me/permissionActions";
import { useProfileStore, useSettingsStore } from "@/store";
import { ICON_STROKE, iconSize, radius, space, useTheme } from "@/theme";

const AVATAR = 64;

export default function Me() {
  const router = useRouter();
  const { colors } = useTheme();
  const avatarUri = useProfileStore((s) => s.avatarUri);
  const nickname = useProfileStore((s) => s.nickname);
  const completed = useProfileStore((s) => s.completed);
  const heightCm = useProfileStore((s) => s.heightCm);
  const weightKg = useProfileStore((s) => s.weightKg);
  const units = useSettingsStore((s) => s.units);
  const { health } = usePermissionHealth();
  const missing = health ? missingEssential(permissionItems(health)) : 0;
  return (
    <Screen title="Me" inTabs>
      <Card
        onPress={() => router.push("/me/profile")}
        style={{ flexDirection: "row", alignItems: "center", gap: space.lg }}
      >
        <View
          style={{
            width: AVATAR,
            height: AVATAR,
            borderRadius: radius.pill,
            overflow: "hidden",
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: colors.surfaceRaised,
          }}
        >
          {avatarUri ? (
            <Image
              source={{ uri: avatarUri }}
              style={{ width: AVATAR, height: AVATAR }}
              accessibilityLabel="Your photo"
            />
          ) : (
            <UserRound size={iconSize.xl} color={colors.textMuted} strokeWidth={ICON_STROKE} />
          )}
        </View>
        <View style={{ flex: 1 }}>
          <Text variant="heading" numberOfLines={1}>
            {nickname || "Add your name"}
          </Text>
          <Text variant="label" tone="muted" numeric>
            {completed
              ? `${heightText(heightCm, units)} · ${weightText(weightKg, units)}`
              : "Finish your profile"}
          </Text>
        </View>
      </Card>
      <Section>
        <ListRow
          title="Permissions"
          subtitle={missing > 0 ? `${missing} need attention` : "Health check"}
          icon={ShieldCheck}
          iconColor={missing > 0 ? colors.danger : undefined}
          onPress={() => router.push("/permissions")}
        />
      </Section>
      <Section>
        <ListRow title="App settings" icon={Settings} onPress={() => router.push("/me/settings")} />
        <ListRow
          title="Export your data"
          subtitle="JSON or CSV"
          icon={Download}
          onPress={() => router.push("/me/export")}
        />
        <ListRow
          title="Debug"
          subtitle="Wire log and test switches"
          icon={Bug}
          onPress={() => router.push("/me/debug")}
        />
        <ListRow title="About" icon={Info} onPress={() => router.push("/me/about")} />
      </Section>
    </Screen>
  );
}
