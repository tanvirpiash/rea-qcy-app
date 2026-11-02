import { ScrollView } from "react-native";

import { Chip } from "@/components";
import type { PanelEqLayout } from "@/protocols/buds/panel";
import { space } from "@/theme";

import { applyCustomEq, applyEqPreset } from "../controls";
import { matchSavedPreset, sameGains, type EqSelection, type SavedEqPreset } from "../eqMath";

export interface EqPresetChipsProps {
  eq: PanelEqLayout;
  selection: EqSelection | null;
  saved: readonly SavedEqPreset[];
  onCustom(): void;
}

/** Presets from `sys_eq`, then Custom, then curves saved on this phone. */
export function EqPresetChips({ eq, selection, saved, onCustom }: EqPresetChipsProps) {
  const savedMatch = matchSavedPreset(selection, saved);
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={{ gap: space.sm }}
    >
      {eq.presets.map((preset) => (
        <Chip
          key={preset.id}
          label={preset.name}
          selected={selection?.kind === "preset" && selection.id === preset.id}
          onPress={() => applyEqPreset(preset.id)}
        />
      ))}
      <Chip
        label="Custom"
        selected={selection?.kind === "custom" && !savedMatch}
        onPress={onCustom}
      />
      {saved.map((preset) => (
        <Chip
          key={preset.id}
          label={preset.name}
          selected={preset === savedMatch}
          onPress={() => {
            if (selection?.kind === "custom" && sameGains(selection.gains, preset.gains)) return;
            applyCustomEq(preset.gains);
          }}
        />
      ))}
    </ScrollView>
  );
}
