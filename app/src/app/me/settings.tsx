import { useRouter } from "expo-router";
import { BatteryCharging, Eraser, Power, Trash2 } from "lucide-react-native";

import { queryClient } from "@/cloud";
import {
  Card,
  confirm,
  ErrorScreen,
  ListRow,
  Screen,
  SegmentedControl,
  SwitchRow,
  toast,
  Section,
  Labeled,
} from "@/components";
import { getRepos } from "@/db";
import { getDeviceManager } from "@/devices";
import { AppLockSettings } from "@/features/lock/AppLockSettings";
import { useHealthPrefs } from "@/features/health/store";
import { haptic } from "@/lib/haptics";
import { useDeviceStore, useSettingsStore } from "@/store";

export const ErrorBoundary = ErrorScreen;

const APPEARANCE = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
] as const;

export default function AppSettings() {
  const router = useRouter();
  const autoStart = useSettingsStore((s) => s.autoStart);
  const appearance = useSettingsStore((s) => s.appearance);
  const update = useSettingsStore((s) => s.update);

  const clearCache = async () => {
    const yes = await confirm({
      title: "Clear cache?",
      message: "Removes downloaded weather, watch face lists and one-time guides.",
      confirmLabel: "Clear",
    });
    if (!yes) return;
    queryClient.clear();
    update({ seenGuides: [] });
    useHealthPrefs.getState().update({
      goalFlags: { steps: false, calories: false, distance: false },
    });
    haptic.success();
    toast("Cache cleared");
  };

  const deleteHistory = async () => {
    const yes = await confirm({
      title: "Delete all health history?",
      message: "Steps, heart rate, sleep, SpO2 and stress are removed from this phone.",
      confirmLabel: "Delete",
      destructive: true,
    });
    if (!yes) return;
    // Rows from a running sync would land after the delete and bring part of the history back.
    if (useDeviceStore.getState().syncing) {
      toast("Your watch is syncing. Try again when it finishes.");
      return;
    }
    try {
      await (await getRepos()).health.clearAll();
      haptic.success();
      toast("History deleted");
    } catch {
      toast("Could not delete history");
    }
  };

  return (
    <Screen title="App settings" back>
      <Card>
        <Labeled label="Appearance">
          <SegmentedControl
            options={APPEARANCE}
            value={appearance}
            onChange={(value) => update({ appearance: value })}
          />
        </Labeled>
      </Card>
      <AppLockSettings />
      <Section>
        <SwitchRow
          title="Start with the phone"
          subtitle="Reconnects your devices after a restart"
          icon={Power}
          value={autoStart}
          onChange={(value) => {
            update({ autoStart: value });
            getDeviceManager()
              .then((manager) => manager.updateService())
              .catch(() => toast("Could not update the service"));
          }}
        />
        <ListRow
          title="Background running"
          subtitle="Battery, notifications and permissions"
          icon={BatteryCharging}
          onPress={() => router.push("/permissions")}
        />
      </Section>
      <Section>
        <ListRow title="Clear cache" icon={Eraser} onPress={() => void clearCache()} />
        <ListRow
          title="Delete health history"
          icon={Trash2}
          destructive
          onPress={() => void deleteHistory()}
        />
      </Section>
    </Screen>
  );
}
