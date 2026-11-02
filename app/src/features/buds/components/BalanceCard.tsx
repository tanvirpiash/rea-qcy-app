import { useState } from "react";
import { View } from "react-native";

import { Button, Card, Slider, Text } from "@/components";
import type { PanelBalanceLayout } from "@/protocols/buds/panel";
import { t } from "@/strings";
import { space } from "@/theme";

import { CONTROL, setBalance, useBudsValue } from "../controls";
import { balanceLevels } from "../panelView";

const CENTRE = 50;

export function BalanceCard({
  balance,
  missingBud,
}: {
  balance: PanelBalanceLayout;
  missingBud: boolean;
}) {
  const value = useBudsValue(CONTROL.balance, (s) => s?.balance ?? null) ?? CENTRE;
  const [dragging, setDragging] = useState<number | null>(null);
  const { left, right } = balanceLevels(dragging ?? value);
  return (
    <Card style={{ gap: space.sm }}>
      <Text variant="heading">{balance.name}</Text>
      {missingBud ? (
        <Text variant="label" tone="muted">
          {t("dialog_msg_single_tip")}
        </Text>
      ) : (
        <>
          <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
            <Text variant="label" tone="muted" numeric>
              Left {left}%
            </Text>
            <Text variant="label" tone="muted" numeric>
              Right {right}%
            </Text>
          </View>
          <Slider
            value={value}
            min={0}
            max={100}
            label={balance.name}
            onChange={setDragging}
            onCancel={() => setDragging(null)}
            onCommit={(next) => {
              setDragging(null);
              setBalance(next);
            }}
          />
          {value !== CENTRE && (
            <Button label="Centre" variant="secondary" onPress={() => setBalance(CENTRE)} />
          )}
        </>
      )}
    </Card>
  );
}
