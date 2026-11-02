import { useRouter } from "expo-router";
import { Minus, Plus, RotateCcw, Save, SlidersHorizontal, Trash2 } from "lucide-react-native";
import { useEffect, useState } from "react";
import { View } from "react-native";

import { Button, Card, EmptyState, Screen, Text, confirm, IconButton } from "@/components";
import { DeviceNotice, LastKnownTag } from "@/features/devices/DeviceLink";
import { goBack } from "@/lib/goBack";
import { haptic } from "@/lib/haptics";
import { iconSize, MIN_TAP, space } from "@/theme";

import { Interactive, InfoButton } from "../components/common";
import { EqGraph } from "../components/EqGraph";
import { EqSaveSheet } from "../components/EqSaveSheet";
import {
  applyCustomEq,
  CONTROL,
  previewCustomEq,
  readEqSelection,
  useBudsValue,
} from "../controls";
import {
  clampGain,
  EQ_STEP_DB,
  frequencyLabel,
  gainsForSelection,
  matchSavedPreset,
  sameGains,
} from "../eqMath";
import { useBudsPrefs } from "../prefs";
import { useBuds } from "../useBuds";

const signed = (gain: number) => `${gain > 0 ? "+" : ""}${gain} dB`;

export function BudsEqScreen() {
  const router = useRouter();
  const { view, connected, bound } = useBuds();
  const eq = view.eq;
  const saved = useBudsPrefs((state) => state.savedEq);
  const lastCustom = useBudsPrefs((state) => state.lastCustomGains);
  const deleteEq = useBudsPrefs((state) => state.deleteEq);
  const selection = useBudsValue(CONTROL.eq, (s) => (eq ? readEqSelection(s, eq) : null));
  const [band, setBand] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  /** Local while the finger is down, so a late device echo cannot move the curve under it. */
  const [dragging, setDragging] = useState<number[] | null>(null);
  const applied = eq ? gainsForSelection(selection, eq, lastCustom) : [];
  const gains = dragging ?? applied;
  useEffect(() => {
    if (dragging && (!connected || sameGains(dragging, applied))) setDragging(null);
  }, [dragging, applied, connected]);

  if (!bound || !eq) {
    return (
      <Screen title="Equaliser" back>
        <EmptyState
          icon={SlidersHorizontal}
          title="These buds have no equaliser"
          actionLabel="Back"
          onAction={() => goBack(router)}
        />
      </Screen>
    );
  }

  const match = matchSavedPreset(selection, saved);
  const edit = (next: number[]) => {
    setDragging(next);
    previewCustomEq(next);
  };
  // The overlay takes over at once. Holding `dragging` past here would freeze the curve whenever
  // the buds refuse or round the value, since it only clears on an exact match.
  const commit = (next: number[]) => {
    applyCustomEq(next);
    setDragging(null);
  };
  const flat = eq.frequencies.map(() => eq.baseDb);
  const nudge = (delta: number) => {
    if (band === null) return;
    haptic.select();
    applyCustomEq(gains.map((g, i) => (i === band ? clampGain(g + delta, eq) : g)));
  };
  const remove = async () => {
    if (!match) return;
    const accepted = await confirm({
      title: `Delete ${match.name}?`,
      confirmLabel: "Delete",
      destructive: true,
    });
    if (accepted) deleteEq(match.id);
  };

  return (
    <Screen title={eq.name} back right={<InfoButton title={eq.name} info={eq.info} />}>
      <DeviceNotice
        kind="buds"
        note="Showing the last known curve. Changing the sound needs the buds. Curves you saved stay here."
      />
      {!connected && <LastKnownTag />}
      <Interactive enabled={connected}>
        <Card style={{ gap: space.md }}>
          <EqGraph
            eq={eq}
            gains={gains}
            height={280}
            activeBand={band}
            onActiveBand={setBand}
            onGains={edit}
            onCommit={commit}
          />
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              minHeight: MIN_TAP,
            }}
          >
            {band === null ? (
              <Text variant="label" tone="muted">
                Drag any point. The sound changes as you move.
              </Text>
            ) : (
              <>
                <IconButton
                  filled
                  label="Lower this band"
                  icon={Minus}
                  size={iconSize.md}
                  onPress={() => nudge(-EQ_STEP_DB)}
                />
                <View style={{ alignItems: "center" }}>
                  <Text variant="heading" numeric>
                    {signed(gains[band] ?? 0)}
                  </Text>
                  <Text variant="label" tone="muted" numeric>
                    {frequencyLabel(eq.frequencies[band]!)} Hz
                  </Text>
                </View>
                <IconButton
                  filled
                  label="Raise this band"
                  icon={Plus}
                  size={iconSize.md}
                  onPress={() => nudge(EQ_STEP_DB)}
                />
              </>
            )}
          </View>
        </Card>
        <Button
          label="Reset to flat"
          icon={RotateCcw}
          variant="secondary"
          disabled={selection?.kind === "custom" && sameGains(selection.gains, flat)}
          onPress={() => applyCustomEq(flat)}
        />
      </Interactive>
      {selection?.kind === "custom" && !match && (
        <Button
          label="Save as preset"
          icon={Save}
          variant="secondary"
          onPress={() => setSaving(true)}
        />
      )}
      {match && (
        <Button
          label={`Delete ${match.name}`}
          icon={Trash2}
          variant="danger"
          onPress={() => void remove()}
        />
      )}
      <EqSaveSheet visible={saving} gains={gains} onClose={() => setSaving(false)} />
    </Screen>
  );
}
