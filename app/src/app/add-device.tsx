import { Image } from "expo-image";
import { useRouter } from "expo-router";
import { BluetoothOff, Radar, SearchX } from "lucide-react-native";
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";

import { budsImages, WATCH_IMAGE } from "@/cloud/products";
import { Button, Card, ConnectionDot, EmptyState, Screen, Text, toast } from "@/components";
import { getDeviceManager } from "@/devices";
import { bindErrorText } from "@/features/devices/bindErrors";
import { openAppInfo, openBluetooth } from "@/features/me/permissionActions";
import { goBack } from "@/lib/goBack";
import { useBlePermission } from "@/permissions";
import { type FoundDevice, useDeviceStore } from "@/store";
import { space } from "@/theme";

/** A scan is a low-latency radio burst: it stops by itself and offers to run again. */
const SCAN_MS = 45_000;

async function bindDevice(device: FoundDevice) {
  const manager = await getDeviceManager();
  if (device.kind === "watch") await manager.bindWatch(device);
  else await manager.bindBuds(device);
}

const scan = (run: "startScan" | "stopScan") => {
  getDeviceManager()
    .then((manager) => manager[run]())
    .catch(() => toast("Could not reach Bluetooth"));
};

export default function AddDevice() {
  const router = useRouter();
  const found = useDeviceStore((s) => s.found);
  const scanning = useDeviceStore((s) => s.scanning);
  const bluetooth = useDeviceStore((s) => s.bluetooth);
  const watchBound = useDeviceStore((s) => s.watch.bound !== null);
  const budsBound = useDeviceStore((s) => s.buds.bound !== null);
  const watchPhase = useDeviceStore((s) => s.watch.phase);
  const { granted, refused, request } = useBlePermission();
  const [binding, setBinding] = useState<FoundDevice | null>(null);
  const [round, setRound] = useState(0);
  const [timedOut, setTimedOut] = useState(false);
  const left = useRef(false);
  /** A ref: a second tap lands before the first has re-rendered this list away. */
  const bindingNow = useRef(false);
  const asked = useRef(false);
  const ready = granted === true && bluetooth === "on";

  // First use of Bluetooth: this is where the prompt makes sense.
  useEffect(() => {
    if (granted === false && !asked.current) {
      asked.current = true;
      void request();
    }
  }, [granted, request]);

  useEffect(() => {
    if (!ready || binding) return;
    setTimedOut(false);
    scan("startScan");
    const timer = setTimeout(() => {
      scan("stopScan");
      setTimedOut(true);
    }, SCAN_MS);
    return () => {
      clearTimeout(timer);
      scan("stopScan");
    };
  }, [ready, binding, round]);

  useEffect(() => {
    left.current = false;
    return () => {
      left.current = true;
    };
  }, []);

  const bind = async (device: FoundDevice) => {
    if (bindingNow.current) return;
    bindingNow.current = true;
    setBinding(device);
    await bindDevice(device)
      .then(() => {
        if (!left.current) goBack(router);
      })
      .catch((error: unknown) => {
        toast(bindErrorText(error));
        if (!left.current) setBinding(null);
      })
      .finally(() => {
        bindingNow.current = false;
      });
  };

  // A device of a kind that is already bound cannot be bound again.
  const offered = found.filter((d) => !(d.kind === "watch" ? watchBound : budsBound));

  if (granted === false) {
    return (
      <Screen title="Add a device" back>
        <EmptyState
          icon={Radar}
          title="Allow Nearby devices"
          message={
            refused
              ? "Turn on Nearby devices in app info, then come back. The app never uses your location."
              : "The app needs it to find and connect to your watch and earbuds. It never uses your location."
          }
          actionLabel={refused ? "Open app info" : "Allow"}
          onAction={() =>
            void (refused ? openAppInfo() : request()).catch(() => toast("Could not open settings"))
          }
        />
      </Screen>
    );
  }
  if (bluetooth !== "on") {
    return (
      <Screen title="Add a device" back>
        <EmptyState
          icon={BluetoothOff}
          title="Bluetooth is off"
          message="Turn it on to find your devices."
          actionLabel="Open Bluetooth settings"
          onAction={() => void openBluetooth().catch(() => toast("Could not open settings"))}
        />
      </Screen>
    );
  }
  if (binding) {
    const confirming = binding.kind === "watch" && watchPhase === "awaitingConfirm";
    return (
      <Screen title="Add a device" back>
        <Card style={{ gap: space.md }}>
          <Text variant="heading">{binding.name}</Text>
          {binding.kind === "watch" && <ConnectionDot phase={watchPhase} />}
          <Text tone="muted">
            {confirming
              ? "Your watch is asking to pair. Tap the tick on the watch."
              : "Connecting. Keep the device close, and close the QCY app if it is open."}
          </Text>
        </Card>
      </Screen>
    );
  }
  return (
    <Screen title="Add a device" back>
      {offered.length === 0 &&
        (timedOut ? (
          <EmptyState
            icon={SearchX}
            title="Nothing found"
            message="Close the QCY app if it is open, then wake the watch or open the earbud case. A device connected to the QCY app does not show up here."
            actionLabel="Search again"
            onAction={() => setRound(round + 1)}
          />
        ) : (
          <EmptyState
            icon={Radar}
            title={scanning ? "Searching" : "Getting ready"}
            message="Keep your device on and close to the phone."
          />
        ))}
      {offered.map((device) => (
        <Card
          key={device.id}
          onPress={() => void bind(device)}
          style={{ flexDirection: "row", alignItems: "center", gap: space.lg }}
        >
          <Image
            source={device.kind === "watch" ? WATCH_IMAGE : budsImages(device.colorIndex).icon}
            style={{ width: 64, height: 64 }}
            contentFit="contain"
          />
          <View style={{ flex: 1 }}>
            <Text variant="heading">{device.name}</Text>
            <Text variant="label" tone="muted" numeric>
              {device.battery === null ? device.id : `${device.battery}%`}
            </Text>
          </View>
        </Card>
      ))}
      {offered.length > 0 && timedOut && (
        <Button label="Search again" variant="secondary" onPress={() => setRound(round + 1)} />
      )}
    </Screen>
  );
}
