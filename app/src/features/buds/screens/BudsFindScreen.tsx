import { Radar, TriangleAlert } from "lucide-react-native";
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";

import { Button, Card, Screen, Text } from "@/components";
import { DeviceGate } from "@/features/devices/DeviceLink";
import { haptic } from "@/lib/haptics";
import { classicBluetooth } from "../../../../modules/qcy-native";
import type { RingWay } from "@/protocols/buds/constants";
import { ICON_STROKE, iconSize, space, useTheme } from "@/theme";

import { startFindDevice, startFindTone, stopFindDevice, stopFindTone } from "../controls";
import {
  classifyFindFailure,
  failureAfterDrop,
  FIND_FAILURE_TEXT,
  FIND_SECONDS,
  isRingStopNotice,
  secondsLeft,
  startRing,
  type FindFailure,
} from "../findDevice";
import { useBuds } from "../useBuds";

const WAYS: { way: RingWay; label: string }[] = [
  { way: "both", label: "Play on both" },
  { way: "left", label: "Play on left" },
  { way: "right", label: "Play on right" },
];

const quietly = (work: Promise<unknown>) => void work.catch(() => undefined);

function useFindDevice(
  connected: boolean,
  notice: { type: number; op: number } | null,
  addresses: string[],
) {
  const [until, setUntil] = useState<number | null>(null);
  const [starting, setStarting] = useState<RingWay | null>(null);
  const [failure, setFailure] = useState<FindFailure | null>(null);
  const [now, setNow] = useState(Date.now());
  const ringing = until !== null;
  const seenNotice = useRef(notice);
  const mayRing = useRef(false);
  /** Changes when a start is overtaken: by the buds dropping, leaving, or Stop. */
  const attempt = useRef(0);
  const silence = () => {
    quietly(stopFindTone());
    quietly(stopFindDevice());
  };

  useEffect(() => {
    if (until === null) return;
    const tick = setInterval(() => {
      const time = Date.now();
      setNow(time);
      if (secondsLeft(until, time) === 0) {
        mayRing.current = false;
        setUntil(null);
      }
    }, 250);
    return () => clearInterval(tick);
  }, [until]);

  useEffect(() => {
    if (notice === seenNotice.current) return;
    seenNotice.current = notice;
    if (isRingStopNotice(notice)) {
      mayRing.current = false;
      setUntil(null);
    }
  }, [notice]);

  useEffect(() => {
    if (connected) return;
    const active = mayRing.current;
    mayRing.current = false;
    attempt.current++;
    if (active) quietly(stopFindTone());
    setFailure((current) => failureAfterDrop(active, current));
    setUntil(null);
    setStarting(null);
  }, [connected]);

  // Leaving the screen must not leave loud buds behind.
  useEffect(
    () => () => {
      attempt.current++;
      if (mayRing.current) silence();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs on leaving, `silence` is stable
    [],
  );

  const start = async (way: RingWay) => {
    const mine = ++attempt.current;
    const current = () => attempt.current === mine;
    setFailure(null);
    setStarting(way);
    mayRing.current = true;
    try {
      const outcome = await startRing({
        tone: () => startFindTone(way, addresses),
        device: () => startFindDevice(way),
        cancelled: () => !current(),
        stop: silence,
      });
      if (outcome === "cancelled") return;
      haptic.success();
      setNow(Date.now());
      setUntil(Date.now() + FIND_SECONDS * 1000);
    } catch (error) {
      if (!current()) return;
      const kind = classifyFindFailure(error);
      // A timeout may still have started the ring, so Stop stays meaningful for it.
      mayRing.current = kind === "noAnswer";
      haptic.warning();
      setFailure(kind);
    } finally {
      if (current()) setStarting(null);
    }
  };

  /** Whatever happens to the stop commands, the screen must come back. */
  const stop = () => {
    attempt.current++;
    mayRing.current = false;
    silence();
    setUntil(null);
    setStarting(null);
    setFailure(null);
    haptic.success();
  };

  return {
    start,
    stop,
    starting,
    failure,
    ringing,
    left: until === null ? 0 : secondsLeft(until, now),
  };
}

/** Plays a sound on the buds. Nothing about location belongs on this page. */
export function BudsFindScreen() {
  const { colors } = useTheme();
  const { bound, connected, snapshot } = useBuds();
  const addresses = [bound?.classicMac, bound?.otherMac].filter((mac) => mac != null);
  const find = useFindDevice(connected, snapshot?.findDevice ?? null, addresses);
  const battery = snapshot?.battery;
  if (!bound) return null;
  const busy = find.starting !== null;
  return (
    <Screen title="Find device" back>
      {!connected && (
        <DeviceGate
          kind="buds"
          icon={Radar}
          note={
            find.failure === "offline"
              ? FIND_FAILURE_TEXT.offline
              : "Playing a sound needs the buds."
          }
        />
      )}
      {connected && (
        <>
          <Card style={{ flexDirection: "row", gap: space.md }}>
            <TriangleAlert size={iconSize.lg} color={colors.danger} strokeWidth={ICON_STROKE} />
            <Text style={{ flex: 1 }}>
              Take the buds out of your ears first. The sound is loud.
            </Text>
          </Card>
          {find.ringing ? (
            <Card style={{ alignItems: "center", gap: space.sm }}>
              <Text variant="display" numeric accessibilityLiveRegion="polite">
                {find.left}
              </Text>
              <Text tone="muted">seconds left</Text>
            </Card>
          ) : (
            <View style={{ gap: space.md }}>
              {WAYS.map(({ way, label }) => (
                <Button
                  key={way}
                  label={label}
                  variant={way === "both" ? "primary" : "secondary"}
                  busy={find.starting === way}
                  disabled={busy || (way !== "both" && battery?.[way].available === false)}
                  onPress={() => void find.start(way)}
                />
              ))}
            </View>
          )}
          {find.failure && <Text tone="muted">{FIND_FAILURE_TEXT[find.failure]}</Text>}
          {find.failure && find.failure !== "offline" && (
            <Button
              label="Open Bluetooth settings"
              variant="secondary"
              onPress={() => void classicBluetooth.openSettings()}
            />
          )}
          {(find.ringing || find.failure === "noAnswer" || find.failure === "offline") && (
            <Button label="Stop" variant="danger" onPress={find.stop} />
          )}
        </>
      )}
    </Screen>
  );
}
