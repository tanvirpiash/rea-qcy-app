import { useRouter } from "expo-router";
import { ArrowLeft } from "lucide-react-native";
import type { ReactNode } from "react";
import type { RefreshControlProps } from "react-native";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { goBack } from "../lib/goBack";
import { GUTTER, space, useTheme } from "../theme";
import { IconButton } from "./IconButton";
import { useKeyboardHeight, useKeyboardReveal } from "./keyboard";
import { Text } from "./Text";

const BAR_HEIGHT = 52;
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
        minHeight: insets.top + BAR_HEIGHT,
        paddingHorizontal: GUTTER,
        flexDirection: "row",
        alignItems: "center",
        gap: space.sm,
      }}
    >
      <BackButton />
      <Text variant="heading" numberOfLines={1} accessibilityRole="header" style={{ flex: 1 }}>
        {title}
      </Text>
    </View>
  );
}

/**
 * The body of a virtualised screen, for a list and whatever sits under it. The list ends at the
 * keyboard, so its rows can be reached and a button below it stays above the keyboard.
 */
export function ListScreen({ title, children }: { title: string; children: ReactNode }) {
  const { colors } = useTheme();
  const keyboard = useKeyboardHeight();
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, paddingBottom: keyboard }}>
      <ListHeaderBar title={title} />
      {children}
    </View>
  );
}

/** A scrolling screen. The title always sits in the top bar: larger on tabs, beside back on pushed screens. */
export function Screen({ title, back, right, refreshControl, inTabs, children }: ScreenProps) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardHeight();
  const reveal = useKeyboardReveal(inTabs ? 0 : keyboard, false);
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, paddingBottom: inTabs ? 0 : keyboard }}>
      <View
        style={{
          paddingTop: insets.top,
          minHeight: insets.top + BAR_HEIGHT,
          paddingHorizontal: GUTTER,
          flexDirection: "row",
          alignItems: "center",
          gap: space.sm,
        }}
      >
        {back && <BackButton />}
        <Text
          variant={back ? "heading" : "title"}
          numberOfLines={1}
          accessibilityRole="header"
          style={{ flex: 1 }}
        >
          {title}
        </Text>
        {right}
      </View>
      <ScrollView
        {...reveal}
        refreshControl={refreshControl}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={{
          paddingTop: space.sm,
          paddingHorizontal: GUTTER,
          paddingBottom: inTabs ? insets.bottom + TAB_CONTENT_INSET : insets.bottom + space.xxl,
          gap: space.md,
        }}
      >
        {children}
      </ScrollView>
    </View>
  );
}
