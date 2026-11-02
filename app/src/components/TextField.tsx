import type { LucideIcon } from "lucide-react-native";
import { TextInput, type TextInputProps, View } from "react-native";

import {
  ICON_STROKE,
  iconSize,
  MIN_TAP,
  radius,
  space,
  type as typeScale,
  useTheme,
} from "../theme";

export interface TextFieldProps extends TextInputProps {
  /** Leading mark, such as search. */
  icon?: LucideIcon;
  /** Directly on the screen background, not in a sheet or a card. */
  onBackground?: boolean;
}

/** Every text input in the app. */
export function TextField({ icon: Icon, onBackground, style, ...props }: TextFieldProps) {
  const { colors } = useTheme();
  const { multiline } = props;
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: multiline ? "flex-start" : "center",
        gap: space.sm,
        paddingHorizontal: space.lg,
        borderRadius: radius.inner,
        backgroundColor: onBackground ? colors.surface : colors.surfaceRaised,
      }}
    >
      {Icon && <Icon size={iconSize.md} color={colors.textMuted} strokeWidth={ICON_STROKE} />}
      <TextInput
        placeholderTextColor={colors.textMuted}
        selectionColor={colors.accent}
        {...props}
        style={[
          typeScale.body,
          {
            flex: 1,
            minHeight: multiline ? MIN_TAP * 2 : MIN_TAP,
            paddingVertical: multiline ? space.md : 0,
            textAlignVertical: multiline ? "top" : "center",
            color: colors.text,
          },
          style,
        ]}
      />
    </View>
  );
}
