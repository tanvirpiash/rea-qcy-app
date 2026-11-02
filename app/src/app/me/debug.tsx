import { Bug, RefreshCw } from "lucide-react-native";
import { useEffect, useState } from "react";
import { View } from "react-native";

import { budsReady } from "../../../modules/qcy-native";
import { exportWireLogToFolder, wireLog } from "@/ble/wireLogInstance";
import { formatWireEntry } from "@/ble/wireLog";
import {
  Button,
  Card,
  confirm,
  EmptyState,
  ErrorScreen,
  Screen,
  SwitchRow,
  Text,
  toast,
  Section,
  IconButton,
  SectionTitle,
} from "@/components";
import { StatGrid } from "@/features/health/ui";
import { useBudsStore, useDeviceStore, useSettingsStore, useWatchStore } from "@/store";
import { space } from "@/theme";

export const ErrorBoundary = ErrorScreen;

const SHOWN = 60;

export default function Debug() {
  const authOnTimeout = useSettingsStore((s) => s.budsAuthOnTimeout);
  const update = useSettingsStore((s) => s.update);
  const watch = useDeviceStore((s) => s.watch);
  const buds = useDeviceStore((s) => s.buds);
  const bluetooth = useDeviceStore((s) => s.bluetooth);
  const firmware = useWatchStore((s) => s.firmwareVersion);
  const budsPhase = useBudsStore((s) => s.snapshot?.phase);
  const [entries, setEntries] = useState(() => wireLog.recent().slice(-SHOWN).reverse());

  const [adverts, setAdverts] = useState<string[]>([]);

  const readAdverts = () => {
    budsReady.advertLog().then(setAdverts, () => setAdverts([]));
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once, it only touches setState
  useEffect(readAdverts, []);

  const reload = () => {
    setEntries(wireLog.recent().slice(-SHOWN).reverse());
    readAdverts();
  };

  const save = async () => {
    try {
      await exportWireLogToFolder(`\nBuds adverts\n${adverts.join("\n")}\n`);
      toast("Wire log saved");
    } catch {
      toast("Wire log not saved");
    }
  };

  const clear = async () => {
    if (
      !(await confirm({ title: "Clear the wire log?", destructive: true, confirmLabel: "Clear" }))
    )
      return;
    await wireLog.clear();
    reload();
  };

  return (
    <Screen
      title="Debug"
      back
      right={<IconButton icon={RefreshCw} label="Reload log" onPress={reload} />}
    >
      <StatGrid
        columns={2}
        stats={[
          { label: "Bluetooth", value: bluetooth },
          { label: "Watch", value: watch.phase },
          { label: "Buds", value: buds.phase },
          { label: "Buds client", value: budsPhase ?? "--" },
          { label: "Firmware", value: firmware || "--" },
        ]}
      />
      <Section title="Test switches">
        <SwitchRow
          title="Authenticate buds on timeout"
          subtitle="authOnTimeout. Used on the next buds connection."
          value={authOnTimeout}
          onChange={(budsAuthOnTimeout) => update({ budsAuthOnTimeout })}
        />
      </Section>
      {adverts.length > 0 && (
        <>
          <SectionTitle>Buds adverts</SectionTitle>
          <Text variant="label" tone="muted">
            Time, signal, then the raw bytes. Bytes 2, 4, 8 to 10 and 17 are unknown: compare them
            in different states to learn what they mean.
          </Text>
          <Card style={{ gap: space.xs }}>
            {adverts.map((line) => (
              <Text key={line} selectable variant="caption" tone="muted" mono>
                {line}
              </Text>
            ))}
          </Card>
        </>
      )}
      <SectionTitle>Wire log</SectionTitle>
      <View style={{ flexDirection: "row", gap: space.md }}>
        <View style={{ flex: 1 }}>
          <Button label="Export" onPress={() => void save()} />
        </View>
        <View style={{ flex: 1 }}>
          <Button label="Clear" variant="secondary" onPress={() => void clear()} />
        </View>
      </View>
      {entries.length === 0 ? (
        <EmptyState icon={Bug} title="Log is empty" message="Connect a device to record traffic." />
      ) : (
        <Card style={{ gap: space.xs }}>
          {entries.map((entry, index) => (
            <Text key={`${entry.at}-${index}`} selectable variant="caption" tone="muted" mono>
              {formatWireEntry(entry)}
            </Text>
          ))}
        </Card>
      )}
    </Screen>
  );
}
