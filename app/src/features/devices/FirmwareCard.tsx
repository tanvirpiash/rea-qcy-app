import { CircleArrowUp, CircleCheck, CircleHelp } from "lucide-react-native";
import { View } from "react-native";

import { Card, Text } from "@/components";
import type { FirmwareVerdict } from "@/cloud/firmware";
import { ICON_STROKE, iconSize, space, useTheme } from "@/theme";

export type FirmwareCheck = "checking" | FirmwareVerdict;

const ICONS = {
  checking: CircleHelp,
  updateAvailable: CircleArrowUp,
  upToDate: CircleCheck,
  unknown: CircleHelp,
} as const;

/** Status only. The app never flashes firmware, so there is deliberately no action here. */
export function FirmwareCard({
  label,
  check,
  title,
  detail,
  remarks,
}: {
  label: string;
  check: FirmwareCheck;
  title: string;
  detail: string;
  remarks: string;
}) {
  const { colors } = useTheme();
  const Icon = ICONS[check];
  return (
    <Card style={{ gap: space.sm }}>
      <Text variant="label" tone="muted">
        {label}
      </Text>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
        <Icon
          size={iconSize.lg}
          color={check === "updateAvailable" ? colors.accent : colors.textMuted}
          strokeWidth={ICON_STROKE}
        />
        <View style={{ flex: 1 }}>
          <Text>{title}</Text>
          {detail !== "" && (
            <Text variant="label" tone="muted">
              {detail}
            </Text>
          )}
        </View>
      </View>
      {check === "updateAvailable" && remarks !== "" && (
        <Text variant="label" tone="muted">
          {remarks}
        </Text>
      )}
    </Card>
  );
}
