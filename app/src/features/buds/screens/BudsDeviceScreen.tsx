import { Image } from "expo-image";
import { useRouter } from "expo-router";
import { Check, Pencil, Smartphone, Unlink } from "lucide-react-native";
import { useEffect, useState } from "react";
import { ScrollView, View } from "react-native";

import { budsImages, BUDS_ID, PRODUCTS, useBudsFirmware } from "@/cloud";
import {
  confirm,
  ListRow,
  Screen,
  Sheet,
  Skeleton,
  SwitchRow,
  Text,
  toast,
  toastOnFailure,
  Section,
  SectionTitle,
} from "@/components";
import { ScalePressable } from "@/components/Pressable";
import { DeviceNotice } from "@/features/devices/DeviceLink";
import { FirmwareCard, type FirmwareCheck } from "@/features/devices/FirmwareCard";
import { getDeviceManager } from "@/devices";
import { haptic } from "@/lib/haptics";
import { withTimeout } from "@/lib/withTimeout";
import type { PanelActionItem } from "@/protocols/buds/panel";
import { useSettingsStore } from "@/store";
import { ICON_STROKE, iconSize, radius, space, useTheme } from "@/theme";

import { Interactive, useLiveSheet } from "../components/common";
import { PairingCard } from "../components/pairing";
import { RenameSheet } from "../components/PowerSheets";
import {
  CONTROL,
  readPairedPhones,
  runBudsAction,
  setProductColor,
  useBudsValue,
} from "../controls";
import { firmwareCheck, firmwareCopy } from "../firmwareStatus";
import { cleanInfoText } from "../text";
import { useBuds } from "../useBuds";

type Buds = ReturnType<typeof useBuds>;

const UNBIND_DEADLINE_MS = 30_000;

const COLOR_NAMES: Record<string, string> = { DarkGreen: "Dark green" };
const colorName = (name: string) => COLOR_NAMES[name] ?? name;

function ColorSheet({
  visible,
  selected,
  onClose,
}: {
  visible: boolean;
  selected: number;
  onClose(): void;
}) {
  const { colors } = useTheme();
  return (
    <Sheet visible={visible} onClose={onClose} title="Product colour">
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <View style={{ flexDirection: "row", gap: space.md, paddingBottom: space.sm }}>
          {PRODUCTS.buds.colors.map((color, index) => (
            <ScalePressable
              key={color.name}
              accessibilityRole="radio"
              accessibilityLabel={colorName(color.name)}
              accessibilityState={{ checked: index === selected }}
              onPress={() => {
                haptic.select();
                toastOnFailure(setProductColor(index), "Could not save the colour");
                onClose();
              }}
              style={{
                width: 112,
                padding: space.sm,
                alignItems: "center",
                gap: space.xs,
                borderRadius: radius.inner,
                backgroundColor: colors.surfaceRaised,
              }}
            >
              <Image
                source={budsImages(index).icon}
                style={{ width: 88, height: 88 }}
                contentFit="contain"
              />
              <View style={{ flexDirection: "row", alignItems: "center", gap: space.xs }}>
                {index === selected && (
                  <Check size={iconSize.xs} color={colors.accent} strokeWidth={ICON_STROKE} />
                )}
                <Text variant="label">{colorName(color.name)}</Text>
              </View>
            </ScalePressable>
          ))}
        </View>
      </ScrollView>
    </Sheet>
  );
}

function InfoCard({ buds }: { buds: Buds }) {
  const { bound, snapshot, firmware } = buds;
  const [picking, setPicking] = useState(false);
  const index = bound?.colorIndex ?? 0;
  const color = PRODUCTS.buds.colors[index];
  const right = snapshot?.firmware?.right;
  const canPick = PRODUCTS.buds.colors.length > 1;
  return (
    <Section>
      <ListRow title="Product ID" value={String(bound?.modelId ?? BUDS_ID)} />
      <ListRow title="Model" value={snapshot?.name || bound?.name} />
      <ListRow title="Manufacturer" value="QCY" />
      <ListRow title="MAC address" value={bound?.classicMac ?? "--"} />
      {firmware !== "" && firmware !== "0.0.0" && (
        <ListRow title="Firmware version" value={`V${firmware}`} />
      )}
      {right && right !== firmware && <ListRow title="Right bud firmware" value={`V${right}`} />}
      {canPick && (
        <ListRow
          title="Product colour"
          value={color ? colorName(color.name) : undefined}
          onPress={() => setPicking(true)}
        />
      )}
      <ColorSheet visible={picking} selected={index} onClose={() => setPicking(false)} />
    </Section>
  );
}

/** Sends straight to the buds, which also need both sides in for it. */
function RenameCard({ buds }: { buds: Buds }) {
  const rename = buds.view.rename;
  const [sheet, setSheet] = useLiveSheet<"rename">(buds.connected);
  const name = useBudsValue(CONTROL.name, (s) => s?.name ?? null) ?? buds.bound?.name ?? "";
  if (!rename || buds.missingBud) return null;
  return (
    <>
      <Interactive enabled={buds.connected} reason="Renaming needs the buds to be connected.">
        <Section>
          <ListRow
            icon={Pencil}
            title={rename.name}
            value={name}
            onPress={() => setSheet("rename")}
          />
        </Section>
      </Interactive>
      <RenameSheet
        layout={rename}
        current={name}
        visible={sheet === "rename"}
        onClose={() => setSheet(null)}
      />
    </>
  );
}

/** Phone side, so it works with the buds away. */
function WakeNotificationCard() {
  const enabled = useSettingsStore((s) => s.budsReadyNotify);
  const update = useSettingsStore((s) => s.update);
  return (
    <Section>
      <SwitchRow
        title="Battery notification when buds wake"
        subtitle="Shows battery levels when the buds start up"
        value={enabled}
        onChange={(value) => update({ budsReadyNotify: value })}
      />
    </Section>
  );
}

function Firmware({ current, title }: { current: string; title: string }) {
  const query = useBudsFirmware(current);
  const check: FirmwareCheck = firmwareCheck(current, {
    isPending: query.isPending,
    fetchStatus: query.fetchStatus,
    verdict: query.data?.verdict,
  });
  return (
    <FirmwareCard
      label={title}
      check={check}
      {...firmwareCopy(check, query.data?.latest ?? "")}
      remarks={cleanInfoText(query.data?.remarks ?? "")}
    />
  );
}

/** Not in this panel, and firmware may not answer, so any failure hides the section. */
function PairedPhones({ buds }: { buds: Buds }) {
  const [failed, setFailed] = useState(false);
  const { connected } = buds;
  useEffect(() => {
    if (!connected) return;
    let active = true;
    readPairedPhones()
      .then(() => active && setFailed(false))
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
    };
  }, [connected]);
  const phones = buds.snapshot?.pairedPhones?.phones ?? [];
  if (failed || phones.length === 0) return null;
  return (
    <>
      <SectionTitle>{connected ? "Paired phones" : "Paired phones, last known"}</SectionTitle>
      <Section>
        {phones.map((phone) => (
          <ListRow
            key={phone.mac}
            icon={Smartphone}
            title={phone.name || phone.mac}
            value={phone.connected ? "Connected" : "Not connected"}
          />
        ))}
      </Section>
    </>
  );
}

const AFTER_ACTION: Record<NonNullable<PanelActionItem["action"]>, string> = {
  restoreDefaults: "Defaults restored",
  clearPairing: "Pairing records deleted. Forget the buds in Bluetooth settings too.",
  factoryReset: "Factory reset sent. Forget the buds in Bluetooth settings too.",
};

function ActionsCard({ buds }: { buds: Buds }) {
  const run = async (item: PanelActionItem) => {
    if (buds.missingBud) {
      toast("Put both buds in, this needs the two of them");
      return;
    }
    const accepted = await confirm({
      title: item.title,
      message: item.msg.replace(/ *\n */g, " "),
      confirmLabel: item.title,
      destructive: true,
    });
    if (!accepted) return;
    try {
      // The buds may drop the link instead of answering, which still counts as done.
      await runBudsAction(item);
      haptic.success();
      if (item.action) toast(AFTER_ACTION[item.action]);
    } catch {
      haptic.warning();
      toast("The buds did not take that. Try again when they are connected.");
    }
  };
  if (buds.view.actions.length === 0) return null;
  return (
    <Section>
      {buds.view.actions.map((item) => (
        <ListRow key={item.cmd} title={item.title} destructive onPress={() => void run(item)} />
      ))}
    </Section>
  );
}

export function BudsDeviceScreen() {
  const router = useRouter();
  const buds = useBuds();
  const { bound, connected, firmware, view, loaded } = buds;
  const forget = async () => {
    const accepted = await confirm({
      title: "Remove these buds?",
      message: "They leave this app. Paired Bluetooth stays on the phone.",
      confirmLabel: "Remove",
      destructive: true,
    });
    if (!accepted) return;
    try {
      await withTimeout(
        getDeviceManager().then((manager) => manager.unbind("buds")),
        UNBIND_DEADLINE_MS,
      );
      if (router.canDismiss()) router.dismissAll();
    } catch {
      toast("Could not remove the buds. Try again.");
    }
  };
  if (!loaded) {
    return (
      <Screen title="Device" back>
        <Skeleton height={320} rounded={radius.card} />
      </Screen>
    );
  }
  if (!bound) return null;
  return (
    <Screen title="Device" back>
      <DeviceNotice kind="buds" note="Showing what the app last read from the buds." />
      <InfoCard buds={buds} />
      <RenameCard buds={buds} />
      {view.firmware && <Firmware current={firmware} title={view.firmware.title} />}
      <WakeNotificationCard />
      <SectionTitle>Audio connection</SectionTitle>
      <PairingCard address={bound.classicMac} />
      <PairedPhones buds={buds} />
      <SectionTitle>Danger zone</SectionTitle>
      <Interactive enabled={connected} reason="These need the buds to be connected.">
        <ActionsCard buds={buds} />
      </Interactive>
      <Section>
        <ListRow
          icon={Unlink}
          title="Remove from this app"
          destructive
          onPress={() => void forget()}
        />
      </Section>
    </Screen>
  );
}
