import {
  BatteryCharging,
  Bell,
  Bluetooth,
  CircleAlert,
  CircleCheck,
  MessageSquare,
  Phone,
  ShieldCheck,
  type LucideIcon,
} from "lucide-react-native";
import { useState } from "react";
import { View } from "react-native";

import { RESTRICTED_SETTING_GUIDANCE } from "../../modules/qcy-native";
import {
  Button,
  Card,
  EmptyState,
  ListRow,
  Screen,
  Skeleton,
  Text,
  toast,
  toastOnFailure,
  Section,
  Notice,
  SectionTitle,
} from "@/components";
import {
  missingEssential,
  nextMissing,
  type PermissionItem,
  permissionItems,
} from "@/features/me/model/permissions";
import {
  openAppInfo,
  openBluetooth,
  openNotificationAccess,
  runPermissionAction,
  usePermissionHealth,
} from "@/features/me/permissionActions";
import { haptic } from "@/lib/haptics";
import { useDeviceStore } from "@/store";
import { ICON_STROKE, iconSize, radius, space, useTheme } from "@/theme";

const OPEN_FAILED = "Could not open that setting";

const ICONS: Partial<Record<PermissionItem["key"], LucideIcon>> = {
  nearbyDevices: Bluetooth,
  postNotifications: Bell,
  batteryExempt: BatteryCharging,
  notificationAccess: Bell,
  calls: Phone,
  sms: MessageSquare,
};

export default function Permissions() {
  const { colors } = useTheme();
  const { health, failed, refresh } = usePermissionHealth();
  const bluetooth = useDeviceStore((s) => s.bluetooth);
  const [skipped, setSkipped] = useState<string[]>([]);
  // Still off after Android's request means the phone showed its own page: offer the list next.
  const [batteryTried, setBatteryTried] = useState(false);
  const [noBatteryList, setNoBatteryList] = useState(false);

  if (failed) {
    return (
      <Screen title="Permissions" back>
        <EmptyState
          icon={CircleAlert}
          title="Could not read permissions"
          actionLabel="Try again"
          onAction={() => void refresh()}
        />
      </Screen>
    );
  }
  if (!health) {
    return (
      <Screen title="Permissions" back>
        <Skeleton height={80} rounded={radius.card} />
        <Skeleton height={320} rounded={radius.card} />
      </Screen>
    );
  }

  const batteryStage = noBatteryList ? "noList" : batteryTried ? "list" : "request";
  const items = permissionItems(health, batteryStage);
  const missing = items.filter((item) => !item.granted);
  const essential = missingEssential(items);
  const next = nextMissing(items, skipped);

  const act = async (item: PermissionItem) => {
    haptic.select();
    if (item.action === "battery") setBatteryTried(true);
    try {
      const opened = await runPermissionAction(item.action);
      if (item.action === "batteryList") setNoBatteryList(!opened);
    } catch {
      toast("Could not open that setting");
    }
    await refresh();
  };

  return (
    <Screen title="Permissions" back>
      <Card style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
        {missing.length === 0 ? (
          <ShieldCheck size={iconSize.xl} color={colors.accent} strokeWidth={ICON_STROKE} />
        ) : (
          <CircleAlert size={iconSize.xl} color={colors.danger} strokeWidth={ICON_STROKE} />
        )}
        <View style={{ flex: 1 }}>
          <Text variant="heading">
            {missing.length === 0
              ? "All set"
              : essential > 0
                ? `${essential} essential ${essential === 1 ? "item" : "items"} missing`
                : `${missing.length} optional ${missing.length === 1 ? "item" : "items"} off`}
          </Text>
          <Text variant="label" tone="muted">
            Connection service {health.serviceRunning ? "running" : "not running"}
          </Text>
        </View>
      </Card>
      {bluetooth !== "on" && (
        <Notice
          title="Bluetooth is off"
          messages={["Your devices cannot connect until it is on."]}
          actionLabel="Open Bluetooth settings"
          onAction={() => toastOnFailure(openBluetooth(), OPEN_FAILED)}
        />
      )}
      {next && (
        <Card raised style={{ gap: space.md }}>
          <Text variant="label" tone="muted">
            Next
          </Text>
          <Text variant="heading">{next.title}</Text>
          <Text tone="muted">{next.steps ?? next.why}</Text>
          <Button label={next.actionLabel ?? "Allow"} onPress={() => void act(next)} />
          <Button
            label="Skip for now"
            variant="secondary"
            onPress={() => setSkipped([...skipped, next.key])}
          />
        </Card>
      )}
      <Section title="Health check">
        {items.map((item) => (
          <ListRow
            key={item.key}
            title={item.title}
            subtitle={item.why}
            icon={ICONS[item.key]}
            onPress={item.granted ? undefined : () => void act(item)}
            right={
              item.granted ? (
                <View accessibilityLabel="Allowed">
                  <CircleCheck size={iconSize.md} color={colors.accent} strokeWidth={ICON_STROKE} />
                </View>
              ) : (
                <Text variant="label" tone="danger">
                  Off
                </Text>
              )
            }
          />
        ))}
      </Section>
      {missing.length > 0 && (
        <Button
          label="Open app info"
          variant="secondary"
          onPress={() => toastOnFailure(openAppInfo(), OPEN_FAILED)}
        />
      )}
      {missing.length > 0 && (
        <Text variant="label" tone="muted">
          If a prompt no longer appears, Android has remembered a refusal. Turn it on in app info.
        </Text>
      )}
      {(!health.notificationAccess || !health.sms) && (
        <>
          <SectionTitle>Greyed out or blocked?</SectionTitle>
          <Card style={{ gap: space.md }}>
            <Text tone="muted">{RESTRICTED_SETTING_GUIDANCE}</Text>
            <Button
              label="Open notification access"
              variant="secondary"
              onPress={() => toastOnFailure(openNotificationAccess(), OPEN_FAILED)}
            />
          </Card>
        </>
      )}
    </Screen>
  );
}
