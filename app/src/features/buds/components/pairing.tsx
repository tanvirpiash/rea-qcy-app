/** Classic Bluetooth help: BLE control works without A2DP/HFP, but audio does not. */

import { useEffect, useState } from "react";
import { View } from "react-native";

import { Button, ListRow, Section, Text } from "@/components";
import { openBluetoothSettings } from "@/features/devices/linkActions";
import { haptic } from "@/lib/haptics";
import { space } from "@/theme";

import {
  addQcyListener,
  classicBluetooth,
  type BondState,
  type ProfileStates,
} from "../../../../modules/qcy-native";

const PROFILE_TEXT: Record<ProfileStates["a2dp"], string> = {
  connected: "Connected",
  connecting: "Connecting",
  disconnecting: "Disconnecting",
  disconnected: "Not connected",
};

const BOND_TEXT: Record<BondState, string> = {
  bonded: "Paired",
  bonding: "Pairing",
  none: "Not paired",
};

const isRefused = (state: string) => state === "denied" || state === "unavailable";
const audioRefused = (result: { a2dp: string; hfp: string }) =>
  isRefused(result.a2dp) || isRefused(result.hfp);

const sameDevice = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

function usePairing(address: string | null) {
  const [bond, setBond] = useState<BondState | null>(null);
  const [profiles, setProfiles] = useState<ProfileStates | null>(null);
  /** Android blocked the hidden API, or the read failed: only Settings can help. */
  const [blocked, setBlocked] = useState(false);

  useEffect(() => {
    if (!address) return;
    let active = true;
    const read = async () => {
      try {
        const [nextBond, nextProfiles] = await Promise.all([
          classicBluetooth.getBondState(address),
          classicBluetooth.getProfileStates(address),
        ]);
        if (!active) return;
        setBond(nextBond);
        setProfiles(nextProfiles);
      } catch {
        if (active) setBlocked(true);
      }
    };
    void read();
    const bondEvents = addQcyListener("bondStateChanged", (event) => {
      if (sameDevice(event.address, address)) setBond(event.state);
    });
    const profileEvents = addQcyListener("profileConnectionState", (event) => {
      if (!sameDevice(event.address, address)) return;
      setProfiles((current) => current && { ...current, [event.profile]: event.state });
    });
    return () => {
      active = false;
      bondEvents.remove();
      profileEvents.remove();
    };
  }, [address]);

  const pair = async () => {
    if (!address) return;
    try {
      const { started } = await classicBluetooth.createBond(address);
      if (!started) setBlocked(true);
    } catch {
      setBlocked(true);
    }
  };

  const connect = async () => {
    if (!address) return;
    try {
      const result = await classicBluetooth.connectProfiles(address);
      if (audioRefused(result)) setBlocked(true);
      else haptic.success();
    } catch {
      setBlocked(true);
    }
  };

  return { bond, profiles, blocked, pair, connect };
}

export function PairingCard({ address }: { address: string | null }) {
  const { bond, profiles, blocked, pair, connect } = usePairing(address);
  const audioUp = profiles?.a2dp === "connected" && profiles.hfp === "connected";
  return (
    <Section>
      <ListRow title="Phone pairing" value={bond ? BOND_TEXT[bond] : "--"} />
      <ListRow title="Music (A2DP)" value={profiles ? PROFILE_TEXT[profiles.a2dp] : "--"} />
      <ListRow title="Calls (HFP)" value={profiles ? PROFILE_TEXT[profiles.hfp] : "--"} />
      <View style={{ gap: space.md, paddingVertical: space.sm }}>
        {blocked || !address ? (
          <Text variant="label" tone="muted">
            This phone does not let the app connect audio directly. Open Bluetooth settings and tap
            the buds there.
          </Text>
        ) : (
          <>
            {bond === "none" && <Button label="Pair with this phone" onPress={() => void pair()} />}
            {bond === "bonded" && !audioUp && (
              <Button label="Connect audio" onPress={() => void connect()} />
            )}
          </>
        )}
        <Button
          label="Open Bluetooth settings"
          variant="secondary"
          onPress={openBluetoothSettings}
        />
      </View>
    </Section>
  );
}
