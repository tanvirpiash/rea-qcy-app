import { View } from "react-native";

import { radius, space } from "../../theme";
import { Text } from "../Text";

export interface LegendItem {
  label: string;
  color: string;
}

/** Required whenever a chart has two series or more, so identity is never colour alone. */
export function ChartLegend({ items }: { items: LegendItem[] }) {
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.lg }}>
      {items.map((item) => (
        <View
          key={item.label}
          style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}
        >
          <View
            style={{
              width: 10,
              height: 10,
              borderRadius: radius.pill,
              backgroundColor: item.color,
            }}
          />
          <Text variant="label" tone="muted">
            {item.label}
          </Text>
        </View>
      ))}
    </View>
  );
}
