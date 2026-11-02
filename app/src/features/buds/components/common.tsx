/** Small pieces shared by the buds screens. */

import { Info } from "lucide-react-native";
import { type ReactNode, useEffect, useState } from "react";
import { Pressable, View } from "react-native";

import { Sheet, Text } from "@/components";
import { DISABLED_OPACITY, ICON_STROKE, iconSize, space, useTheme } from "@/theme";

import { cleanInfoText } from "../text";

/** Shown with the disconnected notice on every page of buds controls. */
export const OFFLINE_CONTROLS_NOTE =
  "Changes go straight to the buds, so these work once they connect.";

/** Sheets on a controls page send straight to the buds: none of them can finish after a drop. */
export function useLiveSheet<T extends string>(connected: boolean) {
  const [sheet, setSheet] = useState<T | null>(null);
  useEffect(() => {
    if (!connected) setSheet(null);
  }, [connected]);
  return [sheet, setSheet] as const;
}

/** True once `waiting` has held for `ms`. For a first read that may never come back. */
export function useWaitedTooLong(waiting: boolean, ms: number): boolean {
  const [expired, setExpired] = useState(false);
  useEffect(() => {
    setExpired(false);
    if (!waiting) return;
    const timer = setTimeout(() => setExpired(true), ms);
    return () => clearTimeout(timer);
  }, [waiting, ms]);
  return expired;
}

/** Panel `info` is HTML-ish: shown as clean text in a sheet, never in a WebView. */
export function InfoButton({ title, info }: { title: string; info: string }) {
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);
  const text = cleanInfoText(info);
  if (!text) return null;
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`About ${title}`}
        hitSlop={8}
        onPress={() => setOpen(true)}
        style={{ width: 32, height: 32, alignItems: "center", justifyContent: "center" }}
      >
        <Info size={iconSize.md} color={colors.textMuted} strokeWidth={ICON_STROKE} />
      </Pressable>
      <Sheet visible={open} onClose={() => setOpen(false)} title={title}>
        <Text tone="muted">{text}</Text>
      </Sheet>
    </>
  );
}

/** Dims and blocks a control group while it cannot work. `reason` says why, in full strength. */
export function Interactive({
  enabled,
  reason,
  children,
}: {
  enabled: boolean;
  reason?: string;
  children: ReactNode;
}) {
  return (
    <>
      {!enabled && reason && (
        <Text variant="label" tone="muted">
          {reason}
        </Text>
      )}
      <View
        pointerEvents={enabled ? "auto" : "none"}
        // Android: pointerEvents does not stop TalkBack from activating what is inside.
        importantForAccessibility={enabled ? "auto" : "no-hide-descendants"}
        style={{ gap: space.md, opacity: enabled ? 1 : DISABLED_OPACITY }}
      >
        {children}
      </View>
    </>
  );
}
