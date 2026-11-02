import { useState } from "react";
import { View } from "react-native";

import { Button, Screen, SegmentedControl, SwitchRow, Text, toast, Section } from "@/components";
import { useToday } from "@/features/health/hooks";
import { readBundle, saveBundle } from "@/features/me/exportRun";
import { type ExportFormat, type ExportTable, rowCount } from "@/features/me/model/exportData";
import { addDays } from "@/health";
import { haptic } from "@/lib/haptics";
import { withBusy } from "@/lib/withBusy";
import { space } from "@/theme";

const TABLES: { key: ExportTable; title: string }[] = [
  { key: "steps", title: "Steps" },
  { key: "heartRate", title: "Heart rate" },
  { key: "sleep", title: "Sleep" },
  { key: "oxygen", title: "Blood oxygen" },
  { key: "stress", title: "Stress" },
  { key: "weight", title: "Weight" },
];

const FORMATS = [
  { value: "json", label: "JSON" },
  { value: "csv", label: "CSV" },
] as const;

const RANGES = [
  { value: "30", label: "30 days" },
  { value: "365", label: "1 year" },
  { value: "all", label: "Everything" },
] as const;

const savedText = (written: number) => (written === 1 ? "File saved" : `${written} files saved`);

export default function ExportData() {
  const today = useToday();
  const [format, setFormat] = useState<ExportFormat>("json");
  const [range, setRange] = useState<"30" | "365" | "all">("all");
  const [chosen, setChosen] = useState<ExportTable[]>(TABLES.map((t) => t.key));
  const [busy, setBusy] = useState(false);

  const run = () =>
    withBusy(setBusy, async () => {
      const from = range === "all" ? null : addDays(today, -Number(range));
      try {
        const bundle = await readBundle(chosen, from, today);
        if (rowCount(bundle) === 0) {
          toast("Nothing to export yet");
          return;
        }
        const written = await saveBundle(bundle, format);
        haptic.success();
        toast(savedText(written));
      } catch {
        // Dismissing the folder picker lands here too.
        toast("Nothing saved");
      }
    });

  return (
    <Screen title="Export your data" back>
      <Text tone="muted">
        Saves your data to a folder you pick. Nothing leaves this phone unless you move the file.
      </Text>
      <SegmentedControl options={FORMATS} value={format} onChange={(next) => setFormat(next)} />
      <SegmentedControl options={RANGES} value={range} onChange={(next) => setRange(next)} />
      {format === "csv" && (
        <Text variant="label" tone="muted">
          CSV writes one file per data type.
        </Text>
      )}
      <Section title="Include">
        {TABLES.map((table) => (
          <SwitchRow
            key={table.key}
            title={table.title}
            value={chosen.includes(table.key)}
            onChange={(on) =>
              setChosen(on ? [...chosen, table.key] : chosen.filter((key) => key !== table.key))
            }
          />
        ))}
      </Section>
      <View style={{ marginTop: space.sm }}>
        <Button
          label="Choose folder and save"
          busy={busy}
          disabled={chosen.length === 0}
          onPress={() => void run()}
        />
      </View>
    </Screen>
  );
}
