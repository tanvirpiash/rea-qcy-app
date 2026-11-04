import { Ear, EarOff, Volume2 } from "lucide-react-native";
import { useEffect, useState } from "react";
import { ScrollView, View } from "react-native";

import { Card, Chip, SegmentedControl, Skeleton, SwitchRow, Text, Labeled } from "@/components";
import { ScalePressable } from "@/components/Pressable";
import { haptic } from "@/lib/haptics";
import { ancSceneCommand, resolveAncSelection, type PanelAncLayout } from "@/protocols/buds/panel";
import { ICON_STROKE, iconSize, radius, space, useTheme } from "@/theme";

import { CONTROL, setAnc, setEnvAdaptation, useBudsValue } from "../controls";
import { ancStateOf, ancTabs, envAdaptationSubtitle, isAdaptiveComposite } from "../panelView";
import { InfoButton, useWaitedTooLong } from "./common";

const ADAPTING_MS = 7000;
const ANC_READ_WAIT_MS = 6000;
const ICONS = { noiseCanceling: Ear, normal: EarOff, transparency: Volume2 } as const;

export function useAncComposite(): number | null {
  return useBudsValue(CONTROL.anc, (s) => s?.anc?.state.composite ?? null);
}

function ModeTabs({ anc, composite }: { anc: PanelAncLayout; composite: number | null }) {
  const { colors } = useTheme();
  const selected = composite === null ? null : resolveAncSelection(anc, ancStateOf(composite)).mode;
  return (
    <View
      accessibilityRole="tablist"
      style={{
        flexDirection: "row",
        gap: space.xs,
        padding: space.xs,
        borderRadius: radius.pill,
        backgroundColor: colors.surfaceRaised,
      }}
    >
      {ancTabs(anc).map(({ id, label, mode }) => {
        const active = selected === mode;
        const Icon = (mode.key && ICONS[mode.key]) || Volume2;
        return (
          <ScalePressable
            key={id}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            accessibilityLabel={label}
            onPress={() => {
              if (active) return;
              haptic.select();
              setAnc(mode.defaultCmd);
            }}
            style={{
              flex: 1,
              minHeight: 84,
              alignItems: "center",
              justifyContent: "center",
              gap: space.xs,
              paddingHorizontal: space.sm,
              borderRadius: radius.pill,
              backgroundColor: active ? colors.accent : "transparent",
            }}
          >
            <Icon
              size={iconSize.lg}
              color={active ? colors.onAccent : colors.textMuted}
              strokeWidth={ICON_STROKE}
            />
            <Text
              variant="label"
              tone={active ? "onAccent" : "text"}
              numberOfLines={2}
              style={{ textAlign: "center" }}
            >
              {label}
            </Text>
          </ScalePressable>
        );
      })}
    </View>
  );
}

function AdaptingHint({ composite }: { composite: number | null }) {
  const [adapting, setAdapting] = useState(false);
  const adaptive = isAdaptiveComposite(composite);
  useEffect(() => {
    if (!adaptive) return;
    setAdapting(true);
    const timer = setTimeout(() => setAdapting(false), ADAPTING_MS);
    return () => clearTimeout(timer);
  }, [adaptive]);
  if (!adaptive || !adapting) return null;
  return (
    <Text variant="label" tone="muted">
      Measuring your surroundings, this takes a few seconds.
    </Text>
  );
}

function Scenes({ anc, composite }: { anc: PanelAncLayout; composite: number | null }) {
  const envValue = useBudsValue(CONTROL.env, (s) => s?.envAdaptation ?? null);
  if (composite === null) return null;
  const { mode, scene, level } = resolveAncSelection(anc, ancStateOf(composite));
  if (!mode || mode.scenes.length === 0) return null;
  // Adaptation picks the strength, so it only means something where there is one to pick, and
  // while it is on the buds choose instead of the Strength control.
  const env = scene && scene.levels > 1 ? mode.envAdaptation : null;
  const adapting = env !== null && (envValue ?? 0) > 0;
  const select = (next: (typeof mode.scenes)[number]) =>
    setAnc(ancSceneCommand(next, Math.min(level ?? 0, next.levels - 1)));
  return (
    <View style={{ gap: space.md }}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: space.sm }}
      >
        {mode.scenes.map((row) => (
          <Chip
            key={row.startCmd}
            label={row.name}
            selected={row === scene}
            onPress={() => select(row)}
          />
        ))}
      </ScrollView>
      {scene && scene.describe !== scene.name && (
        <Text variant="label" tone="muted">
          {scene.describe}
        </Text>
      )}
      <AdaptingHint composite={composite} />
      {env && (
        <SwitchRow
          title={env.name}
          subtitle={envAdaptationSubtitle(env.labels, envValue) || undefined}
          value={adapting}
          onChange={setEnvAdaptation}
        />
      )}
      {scene && scene.levels > 1 && !adapting && (
        <Labeled label="Strength">
          <SegmentedControl
            options={Array.from({ length: scene.levels }, (_, i) => ({
              value: String(i),
              label: String(i + 1),
            }))}
            value={String(level ?? 0)}
            onChange={(value) => setAnc(ancSceneCommand(scene, Number(value)))}
          />
        </Labeled>
      )}
    </View>
  );
}

/** Large ANC control. Everything in it comes from the panel's ANC rows. */
export function AncCard({ anc, ready }: { anc: PanelAncLayout; ready: boolean }) {
  const composite = useAncComposite();
  // Connected with no ANC state: if the read failed nothing retries it, and the tabs still work.
  const gaveUp = useWaitedTooLong(!ready && composite === null, ANC_READ_WAIT_MS);
  return (
    <Card style={{ gap: space.lg }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        <Text variant="heading">Noise control</Text>
        <InfoButton title={anc.name} info={anc.info} />
      </View>
      {ready || composite !== null || gaveUp ? (
        <>
          <ModeTabs anc={anc} composite={composite} />
          <Scenes anc={anc} composite={composite} />
        </>
      ) : (
        <Skeleton height={92} rounded={radius.pill} />
      )}
    </Card>
  );
}
