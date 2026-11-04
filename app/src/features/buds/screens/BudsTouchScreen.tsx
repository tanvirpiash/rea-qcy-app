import { Image } from "expo-image";
import { useEffect, useState } from "react";
import { View } from "react-native";

import { budsImages } from "@/cloud/products";
import { Card, EmptyState, Screen, SegmentedControl, Text, OptionSheet } from "@/components";
import { ScalePressable } from "@/components/Pressable";
import { DeviceNotice, LastKnownTag } from "@/features/devices/DeviceLink";
import type { PanelKeyRow } from "@/protocols/buds/panel";
import { t } from "@/strings";
import { radius, space, useTheme } from "@/theme";
import { Hand } from "lucide-react-native";

import { InfoButton, Interactive } from "../components/common";
import { CONTROL, setKeyFunction, useBudsValue } from "../controls";
import { keyRows } from "../keyRows";
import { cleanKeyFunctionName } from "../text";
import { keyFunctionName } from "../tileStatus";
import { useBuds } from "../useBuds";

type Mode = "audio" | "call";

const MODES = [
  { value: "audio", label: "Audio" },
  { value: "call", label: "Calls" },
] as const;

function ActionCell({
  row,
  mode,
  onPick,
}: {
  row: PanelKeyRow;
  mode: Mode;
  onPick(row: PanelKeyRow): void;
}) {
  const { colors } = useTheme();
  const reported = useBudsValue(
    CONTROL.key(row.event),
    (s) => s?.keyFunctions.get(row.event) ?? null,
  );
  const call = mode === "call";
  const text = call ? (row.callFunctionName ?? "No action") : keyFunctionName(row, reported);
  return (
    <ScalePressable
      disabled={call}
      accessibilityLabel={`${row.side} ${row.name}: ${text}`}
      onPress={() => onPick(row)}
      style={{
        minHeight: 64,
        padding: space.md,
        gap: space.xs,
        borderRadius: radius.inner,
        backgroundColor: colors.surfaceRaised,
      }}
    >
      <Text variant="caption" tone="muted">
        {row.name}
      </Text>
      <Text variant="label">{text}</Text>
    </ScalePressable>
  );
}

function BudColumn({
  title,
  image,
  rows,
  mode,
  onPick,
}: {
  title: string;
  image: number;
  rows: readonly PanelKeyRow[];
  mode: Mode;
  onPick(row: PanelKeyRow): void;
}) {
  return (
    <View style={{ flex: 1, gap: space.sm }}>
      <View style={{ alignItems: "center", gap: space.xs }}>
        <Image
          source={image}
          accessibilityLabel={title}
          style={{ width: 96, height: 96 }}
          contentFit="contain"
        />
        <Text variant="label" tone="muted">
          {title}
        </Text>
      </View>
      {rows.map((row) => (
        <ActionCell key={row.event} row={row} mode={mode} onPick={onPick} />
      ))}
    </View>
  );
}

export function BudsTouchScreen() {
  const { view, connected, bound, snapshot, missingBud } = useBuds();
  const keys = view.keys;
  const [mode, setMode] = useState<Mode>("audio");
  /** Stays set while the sheet closes, so its list does not empty during the exit. */
  const [row, setRow] = useState<PanelKeyRow | null>(null);
  const [picking, setPicking] = useState(false);
  useEffect(() => {
    if (!connected) setPicking(false);
  }, [connected]);
  const pick = (next: PanelKeyRow) => {
    setRow(next);
    setPicking(true);
  };
  if (!keys || !bound) {
    return (
      <Screen title="Touch controls" back>
        <EmptyState icon={Hand} title="These buds have no touch settings" />
      </Screen>
    );
  }
  const images = budsImages(bound?.colorIndex ?? null);
  // Gestures the panel leaves out have no known in-call action, so Calls shows the panel's alone.
  const reported = snapshot?.keyFunctions ?? new Map<number, number>();
  const rowsFor = (side: PanelKeyRow["side"]) =>
    mode === "call" ? keys[side].rows : keyRows(side, keys[side], reported);
  const current = row ? (snapshot?.keyFunctions.get(row.event) ?? row.defaultFunctionId) : null;
  return (
    <Screen title="Touch controls" back right={<InfoButton title={keys.name} info={keys.info} />}>
      <DeviceNotice
        kind="buds"
        note="Showing the last known actions. Changing them needs the buds."
      />
      {!connected && <LastKnownTag />}
      {connected && missingBud && <Text tone="muted">{t("dialog_msg_single_tip")}</Text>}
      <SegmentedControl<Mode> options={MODES} value={mode} onChange={setMode} />
      <Interactive enabled={connected && !missingBud}>
        <Card>
          <View style={{ flexDirection: "row", gap: space.md }}>
            <BudColumn
              title={t("v2_common_leftear")}
              image={images.left}
              rows={rowsFor("left")}
              mode={mode}
              onPick={pick}
            />
            <BudColumn
              title={t("v2_common_rightear")}
              image={images.right}
              rows={rowsFor("right")}
              mode={mode}
              onPick={pick}
            />
          </View>
        </Card>
      </Interactive>
      {mode === "call" && (
        <Text variant="label" tone="muted">
          During a call the buds use these fixed actions. They cannot be changed.
        </Text>
      )}
      <OptionSheet
        visible={picking}
        title={row ? `${row.side === "left" ? "Left" : "Right"}, ${row.name.toLowerCase()}` : ""}
        options={(row?.functions ?? []).map((fn) => ({
          value: String(fn.id),
          label: cleanKeyFunctionName(fn.name),
        }))}
        value={current === null ? null : String(current)}
        onSelect={(id) => {
          if (row) setKeyFunction(row.event, Number(id));
        }}
        onClose={() => setPicking(false)}
      />
    </Screen>
  );
}
