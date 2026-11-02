import { useEffect, useState } from "react";
import { View } from "react-native";

import { Button, Sheet, TextField } from "@/components";
import { haptic } from "@/lib/haptics";
import { space } from "@/theme";

import { useBudsPrefs } from "../prefs";

const MAX_NAME = 24;

export function EqSaveSheet({
  visible,
  gains,
  onClose,
}: {
  visible: boolean;
  gains: readonly number[];
  onClose(): void;
}) {
  const saveEq = useBudsPrefs((state) => state.saveEq);
  const count = useBudsPrefs((state) => state.savedEq.length);
  const [name, setName] = useState("");
  useEffect(() => {
    if (visible) setName(`My EQ ${count + 1}`);
  }, [visible, count]);
  const trimmed = name.trim();
  return (
    <Sheet visible={visible} onClose={onClose} title="Save this curve">
      <View style={{ gap: space.md }}>
        <TextField
          value={name}
          onChangeText={setName}
          maxLength={MAX_NAME}
          autoFocus
          selectTextOnFocus
          accessibilityLabel="Preset name"
        />
        <Button
          label="Save"
          disabled={trimmed === ""}
          onPress={() => {
            saveEq({ id: String(Date.now()), name: trimmed, gains: [...gains] });
            haptic.success();
            onClose();
          }}
        />
      </View>
    </Sheet>
  );
}
