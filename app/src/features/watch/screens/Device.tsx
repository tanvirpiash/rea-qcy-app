import { useRouter } from "expo-router";
import { Image } from "expo-image";
import { Unlink, Undo2 } from "lucide-react-native";
import { useState } from "react";
import { View } from "react-native";

import { useWatchFirmware, WATCH_IMAGE, watchFirmwareLabel } from "../../../cloud";
import { Button, confirm, ListRow, Screen, Section, toast } from "../../../components";
import { PRODUCTS } from "../../../data/products";
import { getDeviceManager } from "../../../devices";
import { haptic } from "../../../lib/haptics";
import { withBusy } from "../../../lib/withBusy";
import { withTimeout } from "../../../lib/withTimeout";
import { useDeviceStore, useWatchStore } from "../../../store";
import { firmwareCheck, firmwareCopy } from "../../buds/firmwareStatus";
import { FirmwareCard, type FirmwareCheck } from "../../devices/FirmwareCard";
import { LAST_KNOWN } from "../../devices/linkState";
import { useWatchOnline, withWatch } from "../session";
import { ConnectionBanner } from "../ui";

const UNBIND_DEADLINE_MS = 30_000;

function Row({ label, value }: { label: string; value: string }) {
  return <ListRow title={label} value={value} />;
}

function FirmwareStatus({ version }: { version: string }) {
  const { data, isPending, fetchStatus } = useWatchFirmware(version, PRODUCTS.watch.title);
  const check: FirmwareCheck = firmwareCheck(version, {
    isPending,
    fetchStatus,
    verdict: data?.verdict,
  });
  return (
    <FirmwareCard
      label="Firmware status"
      check={check}
      {...firmwareCopy(check, watchFirmwareLabel(data?.latest ?? ""))}
      remarks={data?.remarks ?? ""}
    />
  );
}

export function Device() {
  const router = useRouter();
  const online = useWatchOnline();
  const bound = useDeviceStore((s) => s.watch.bound);
  const info = useWatchStore((s) => s.deviceInfo);
  const stored = useWatchStore((s) => s.firmwareVersion);
  const [busy, setBusy] = useState(false);
  const version = stored || (bound?.firmwareVersion ?? "");

  const reset = async () => {
    const yes = await confirm({
      title: "Factory reset the watch?",
      message:
        "This erases everything on the watch, including its health data, faces and alarms. It restarts and reconnects by itself.",
      confirmLabel: "Reset watch",
      destructive: true,
    });
    if (!yes) return;
    setBusy(true);
    const done = await withWatch("Could not reset the watch", async (c) => {
      await c.resetFactory();
      return true;
    });
    setBusy(false);
    if (done) {
      haptic.success();
      toast("The watch is resetting");
    }
  };

  const unbind = async () => {
    const yes = await confirm({
      title: "Remove this watch?",
      message:
        "It leaves this app. Your health history stays on this phone. The watch keeps its data until you factory reset it.",
      confirmLabel: "Remove",
      destructive: true,
    });
    if (!yes) return;
    await withBusy(setBusy, async () => {
      try {
        await withTimeout(
          getDeviceManager().then((manager) => manager.unbind("watch")),
          UNBIND_DEADLINE_MS,
        );
        haptic.success();
        router.dismissTo("/devices");
      } catch {
        toast("Could not remove the watch. Try again.");
      }
    });
  };

  return (
    <Screen title="Device info" back>
      <View style={{ alignItems: "center" }}>
        <Image source={WATCH_IMAGE} style={{ width: 132, height: 132 }} contentFit="contain" />
      </View>
      <ConnectionBanner offlineNote="Showing what the app last read from the watch." />
      <Section title={online ? undefined : LAST_KNOWN}>
        <Row label="Product ID" value={String(PRODUCTS.watch.vendorId)} />
        <Row label="Model" value={PRODUCTS.watch.subTitle} />
        <Row label="Product name" value={PRODUCTS.watch.title} />
        <Row label="Manufacturer" value="QCY" />
        <Row label="MAC address" value={info?.address ?? bound?.deviceId ?? "--"} />
        <Row label="Firmware version" value={watchFirmwareLabel(version) || "--"} />
      </Section>
      <FirmwareStatus version={version} />
      <Section title="Danger zone">
        <ListRow
          icon={Undo2}
          title="Factory reset"
          destructive
          onPress={online && !busy ? () => void reset() : undefined}
          subtitle={online ? undefined : "Needs the watch to be connected"}
        />
        <ListRow
          icon={Unlink}
          title="Remove from this app"
          destructive
          onPress={busy ? undefined : () => void unbind()}
        />
      </Section>
      {busy && <Button label="Working" busy onPress={() => {}} variant="secondary" />}
    </Screen>
  );
}
