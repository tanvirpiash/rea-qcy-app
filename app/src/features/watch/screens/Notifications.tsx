import { Image } from "expo-image";
import { useRouter } from "expo-router";
import { AppWindow, Plus } from "lucide-react-native";
import { useEffect, useState } from "react";
import { AppState, View } from "react-native";

import {
  notifications,
  requestPermissions,
  RESTRICTED_SETTING_GUIDANCE,
} from "../../../../modules/qcy-native";
import {
  Button,
  ListRow,
  Screen,
  Skeleton,
  SwitchRow,
  toast,
  toastOnFailure,
  Section,
  Notice,
} from "../../../components";
import { getRepos, type NotificationApp } from "../../../db";
import { useNotificationApps } from "../../../db/hooks";
import { getDeviceManager } from "../../../devices";
import { useSettingsStore } from "../../../store";
import { ICON_STROKE, iconSize, radius, space, useTheme } from "../../../theme";
import { ConnectionBanner } from "../ui";

const APP_ICON = 32;
const OPEN_FAILED = "Could not open that setting";

function useListenerAccess() {
  const [enabled, setEnabled] = useState(() => notifications.isListenerEnabled());
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") setEnabled(notifications.isListenerEnabled());
    });
    return () => subscription.remove();
  }, []);
  return enabled;
}

export function AppIcon({ pkg }: { pkg: string }) {
  const { colors } = useTheme();
  const [uri, setUri] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    // No icon is not worth a message: the placeholder stays.
    notifications
      .getAppIcon(pkg, 72)
      .then((icon) => {
        if (live) setUri(icon);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [pkg]);
  if (uri)
    return (
      <Image
        source={{ uri }}
        style={{ width: APP_ICON, height: APP_ICON, borderRadius: radius.inner }}
      />
    );
  return (
    <View
      style={{
        width: APP_ICON,
        height: APP_ICON,
        borderRadius: radius.inner,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: colors.surfaceRaised,
      }}
    >
      <AppWindow size={iconSize.sm} color={colors.textMuted} strokeWidth={ICON_STROKE} />
    </View>
  );
}

/** Only rows for apps on this phone are worth a tap; the seed lists many that are not installed. */
function useInstalledPackages() {
  const [installed, setInstalled] = useState<Set<string> | null>(null);
  useEffect(() => {
    void notifications
      .getInstalledApps()
      .then((apps) => setInstalled(new Set(apps.map((a) => a.package))))
      .catch(() => setInstalled(new Set()));
  }, []);
  return installed;
}

const setAppEnabled = async (pkg: string, enabled: boolean) => {
  await (await getRepos()).notificationApps.setEnabled(pkg, enabled);
  await (await getDeviceManager()).applyNotificationFilter();
};

function AppRow({ app }: { app: NotificationApp }) {
  const [pending, setPending] = useState<boolean | null>(null);
  // Holds the switch until the saved row catches up, so it does not flick back.
  if (pending === app.enabled) setPending(null);
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
      <AppIcon pkg={app.package} />
      <View style={{ flex: 1 }}>
        <SwitchRow
          title={app.name}
          value={pending ?? app.enabled}
          onChange={(next) => {
            setPending(next);
            setAppEnabled(app.package, next).catch(() => {
              setPending(null);
              toast("Could not save");
            });
          }}
        />
      </View>
    </View>
  );
}

function RestrictedHelp() {
  return (
    <Notice messages={[RESTRICTED_SETTING_GUIDANCE]}>
      <Button
        label="Open notification access"
        onPress={() => toastOnFailure(notifications.openListenerSettings(), OPEN_FAILED)}
      />
      <Button
        label="Open app info"
        variant="secondary"
        onPress={() => toastOnFailure(notifications.openAppDetailsSettings(), OPEN_FAILED)}
      />
    </Notice>
  );
}

export function Notifications() {
  const router = useRouter();
  const notifyMessageSwitch = useSettingsStore((state) => state.notifyMessageSwitch);
  const smsRemind = useSettingsStore((state) => state.smsRemind);
  const notifyOthers = useSettingsStore((state) => state.notifyOthers);
  const update = useSettingsStore((state) => state.update);
  const access = useListenerAccess();
  const apps = useNotificationApps();
  const installed = useInstalledPackages();
  const [showHelp, setShowHelp] = useState(false);
  const master = notifyMessageSwitch && access;

  const toggleMaster = (on: boolean) => {
    if (on && !access) {
      setShowHelp(true);
      toastOnFailure(notifications.openListenerSettings(), OPEN_FAILED);
      return;
    }
    setShowHelp(false);
    update({ notifyMessageSwitch: on });
    if (on) toastOnFailure(notifications.rebindListener(), "Could not reach notifications");
  };

  const toggleSms = async (on: boolean) => {
    if (on && !(await requestPermissions("sms"))) {
      setShowHelp(true);
      toast("SMS permission is needed");
      return;
    }
    update({ smsRemind: on });
  };

  useEffect(() => {
    // Access came back from settings: finish what the switch started.
    if (access && showHelp && !notifyMessageSwitch) {
      update({ notifyMessageSwitch: true });
      setShowHelp(false);
    }
  }, [access, showHelp, notifyMessageSwitch, update]);

  const shown = apps?.filter((a) => a.custom || !installed || installed.has(a.package));
  return (
    <Screen title="Notifications" back>
      <ConnectionBanner offlineNote="These switches work on this phone, so changes apply now. Alerts that arrive while the watch is away are not shown on it later." />
      <Section>
        <SwitchRow
          title="App notifications"
          subtitle="Show notifications on the watch"
          value={master}
          onChange={toggleMaster}
        />
        <SwitchRow
          title="SMS"
          subtitle="Show text messages on the watch"
          value={smsRemind}
          onChange={(on) => toastOnFailure(toggleSms(on), "Could not change SMS alerts")}
        />
      </Section>
      {(showHelp || (notifyMessageSwitch && !access)) && <RestrictedHelp />}
      {master && (
        <Section title="Apps">
          {shown === undefined && <Skeleton height={48} />}
          {shown?.map((app) => (
            <AppRow key={app.package} app={app} />
          ))}
          <SwitchRow
            title="Everything else"
            subtitle="Apps not on this list"
            value={notifyOthers}
            onChange={(notifyOthers) => update({ notifyOthers })}
          />
          <ListRow
            icon={Plus}
            title="Add an app"
            onPress={() => router.push("/watch/other-apps")}
          />
        </Section>
      )}
    </Screen>
  );
}
