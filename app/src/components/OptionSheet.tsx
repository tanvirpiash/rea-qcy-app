import { Check } from "lucide-react-native";
import type { ReactNode } from "react";
import { ScrollView } from "react-native";

import { haptic } from "../lib/haptics";
import { ICON_STROKE, iconSize, ROW_HEIGHT, useTheme } from "../theme";
import { ScalePressable } from "./Pressable";
import { Sheet } from "./Sheet";
import { Text } from "./Text";

const MAX_LIST_HEIGHT = 420;

export interface OptionSheetProps<T> {
  visible: boolean;
  title: string;
  options: readonly { value: T; label: string }[];
  /** Null when nothing is known to be chosen. */
  value: T | null;
  onSelect(value: T): void;
  onClose(): void;
  footer?: ReactNode;
}

/** One choice from a list. Closes on selection. */
export function OptionSheet<T>({
  visible,
  title,
  options,
  value,
  onSelect,
  onClose,
  footer,
}: OptionSheetProps<T>) {
  const { colors } = useTheme();
  return (
    <Sheet visible={visible} onClose={onClose} title={title}>
      <ScrollView style={{ maxHeight: MAX_LIST_HEIGHT }} nestedScrollEnabled>
        {options.map((option) => (
          <ScalePressable
            key={String(option.value)}
            accessibilityRole="radio"
            accessibilityState={{ checked: option.value === value }}
            onPress={() => {
              haptic.select();
              onSelect(option.value);
              onClose();
            }}
            style={{
              minHeight: ROW_HEIGHT,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <Text>{option.label}</Text>
            {option.value === value && (
              <Check size={iconSize.md} color={colors.accent} strokeWidth={ICON_STROKE} />
            )}
          </ScalePressable>
        ))}
      </ScrollView>
      {footer}
    </Sheet>
  );
}
