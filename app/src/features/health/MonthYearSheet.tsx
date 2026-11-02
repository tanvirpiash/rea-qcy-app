/** Jump straight to a month: paging back 25 years a month at a time is not a way to pick a date. */

import { useState } from "react";
import { View } from "react-native";

import { Button, Sheet, useOpenCount, Wheel } from "@/components";
import type { Calendar } from "@/health";
import { space } from "@/theme";

import { monthName } from "./model/format";

function MonthYearForm({
  year,
  monthIndex,
  min,
  max,
  onPick,
  onClose,
}: {
  year: number;
  monthIndex: number;
  min: Calendar;
  max: Calendar;
  onPick(year: number, monthIndex: number): void;
  onClose(): void;
}) {
  const firstYear = Number(min.slice(0, 4));
  const years = Number(max.slice(0, 4)) - firstYear + 1;
  const [month, setMonth] = useState(monthIndex);
  const [yearRow, setYearRow] = useState(year - firstYear);
  return (
    <View style={{ gap: space.md }}>
      <View style={{ flexDirection: "row", justifyContent: "center", gap: space.md }}>
        <Wheel count={12} value={month} label="Month" format={monthName} onChange={setMonth} />
        <Wheel
          count={years}
          value={yearRow}
          label="Year"
          format={(row) => String(firstYear + row)}
          onChange={setYearRow}
        />
      </View>
      <Button
        label="Done"
        onPress={() => {
          onPick(firstYear + yearRow, month);
          onClose();
        }}
      />
    </View>
  );
}

export function MonthYearSheet({
  visible,
  year,
  monthIndex,
  min,
  max,
  onPick,
  onClose,
}: {
  visible: boolean;
  year: number;
  monthIndex: number;
  min: Calendar;
  max: Calendar;
  onPick(year: number, monthIndex: number): void;
  onClose(): void;
}) {
  const opened = useOpenCount(visible);
  return (
    <Sheet visible={visible} title="Month and year" onClose={onClose}>
      <MonthYearForm
        key={opened}
        year={year}
        monthIndex={monthIndex}
        min={min}
        max={max}
        onPick={onPick}
        onClose={onClose}
      />
    </Sheet>
  );
}
