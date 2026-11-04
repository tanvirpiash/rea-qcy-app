import { Image } from "expo-image";
import { useRouter } from "expo-router";
import {
  AlarmClock,
  BellRing,
  Camera,
  Contact,
  HeartPulse,
  Info,
  LayoutGrid,
  Pause,
  Phone,
  Play,
  Radar,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Watch,
} from "lucide-react-native";
import { useEffect, useRef, useState } from "react";
import { AppState, RefreshControl, View } from "react-native";

import {
  addQcyListener,
  findPhone,
  media,
  type MediaSession,
  notifications,
} from "../../../../modules/qcy-native";
import { useAlarms, useContacts } from "../../../db/hooks";
import { useWatchFirmware, WATCH_IMAGE, watchFirmwareLabel } from "../../../cloud";
import {
  BatteryPill,
  Button,
  Card,
  ConnectionDot,
  HeroTarget,
  IconButton,
  Notice,
  Screen,
  Skeleton,
  Text,
  Tile,
  toast,
  toastOnFailure,
  useRefreshColors,
} from "../../../components";
import { DeviceGate, LastKnownTag, useDeviceLink } from "../../devices/DeviceLink";
import { LAST_KNOWN } from "../../devices/linkState";
import { PRODUCTS } from "../../../data/products";
import { haptic } from "../../../lib/haptics";
import { useNow } from "../../../lib/useNow";
import { withBusy } from "../../../lib/withBusy";
import { useDeviceStore, useSettingsStore, useWatchStore } from "../../../store";
import { radius, space, useTheme } from "../../../theme";
import { markRinging, markStopped, useFindWatch } from "../findWatch";
import { lastSyncText } from "../format";
import { pullSync, useWatchOnline, withWatch } from "../session";
import { ConnectionBanner } from "../ui";

const FIND_WATCH_RING_MS = 30_000;
const SYNC_AGE_TICK_MS = 30_000;

function Hero() {
  const slot = useDeviceStore((s) => s.watch);
  const syncing = useDeviceStore((s) => s.syncing);
  const lastSyncAt = useDeviceStore((s) => s.lastSyncAt);
  const charging = useWatchStore((s) => s.batteryInfo?.status === 1);
  const link = useDeviceLink("watch");
  const now = useNow(SYNC_AGE_TICK_MS);
  return (
    <Card style={{ alignItems: "center", gap: space.md, paddingVertical: space.xxl }}>
      <HeroTarget id="device:watch">
        <Image
          source={WATCH_IMAGE}
          accessibilityLabel={PRODUCTS.watch.title}
          style={{ width: 188, height: 188 }}
          contentFit="contain"
        />
      </HeroTarget>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
        <ConnectionDot phase={slot.phase} label={link.ready ? undefined : link.short} />
        <BatteryPill
          percent={slot.battery}
          charging={link.ready && charging}
          label={link.ready ? undefined : LAST_KNOWN}
        />
      </View>
      <Text variant="label" tone="muted">
        {syncing ? "Syncing" : lastSyncText(lastSyncAt, Math.max(now, lastSyncAt ?? 0))}
      </Text>
    </Card>
  );
}

function PhoneRinging() {
  const ringing = useWatchStore((s) => s.findPhoneRinging);
  if (!ringing) return null;
  return (
    <Notice title="Your watch is ringing this phone">
      <Button
        label="I found it"
        onPress={() => {
          toastOnFailure(findPhone.stop(), "Could not stop the ringing");
          void withWatch("Could not stop", (c) => c.setFindMyPhone(0));
        }}
      />
    </Notice>
  );
}

function FindWatch() {
  const online = useWatchOnline();
  const link = useDeviceLink("watch");
  const reported = useWatchStore((s) => s.findWatch);
  const ringing = useFindWatch((s) => s.ringing);
  const lastReported = useRef(reported);
  useEffect(() => {
    // Stopped on the watch itself. Only a change counts: back on this screen mid-ring is not one.
    if (lastReported.current === 1 && reported !== 1) markStopped();
    lastReported.current = reported;
  }, [reported]);
  useEffect(() => {
    if (online || !ringing) return;
    // It may ring on for a while, and there is no way to reach it to stop it.
    markStopped();
    toast("The watch disconnected while ringing");
  }, [online, ringing]);
  const toggle = async () => {
    const next = !ringing;
    const sent = await withWatch("Could not reach the watch", (c) => c.setFindWear(next ? 1 : 0));
    if (sent === null) return;
    haptic.success();
    if (next) markRinging(FIND_WATCH_RING_MS);
    else markStopped();
  };
  return (
    <Tile
      icon={Radar}
      title="Find watch"
      subtitle={ringing ? "Ringing, tap to stop" : online ? "Ring it now" : link.short}
      disabled={!online}
      onPress={() => void toggle()}
    />
  );
}

function useMediaSession() {
  const [session, setSession] = useState<MediaSession | null>(null);
  const [access, setAccess] = useState(true);
  useEffect(() => {
    const refresh = () => {
      setAccess(notifications.isListenerEnabled());
      setSession(media.getSession());
    };
    refresh();
    const changed = addQcyListener("mediaChanged", (e) => setSession(e.session));
    const app = AppState.addEventListener("change", (state) => {
      if (state === "active") refresh();
    });
    return () => {
      changed.remove();
      app.remove();
    };
  }, []);
  return { session, access };
}

const mediaCommand = (command: Parameters<typeof media.command>[0]) => {
  haptic.select();
  toastOnFailure(media.command(command), "Could not control the music");
};

function Music() {
  const { session, access } = useMediaSession();
  if (!access) {
    return (
      <Notice
        title="Music control"
        messages={["Allow notification access so the watch can control music."]}
        actionLabel="Open notification access"
        onAction={() =>
          toastOnFailure(notifications.openListenerSettings(), "Could not open that setting")
        }
      />
    );
  }
  return (
    <Card style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
      <View style={{ flex: 1 }}>
        <Text variant="label" tone="muted">
          Music control
        </Text>
        <Text numberOfLines={1}>{session?.title ?? "Nothing playing"}</Text>
        {session?.artist && (
          <Text variant="label" tone="muted" numberOfLines={1}>
            {session.artist}
          </Text>
        )}
      </View>
      {session && (
        <>
          <IconButton label="Previous" icon={SkipBack} onPress={() => mediaCommand("previous")} />
          <IconButton
            label={session.playing ? "Pause" : "Play"}
            icon={session.playing ? Pause : Play}
            onPress={() => mediaCommand("playPause")}
          />
          <IconButton label="Next" icon={SkipForward} onPress={() => mediaCommand("next")} />
        </>
      )}
    </Card>
  );
}

function BluetoothCallState() {
  const bt3 = useWatchStore((s) => s.bt3);
  const online = useWatchOnline();
  if (!bt3?.switchOn) return null;
  const state = bt3.connected ? "Connected" : bt3.paired ? "Paired, not connected" : "Not paired";
  return (
    <Card>
      <Text variant="label" tone="muted">
        Bluetooth calls
      </Text>
      <Text>{state}</Text>
      {!online && <LastKnownTag />}
    </Card>
  );
}

export function ControlCentre() {
  const router = useRouter();
  const { metric } = useTheme();
  const bound = useDeviceStore((s) => s.watch.bound);
  const loaded = useDeviceStore((s) => s.loaded || s.startFailed);
  const online = useWatchOnline();
  const link = useDeviceLink("watch");
  const version = useWatchStore((s) => s.firmwareVersion) || (bound?.firmwareVersion ?? "");
  const { data: firmware } = useWatchFirmware(version, PRODUCTS.watch.title);
  const alarms = useAlarms();
  const disturbAllDay = useSettingsStore((s) => s.disturbAllDay);
  const contacts = useContacts("favorite");
  const [refreshing, setRefreshing] = useState(false);
  const refreshColors = useRefreshColors();

  if (!loaded) {
    return (
      <Screen title="Active GT" back>
        <Skeleton height={280} rounded={radius.card} />
        <Skeleton height={104} rounded={radius.card} />
      </Screen>
    );
  }
  if (!bound) {
    return (
      <Screen title="Active GT" back>
        <DeviceGate kind="watch" icon={Watch} />
      </Screen>
    );
  }
  const refresh = () =>
    withBusy(setRefreshing, async () => {
      try {
        await pullSync();
      } catch {
        toast("Sync failed");
      }
    });
  const activeAlarms = alarms?.filter((a) => a.enable).length ?? 0;
  return (
    <Screen
      title={bound.productName}
      back
      refreshControl={
        <RefreshControl
          {...refreshColors}
          refreshing={refreshing}
          enabled={online}
          onRefresh={() => void refresh()}
        />
      }
    >
      <Hero />
      <ConnectionBanner offlineNote="Showing what the app last knew." />
      <PhoneRinging />
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.md }}>
        <Tile
          icon={LayoutGrid}
          title="Faces"
          subtitle="Gallery and your photo"
          onPress={() => router.push("/watch/faces")}
        />
        <Tile
          icon={BellRing}
          title="Notifications"
          subtitle="Apps and SMS"
          onPress={() => router.push("/watch/notifications")}
        />
        <Tile
          icon={Phone}
          title="Calls"
          subtitle="Reminder and replies"
          onPress={() => router.push("/watch/calls")}
        />
        <Tile
          icon={Contact}
          title="Contacts"
          subtitle={contacts ? `${contacts.length} on the watch` : undefined}
          onPress={() => router.push("/watch/contacts/favorite")}
        />
        <Tile
          icon={HeartPulse}
          color={metric.heart}
          title="Health monitoring"
          subtitle="Heart, SpO2, stress"
          onPress={() => router.push("/watch/health")}
        />
        <Tile
          icon={AlarmClock}
          title="Alarms"
          subtitle={activeAlarms > 0 ? `${activeAlarms} on` : "None on"}
          onPress={() => router.push("/watch/alarms")}
        />
        <Tile
          icon={SlidersHorizontal}
          title="Display and controls"
          subtitle={disturbAllDay ? "Do not disturb is on" : "Screen, DND, reminders"}
          onPress={() => router.push("/watch/display")}
        />
        <FindWatch />
        <Tile
          icon={Camera}
          title="Camera remote"
          subtitle={online ? "Shutter on the watch" : link.short}
          onPress={() => router.push("/watch/camera")}
        />
        <Tile
          icon={Info}
          title="Device info"
          subtitle={watchFirmwareLabel(version) || "Firmware unknown"}
          badge={firmware?.verdict === "updateAvailable"}
          onPress={() => router.push("/watch/device")}
        />
      </View>
      <Music />
      <BluetoothCallState />
    </Screen>
  );
}
