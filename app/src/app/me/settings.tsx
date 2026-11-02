import { useRouter } from "expo-router";
import { BatteryCharging, CalendarDays, Eraser, Power, Trash2 } from "lucide-react-native";
import { useState } from "react";

import { queryClient } from "@/cloud";
import {
  Card,
  confirm,
  ListRow,
  OptionSheet,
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
import type { WeekStart } from "@/health";
import { haptic } from "@/lib/haptics";
import { useDeviceStore, useSettingsStore } from "@/store";

const APPEARANCE = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
] as const;

const WEEK_START_OPTIONS: readonly { value: WeekStart; label: string }[] = [
  { value: 6, label: "Saturday" },
  { value: 0, label: "Sunday" },
  { value: 1, label: "Monday" },
  { value: 2, label: "Tuesday" },
  { value: 3, label: "Wednesday" },
  { value: 4, label: "Thursday" },
  { value: 5, label: "Friday" },
];

export default function AppSettings() {
  const router = useRouter();
  const autoStart = useSettingsStore((s) => s.autoStart);
  const appearance = useSettingsStore((s) => s.appearance);
  const weekStart = useSettingsStore((s) => s.weekStart);
  const update = useSettingsStore((s) => s.update);
  const [choosingWeekStart, setChoosingWeekStart] = useState(false);

  const clearCache = async () => {
    const yes = await confirm({
      title: "Clear cache?",
      message: "Removes downloaded weather, watch face lists and one-time guides.",
      confirmLabel: "Clear",
    });
    if (!yes) return;
    queryClient.clear();
    update({ seenGuides: [] });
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
      <Section>
        <ListRow
          title="Start of week"
          value={WEEK_START_OPTIONS.find((option) => option.value === weekStart)?.label}
          icon={CalendarDays}
          onPress={() => setChoosingWeekStart(true)}
        />
      </Section>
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
      </Section>
      <Section title="Danger zone">
        <ListRow
          title="Delete health history"
          icon={Trash2}
          destructive
          onPress={() => void deleteHistory()}
        />
      </Section>
      <OptionSheet
        visible={choosingWeekStart}
        title="Start of week"
        options={WEEK_START_OPTIONS}
        value={weekStart}
        onSelect={(value) => update({ weekStart: value })}
        onClose={() => setChoosingWeekStart(false)}
      />
    </Screen>
  );
}
