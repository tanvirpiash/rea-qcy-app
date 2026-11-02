import { Image } from "expo-image";
import { useRouter } from "expo-router";
import { View } from "react-native";

import { budsImages } from "@/cloud/products";
import {
  Button,
  Card,
  ConnectionDot,
  HeroAnchor,
  SegmentedControl,
  Text,
  useHeroSource,
} from "@/components";
import { useDeviceLink } from "@/features/devices/DeviceLink";
import { resolveAncSelection } from "@/protocols/buds/panel";
import { space } from "@/theme";

import { useAncComposite } from "./components/AncControl";
import { BudBatteries } from "./components/BudBatteries";
import { setAnc } from "./controls";
import { ancStateOf, ancTabs } from "./panelView";
import { useBuds } from "./useBuds";

/** Three segments share a card here, and the hub's full wording does not fit. */
const SHORT_LABEL: Record<string, string> = { noiseCanceling: "Noise cancel" };

function AncModes() {
  const { view } = useBuds();
  const composite = useAncComposite();
  const anc = view.anc;
  if (!anc) return null;
  const tabs = ancTabs(anc);
  const mode = composite === null ? null : resolveAncSelection(anc, ancStateOf(composite)).mode;
  return (
    // Claims the touch, so choosing a mode does not also open the buds behind it.
    <View onStartShouldSetResponder={() => true}>
      <SegmentedControl
        options={tabs.map(({ id, label }) => ({ value: id, label: SHORT_LABEL[id] ?? label }))}
        value={tabs.find((tab) => tab.mode === mode)?.id ?? ""}
        onChange={(id) => {
          const next = tabs.find((tab) => tab.id === id);
          if (next) setAnc(next.mode.defaultCmd);
        }}
      />
    </View>
  );
}

/**
 * The buds on Today, shown whenever they are bound, and the only place Today says anything about
 * them. Scenes and strength live in the control centre.
 */
export function TodayBudsCard({ onLongPress }: { onLongPress(): void }) {
  const router = useRouter();
  const buds = useBuds();
  const { bound, phase, connected, snapshot } = buds;
  const link = useDeviceLink("buds");
  const hero = useHeroSource("device:buds");
  const image = budsImages(bound?.colorIndex ?? null).icon;
  const open = () =>
    hero.fly(
      // The destination shows the buds dimmed while offline, so the flight must match.
      <Image
        source={image}
        style={{ width: "100%", height: "100%", opacity: connected ? 1 : 0.6 }}
        contentFit="contain"
      />,
      () => router.push("/buds"),
    );
  return (
    <Card onPress={open} onLongPress={onLongPress} style={{ gap: space.md }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
        <HeroAnchor source={hero}>
          <Image
            source={image}
            accessibilityLabel={bound?.productName}
            style={{ width: 64, height: 64, opacity: connected ? 1 : 0.6 }}
            contentFit="contain"
          />
        </HeroAnchor>
        <View style={{ flex: 1, gap: space.xs, alignItems: "flex-start" }}>
          <Text variant="heading" numberOfLines={1}>
            {snapshot?.name || bound?.name || "Buds"}
          </Text>
          <ConnectionDot phase={phase} label={link.ready ? undefined : link.short} />
        </View>
      </View>
      <BudBatteries buds={buds} />
      {connected && <AncModes />}
      {!connected && link.action && (
        <Button label={link.actionLabel} variant="secondary" onPress={link.act} />
      )}
    </Card>
  );
}
