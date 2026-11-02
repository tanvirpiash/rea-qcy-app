import type { BottomTabBarProps } from "expo-router/js-tabs";
import { CircleUser, type LucideIcon, Sun, Watch } from "lucide-react-native";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { haptic } from "../lib/haptics";
import { GUTTER, ICON_STROKE, iconSize, MIN_TAP, radius, space, useTheme } from "../theme";
import { ScalePressable } from "./Pressable";
import { Text } from "./Text";

const TABS: Record<string, { label: string; icon: LucideIcon }> = {
  index: { label: "Today", icon: Sun },
  devices: { label: "Devices", icon: Watch },
  me: { label: "Me", icon: CircleUser },
};

/** Floating pill bar. Detail screens sit above the tabs in the root stack, which hides it. */
export function TabBar({ state, emitter, navigateToTab }: BottomTabBarProps) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View
      style={{
        position: "absolute",
        left: GUTTER,
        right: GUTTER,
        bottom: insets.bottom + space.md,
        flexDirection: "row",
        padding: space.xs,
        borderRadius: radius.pill,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surface,
      }}
    >
      {state.routes.map((route, index) => {
        const tab = TABS[route.name];
        if (!tab) return null;
        const focused = state.index === index;
        const Icon = tab.icon;
        return (
          <ScalePressable
            key={route.key}
            accessibilityRole="tab"
            accessibilityLabel={tab.label}
            accessibilityState={{ selected: focused }}
            onPress={() => {
              const event = emitter.emit({
                type: "tabPress",
                target: route.key,
                canPreventDefault: true,
              });
              if (!focused && !event.defaultPrevented) {
                haptic.select();
                navigateToTab(route.key);
              }
            }}
            style={{
              flex: 1,
              minHeight: MIN_TAP,
              alignItems: "center",
              justifyContent: "center",
              flexDirection: "row",
              gap: space.sm,
              borderRadius: radius.pill,
              backgroundColor: focused ? colors.surfaceRaised : "transparent",
            }}
          >
            <Icon
              size={iconSize.lg}
              color={focused ? colors.accent : colors.textMuted}
              strokeWidth={ICON_STROKE}
            />
            {focused && (
              <Text variant="caption" numberOfLines={1}>
                {tab.label}
              </Text>
            )}
          </ScalePressable>
        );
      })}
    </View>
  );
}
