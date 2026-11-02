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
    void notifications.getAppIcon(pkg, 72).then((icon) => {
      if (live) setUri(icon);
    });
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
  const [value, setValue] = useState(app.enabled);
  useEffect(() => setValue(app.enabled), [app.enabled]);
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
      <AppIcon pkg={app.package} />
      <View style={{ flex: 1 }}>
        <SwitchRow
          title={app.name}
          value={value}
          onChange={(next) => {
            setValue(next);
            setAppEnabled(app.package, next).catch(() => {
              setValue(!next);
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
        onPress={() => void notifications.openListenerSettings()}
      />
      <Button
        label="Open app info"
        variant="secondary"
        onPress={() => void notifications.openAppDetailsSettings()}
      />
    </Notice>
  );
}

export function Notifications() {
  const router = useRouter();
  const settings = useSettingsStore();
  const access = useListenerAccess();
  const apps = useNotificationApps();
  const installed = useInstalledPackages();
  const [showHelp, setShowHelp] = useState(false);
  const master = settings.notifyMessageSwitch && access;

  const toggleMaster = (on: boolean) => {
    if (on && !access) {
      setShowHelp(true);
      void notifications.openListenerSettings();
      return;
    }
    setShowHelp(false);
    settings.update({ notifyMessageSwitch: on });
    if (on) void notifications.rebindListener();
  };

  const toggleSms = async (on: boolean) => {
    if (on && !(await requestPermissions("sms"))) {
      setShowHelp(true);
      toast("SMS permission is needed");
      return;
    }
    settings.update({ smsRemind: on });
  };

  useEffect(() => {
    // Access came back from settings: finish what the switch started.
    if (access && showHelp && !settings.notifyMessageSwitch) {
      settings.update({ notifyMessageSwitch: true });
      setShowHelp(false);
    }
  }, [access, showHelp, settings]);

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
          value={settings.smsRemind}
          onChange={(on) => void toggleSms(on)}
        />
      </Section>
      {(showHelp || (settings.notifyMessageSwitch && !access)) && <RestrictedHelp />}
      {master && (
        <Section title="Apps">
          {shown === undefined && <Skeleton height={48} />}
          {shown?.map((app) => (
            <AppRow key={app.package} app={app} />
          ))}
          <SwitchRow
            title="Everything else"
            subtitle="Apps not on this list"
            value={settings.notifyOthers}
            onChange={(notifyOthers) => settings.update({ notifyOthers })}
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
