import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { View } from "react-native";

import {
  Button,
  Card,
  ErrorScreen,
  ListRow,
  Screen,
  SwitchRow,
  Text,
  toast,
  Section,
  SectionTitle,
} from "@/components";
import { useMenstrualCycle } from "@/db/hooks";
import { requireCycle } from "@/features/health/CycleGate";
import { saveCycle } from "@/features/health/cycleSync";
import { useToday } from "@/features/health/hooks";
import {
  CYCLE_RANGE,
  type CycleDraft,
  type CycleProblem,
  DEFAULT_DRAFT,
  PERIOD_RANGE,
  validateCycle,
} from "@/features/health/model/cycle";
import { dayLabel } from "@/features/health/model/format";
import { DateSheet, Stepper, useOpen } from "@/features/health/ui";
import { goBack } from "@/lib/goBack";
import { haptic } from "@/lib/haptics";
import { space } from "@/theme";

export const ErrorBoundary = ErrorScreen;

const PROBLEM: Record<CycleProblem, string> = {
  period: `Period length must be ${PERIOD_RANGE.min} to ${PERIOD_RANGE.max} days.`,
  cycle: `Cycle length must be ${CYCLE_RANGE.min} to ${CYCLE_RANGE.max} days.`,
  future: "Your last period cannot start in the future.",
  overlap: "A period must be shorter than its cycle.",
};

const days = (n: number) => `${n} days`;

function CycleEdit() {
  const router = useRouter();
  const today = useToday();
  const saved = useMenstrualCycle();
  const [draft, setDraft] = useState<CycleDraft>(() => DEFAULT_DRAFT(today));
  const [reminder, setReminder] = useState(true);
  const [busy, setBusy] = useState(false);
  const picker = useOpen();

  useEffect(() => {
    if (saved) {
      setDraft({
        periodDays: saved.periodDays,
        cycleDays: saved.cycleDays,
        startCalendar: saved.startCalendar,
      });
      setReminder(saved.reminder);
    }
  }, [saved]);

  const problem = validateCycle(draft, today);

  const save = async () => {
    setBusy(true);
    try {
      const synced = await saveCycle({ ...draft, reminder });
      haptic.success();
      toast(synced ? "Saved and synced to your watch" : "Saved. It syncs when your watch connects");
      if (saved === null) router.replace("/metric/cycle");
      else goBack(router);
    } catch {
      toast("Could not save");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen title="Cycle settings" back>
      {saved === null && (
        <Text tone="muted">No record yet. Fill this in to start predictions.</Text>
      )}
      <SectionTitle>Period length</SectionTitle>
      <Card>
        <Stepper
          label="Period length"
          value={draft.periodDays}
          min={PERIOD_RANGE.min}
          max={PERIOD_RANGE.max}
          format={days}
          onChange={(periodDays) => setDraft({ ...draft, periodDays })}
        />
      </Card>
      <SectionTitle>Time between periods</SectionTitle>
      <Card>
        <Stepper
          label="Cycle length"
          value={draft.cycleDays}
          min={CYCLE_RANGE.min}
          max={CYCLE_RANGE.max}
          format={days}
          onChange={(cycleDays) => setDraft({ ...draft, cycleDays })}
        />
      </Card>
      <Section>
        <ListRow
          title="Last period started"
          value={dayLabel(draft.startCalendar)}
          onPress={picker.show}
        />
        <SwitchRow
          title="Reminders on your watch"
          subtitle="When a period is due"
          value={reminder}
          onChange={setReminder}
        />
      </Section>
      {problem && <Text tone="danger">{PROBLEM[problem]}</Text>}
      <View style={{ marginTop: space.sm }}>
        <Button label="Save" busy={busy} disabled={problem !== null} onPress={() => void save()} />
      </View>
      <DateSheet
        visible={picker.open}
        title="Last period started"
        value={draft.startCalendar}
        max={today}
        onPick={(startCalendar) => setDraft({ ...draft, startCalendar })}
        onClose={picker.hide}
      />
    </Screen>
  );
}

export default requireCycle(CycleEdit);
