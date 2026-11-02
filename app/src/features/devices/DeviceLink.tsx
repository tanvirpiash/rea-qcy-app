/**
 * The shared disconnected states. `useDeviceLink` says where a device stands. `DeviceNotice` sits
 * above content that stays useful offline, `DeviceGate` replaces what cannot work at all, and
 * `requireBound` covers every route of a device that was never paired.
 */

import { useRouter } from "expo-router";
import { BluetoothOff, CircleOff, type LucideIcon, Watch } from "lucide-react-native";
import { type ComponentType, type ReactNode, useEffect, useState } from "react";

import {
  Badge,
  EmptyState,
  Notice,
  ScalePressable,
  Screen,
  Skeleton,
  Text,
} from "../../components";
import type { DeviceKind } from "../../db/repositories/devices";
import { haptic } from "../../lib/haptics";
import { useDeviceStore } from "../../store";
import { ICON_STROKE, iconSize, MIN_TAP, radius, space, useTheme } from "../../theme";
import { openBluetoothSettings, reconnectDevice, startApp } from "./linkActions";
import { LAST_KNOWN, type LinkView, linkView } from "./linkState";
import { ResetAppData } from "./ResetAppData";

export interface DeviceLink extends LinkView {
  /** Does what `actionLabel` says. */
  act(): void;
}

/** Live: every screen using it recovers by itself when the connection does. */
export function useDeviceLink(kind: DeviceKind): DeviceLink {
  const router = useRouter();
  const loaded = useDeviceStore((s) => s.loaded);
  const startFailed = useDeviceStore((s) => s.startFailed);
  const bluetooth = useDeviceStore((s) => s.bluetooth);
  const bound = useDeviceStore((s) => s[kind].bound !== null);
  const phase = useDeviceStore((s) => s[kind].phase);
  const nextRetryAt = useDeviceStore((s) => s[kind].nextRetryAt);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (nextRetryAt === null) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [nextRetryAt]);
  const view = linkView(kind, { loaded, startFailed, bound, phase, bluetooth, nextRetryAt, now });
  const act = () => {
    haptic.select();
    if (view.action === "reconnect") reconnectDevice(kind);
    else if (view.action === "bluetooth") openBluetoothSettings();
    else if (view.action === "add") router.replace("/add-device");
    else if (view.action === "restart") startApp();
  };
  return { ...view, act };
}

/** Marks values read before the connection went away. */
export function LastKnownTag({ label = LAST_KNOWN }: { label?: string }) {
  return <Badge label={label} />;
}

/** For a screen that still shows something useful. Renders nothing while connected. */
export function DeviceNotice({ kind, note }: { kind: DeviceKind; note?: string }) {
  const link = useDeviceLink(kind);
  if (link.ready || link.state === "loading") return null;
  return (
    <Notice
      title={link.title}
      busy={link.busy}
      messages={[link.reason, note]}
      actionLabel={link.action ? link.actionLabel : undefined}
      onAction={link.act}
    />
  );
}

/** One line for data that is stored on this phone, so the numbers stay on screen. Tap to act. */
export function OfflineNote({ kind = "watch" }: { kind?: DeviceKind }) {
  const { colors } = useTheme();
  const link = useDeviceLink(kind);
  if (["unbound", "loading", "failed"].includes(link.state) || link.ready) return null;
  const device = kind === "watch" ? "Watch" : "Buds";
  const text =
    link.state === "bluetoothOff"
      ? "Bluetooth is off. Showing saved data."
      : link.busy
        ? `${link.title}. Showing saved data.`
        : `${device} offline. Showing saved data.`;
  return (
    <ScalePressable
      accessibilityLabel={text}
      accessibilityHint={link.actionLabel || undefined}
      disabled={!link.action}
      onPress={link.act}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: space.sm,
        minHeight: MIN_TAP,
        paddingHorizontal: space.lg,
        paddingVertical: space.xs,
        borderRadius: radius.pill,
        backgroundColor: colors.surfaceRaised,
      }}
    >
      <BluetoothOff size={iconSize.sm} color={colors.textMuted} strokeWidth={ICON_STROKE} />
      <Text variant="label" tone="muted" style={{ flex: 1 }}>
        {text}
      </Text>
      {link.action && (
        <Text variant="label" tone="accent">
          {link.actionLabel}
        </Text>
      )}
    </ScalePressable>
  );
}

export interface DeviceGateProps {
  kind: DeviceKind;
  icon?: LucideIcon;
  /** Why this is blocked beyond the connection, such as what a drop interrupted. */
  note?: string;
  /** Inside a sheet or a card. */
  compact?: boolean;
  children?: ReactNode;
}

/** For what is useless without the device: children only while it can take commands. */
export function DeviceGate({ kind, icon = CircleOff, note, compact, children }: DeviceGateProps) {
  const link = useDeviceLink(kind);
  if (link.ready) return <>{children}</>;
  if (link.state === "loading")
    return <Skeleton height={compact ? 48 : 240} rounded={radius.card} />;
  return (
    <>
      <EmptyState
        icon={icon}
        title={link.title}
        message={[note, link.reason].filter(Boolean).join(" ")}
        detail={link.hint}
        busy={link.busy}
        compact={compact}
        actionLabel={link.action ? link.actionLabel : undefined}
        onAction={link.act}
      />
      {link.state === "failed" && !compact && <ResetAppData />}
    </>
  );
}

/** Wraps a route that makes no sense for a device that is not paired. */
export function requireBound<P extends object>(
  kind: DeviceKind,
  title: string,
  Content: ComponentType<P>,
): ComponentType<P> {
  return function BoundRoute(props: P) {
    const { state } = useDeviceLink(kind);
    if (state !== "unbound" && state !== "failed") return <Content {...props} />;
    return (
      <Screen title={title} back>
        <DeviceGate kind={kind} icon={kind === "watch" ? Watch : CircleOff} />
      </Screen>
    );
  };
}
