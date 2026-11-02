import { useRouter } from "expo-router";
import { ArrowLeft } from "lucide-react-native";
import type { ReactNode } from "react";
import type { RefreshControlProps } from "react-native";
import { View } from "react-native";
import Animated, {
  Extrapolation,
  interpolate,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { goBack } from "../lib/goBack";
import { GUTTER, space, type as typeScale, useTheme } from "../theme";
import { IconButton } from "./IconButton";
import { Text } from "./Text";

const BAR_HEIGHT = 52;
const COLLAPSE = 48;
/** Keeps the last content clear of the floating tab bar. */
export const TAB_CONTENT_INSET = 104;

export interface ScreenProps {
  title: string;
  /** Pushed screens get a back arrow, tabs do not. */
  back?: boolean;
  right?: ReactNode;
  refreshControl?: React.ReactElement<RefreshControlProps>;
  /** On a tab, so content clears the floating bar. */
  inTabs?: boolean;
  children: ReactNode;
}

function BackButton() {
  const router = useRouter();
  return (
    <IconButton
      icon={ArrowLeft}
      label="Back"
      onPress={() => goBack(router)}
      style={{ marginLeft: -space.md }}
    />
  );
}

/** Pull to refresh looks the same everywhere: spread these on a `RefreshControl`. */
export function useRefreshColors() {
  const { colors } = useTheme();
  return {
    tintColor: colors.accent,
    colors: [colors.accent],
    progressBackgroundColor: colors.surface,
  };
}

/** For lists too long for `Screen`: the same bar over a virtualised body. */
export function ListHeaderBar({ title }: { title: string }) {
  const insets = useSafeAreaInsets();
  return (
    <View
      style={{
        paddingTop: insets.top,
        height: insets.top + BAR_HEIGHT,
        paddingHorizontal: GUTTER,
        flexDirection: "row",
        alignItems: "center",
        gap: space.sm,
      }}
    >
      <BackButton />
      <Text variant="heading" numberOfLines={1} style={{ flex: 1 }}>
        {title}
      </Text>
    </View>
  );
}

/** A scrolling screen with the large title that collapses into the bar. */
export function Screen({ title, back, right, refreshControl, inTabs, children }: ScreenProps) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const scrollY = useSharedValue(0);
  const onScroll = useAnimatedScrollHandler((event) => {
    scrollY.set(event.contentOffset.y);
  });
  const smallTitle = useAnimatedStyle(() => ({
    opacity: interpolate(scrollY.get(), [COLLAPSE * 0.6, COLLAPSE], [0, 1], Extrapolation.CLAMP),
  }));
  const largeTitle = useAnimatedStyle(() => ({
    opacity: interpolate(scrollY.get(), [0, COLLAPSE * 0.6], [1, 0], Extrapolation.CLAMP),
  }));
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <View
        style={{
          paddingTop: insets.top,
          height: insets.top + BAR_HEIGHT,
          paddingHorizontal: GUTTER,
          flexDirection: "row",
          alignItems: "center",
          gap: space.sm,
        }}
      >
        {back && <BackButton />}
        <Animated.Text
          numberOfLines={1}
          style={[typeScale.heading, { flex: 1, color: colors.text }, smallTitle]}
        >
          {title}
        </Animated.Text>
        {right}
      </View>
      <Animated.ScrollView
        onScroll={onScroll}
        scrollEventThrottle={16}
        refreshControl={refreshControl}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          paddingHorizontal: GUTTER,
          paddingBottom: inTabs ? insets.bottom + TAB_CONTENT_INSET : insets.bottom + space.xxl,
          gap: space.md,
        }}
      >
        <Animated.View accessibilityRole="header" style={[{ marginBottom: space.sm }, largeTitle]}>
          <Text variant="title">{title}</Text>
        </Animated.View>
        {children}
      </Animated.ScrollView>
    </View>
  );
}
