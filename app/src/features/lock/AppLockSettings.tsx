import { Lock } from "lucide-react-native";
import { useState } from "react";
import { View } from "react-native";

import { appLock } from "../../../modules/qcy-native";
import {
  Card,
  Labeled,
  Notice,
  Section,
  SegmentedControl,
  SwitchRow,
  toast,
} from "../../components";
import { useLockStore } from "../../store/lock";
import { space } from "../../theme";
import { lockController, useHasScreenLock } from "./instance";
import { LOCK_AFTER_OPTIONS } from "./lockTiming";

/** The one home of app lock, in Me > App settings. */
export function AppLockSettings() {
  const enabled = useLockStore((s) => s.enabled);
  const lockAfter = useLockStore((s) => s.lockAfter);
  const hasScreenLock = useHasScreenLock();
  const [busy, setBusy] = useState(false);
  const noScreenLock = hasScreenLock === false && !enabled;

  const toggle = async (next: boolean) => {
    setBusy(true);
    const result = await lockController.setEnabled(next);
    setBusy(false);
    if (result === "noCredential") toast("Set a screen lock on this phone first");
    else if (result === "failed") {
      toast(next ? "Could not turn on app lock" : "Could not turn off app lock");
    }
  };

  const changeLockAfter = (value: (typeof LOCK_AFTER_OPTIONS)[number]["value"]) => {
    void lockController.setLockAfter(value).then((saved) => {
      if (!saved) toast("Could not save the lock time");
    });
  };

  const openSecurity = () => {
    appLock.openSecuritySettings().catch(() => toast("Open security from your phone's settings"));
  };

  return (
    <View style={{ gap: space.md }}>
      <Section>
        <SwitchRow
          title="App lock"
          subtitle="Ask for your fingerprint, face or screen lock"
          icon={Lock}
          value={enabled}
          disabled={noScreenLock || busy}
          onChange={(value) => void toggle(value)}
        />
      </Section>
      {noScreenLock && (
        <Notice
          title="No screen lock on this phone"
          messages={["App lock uses the phone's own lock. Set a PIN, pattern or password first."]}
          actionLabel="Open security settings"
          onAction={openSecurity}
        />
      )}
      {enabled && (
        <Card>
          <Labeled label="Lock after">
            <SegmentedControl
              options={LOCK_AFTER_OPTIONS}
              value={lockAfter}
              onChange={changeLockAfter}
            />
          </Labeled>
        </Card>
      )}
    </View>
  );
}
