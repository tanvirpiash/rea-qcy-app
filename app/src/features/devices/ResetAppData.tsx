/** The last resort on a failure screen, offered only when the database itself looks damaged. */

import { Trash2 } from "lucide-react-native";
import { useEffect, useState } from "react";
import { View } from "react-native";

import { Button } from "../../components/Button";
import { confirm, toast } from "../../components/overlays";
import { Text } from "../../components/Text";
import { checkDatabase } from "../../db";
import { resetAppData } from "../../devices";
import { haptic } from "../../lib/haptics";
import { ensureHydrated } from "../../store/hydration";
import { space } from "../../theme";
import { useBudsPrefs } from "../buds/prefs";
import { useHealthPrefs } from "../health/store";
import { startApp } from "./linkActions";
import { RESET_CONFIRM, runAppReset } from "./resetFlow";

/** These two wait for nobody at launch, so a failed first read leaves them unable to save. */
async function resetAndRehydrate() {
  const result = await resetAppData();
  if (result.status === "done") {
    await Promise.allSettled([ensureHydrated(useHealthPrefs), ensureHydrated(useBudsPrefs)]);
  }
  return result;
}

export function ResetAppData({ onDone }: { onDone?(): void }) {
  const [damaged, setDamaged] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let current = true;
    // A locked or full database is a failure too, and passes by itself: Try again is the answer.
    checkDatabase()
      .then((health) => {
        if (current) setDamaged(health === "damaged");
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, []);
  if (!damaged) return null;

  const press = async () => {
    setBusy(true);
    const done = await runAppReset({
      confirm: () => confirm(RESET_CONFIRM),
      reset: resetAndRehydrate,
      restart: startApp,
      toast,
      tell: (title, message) => confirm({ title, message, acknowledge: true }),
    }).catch((error: unknown) => {
      console.warn("App data reset failed", error);
      toast("Could not reset app data");
      return false;
    });
    setBusy(false);
    if (!done) return;
    haptic.success();
    onDone?.();
  };

  return (
    <View style={{ gap: space.sm }}>
      <Text variant="label" tone="muted" style={{ textAlign: "center" }}>
        If Try again keeps failing, the data on this phone may be damaged.
      </Text>
      <Button
        label="Reset app data"
        variant="danger"
        icon={Trash2}
        busy={busy}
        onPress={() => void press()}
      />
    </View>
  );
}
