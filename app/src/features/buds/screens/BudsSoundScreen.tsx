import { useRouter } from "expo-router";
import { BellRing, SlidersHorizontal } from "lucide-react-native";

import {
  Card,
  EmptyState,
  ListRow,
  Screen,
  Skeleton,
  Text,
  Section,
  OptionSheet,
} from "@/components";
import { DeviceNotice, LastKnownTag } from "@/features/devices/DeviceLink";
import { radius, space } from "@/theme";

import { BalanceCard } from "../components/BalanceCard";
import { Interactive, OFFLINE_CONTROLS_NOTE, useLiveSheet } from "../components/common";
import { EqGraph } from "../components/EqGraph";
import { EqPresetChips } from "../components/EqPresetChips";
import { applyCustomEq, CONTROL, readEqSelection, setToneVolume, useBudsValue } from "../controls";
import { gainsForSelection } from "../eqMath";
import { useBudsPrefs } from "../prefs";
import { cleanOptionLabel } from "../text";
import { useBuds } from "../useBuds";

type Buds = ReturnType<typeof useBuds>;

function EqCard({ buds, onOpen }: { buds: Buds; onOpen(): void }) {
  const eq = buds.view.eq!;
  const saved = useBudsPrefs((state) => state.savedEq);
  const lastCustom = useBudsPrefs((state) => state.lastCustomGains);
  const selection = useBudsValue(CONTROL.eq, (s) => readEqSelection(s, eq));
  const gains = gainsForSelection(selection, eq, lastCustom);
  return (
    <Card style={{ gap: space.md }}>
      <Text variant="heading">{eq.name}</Text>
      <EqPresetChips
        eq={eq}
        selection={selection}
        saved={saved}
        onCustom={() => {
          applyCustomEq(gainsForSelection(null, eq, lastCustom));
          onOpen();
        }}
      />
      <Card
        raised
        onPress={onOpen}
        style={{ padding: space.sm, gap: space.xs, borderRadius: radius.inner }}
      >
        <EqGraph eq={eq} gains={gains} height={96} />
        <Text variant="label" tone="muted" style={{ textAlign: "center" }}>
          Edit the curve
        </Text>
      </Card>
    </Card>
  );
}

export function BudsSoundScreen() {
  const router = useRouter();
  const buds = useBuds();
  const { view, connected, loaded, bound, missingBud } = buds;
  const { eq, balance, beepVolume } = view;
  const [sheet, setSheet] = useLiveSheet<"beep">(connected);
  const volume = useBudsValue(CONTROL.toneVolume, (s) => s?.toneVolume ?? null);
  if (!loaded) {
    return (
      <Screen title="Sound" back>
        <Skeleton height={320} rounded={radius.card} />
      </Screen>
    );
  }
  if (!bound) return null;
  if (!eq && !balance && !beepVolume) {
    return (
      <Screen title="Sound" back>
        <EmptyState icon={SlidersHorizontal} title="These buds have no sound settings" />
      </Screen>
    );
  }
  const beep = beepVolume?.options.find((option) => option.value === volume);
  return (
    <Screen title="Sound" back>
      <DeviceNotice kind="buds" note={OFFLINE_CONTROLS_NOTE} />
      {!connected && <LastKnownTag />}
      <Interactive enabled={connected}>
        {eq && <EqCard buds={buds} onOpen={() => router.push("/buds/eq")} />}
        {balance && <BalanceCard balance={balance} missingBud={missingBud} />}
        {beepVolume && (
          <Section>
            <ListRow
              icon={BellRing}
              title={beepVolume.name}
              value={beep ? cleanOptionLabel(beep.name) : undefined}
              onPress={() => setSheet("beep")}
            />
          </Section>
        )}
      </Interactive>
      {beepVolume && (
        <OptionSheet
          visible={sheet === "beep"}
          title={beepVolume.name}
          options={beepVolume.options.map((o) => ({
            value: String(o.value),
            label: cleanOptionLabel(o.name),
          }))}
          value={volume === null ? null : String(volume)}
          onSelect={(id) => setToneVolume(Number(id))}
          onClose={() => setSheet(null)}
        />
      )}
    </Screen>
  );
}
