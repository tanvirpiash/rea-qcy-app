import { Bug, RefreshCw } from "lucide-react-native";
import { useEffect, useEffectEvent, useState } from "react";
import { View } from "react-native";

import { budsNearby } from "../../../modules/qcy-native";
import { exportWireLogToFolder, wireLog } from "@/ble/wireLogInstance";
import { formatWireEntry } from "@/ble/wireLog";
import { getDeviceManager } from "@/devices";
import { hex } from "@/lib/bytes";
import { withBusy } from "@/lib/withBusy";
import {
  Button,
  Card,
  confirm,
  EmptyState,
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

const SHOWN = 60;

/** AI ANC's QCY ids in the vendor app: 84 current setting, 85 default configs, 86 saved configs. */
const AI_ANC_IDS = [
  { id: 84, label: "84 current setting" },
  { id: 85, label: "85 default configs" },
  { id: 86, label: "86 saved configs" },
];

/**
 * Asks the buds whether they know AI ANC. The server panel for 32882 has no AI ANC row, but only
 * the firmware can say for sure. Reads only: nothing on the buds changes.
 */
function AiAncProbe() {
  const budsPhase = useBudsStore((s) => s.snapshot?.phase);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<string[]>([]);
  const probe = () =>
    withBusy(setBusy, async () => {
      const buds = (await getDeviceManager()).buds;
      if (!buds) {
        toast("Connect the buds first");
        return;
      }
      const lines: string[] = [];
      for (const { id, label } of AI_ANC_IDS) {
        const answer = await buds.probe(id).then(
          (data) => (data.length === 0 ? "answered, empty" : `answered: ${hex(data)}`),
          (error: unknown) =>
            `no answer (${error instanceof Error ? error.message : String(error)})`,
        );
        lines.push(`${label}: ${answer}`);
        setResults([...lines]);
      }
    });
  return (
    <Section title="AI ANC probe">
      <Text variant="label" tone="muted">
        Reads AI ANC ids 84 to 86 from the buds. Reads only, nothing changes. Answers with data mean
        the firmware has AI ANC.
      </Text>
      <Button
        label="Ask buds about AI ANC"
        busy={busy}
        disabled={budsPhase !== "ready"}
        onPress={() => void probe()}
      />
      {results.map((line) => (
        <Text key={line} selectable variant="caption" tone="muted" mono>
          {line}
        </Text>
      ))}
    </Section>
  );
}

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
    budsNearby.advertLog().then(setAdverts, () => setAdverts([]));
  };
  const onOpen = useEffectEvent(readAdverts);
  useEffect(() => onOpen(), []);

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
    try {
      await wireLog.clear();
    } catch {
      toast("Wire log not cleared");
    }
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
      <AiAncProbe />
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
