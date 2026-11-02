import type { ReactNode } from "react";
import { View } from "react-native";

import { space } from "../theme";
import { Card } from "./Card";
import { Text } from "./Text";

/** The one section heading. Sits `space.md` above its content, and more below the last section. */
export function SectionTitle({ children }: { children: string }) {
  return (
    <Text variant="heading" accessibilityRole="header" style={{ marginTop: space.sm }}>
      {children}
    </Text>
  );
}

/** A group of list rows in a card, with an optional heading. */
export function Section({ title, children }: { title?: string; children: ReactNode }) {
  const rows = <Card style={{ paddingVertical: space.xs }}>{children}</Card>;
  if (!title) return rows;
  return (
    <View style={{ gap: space.md }}>
      <SectionTitle>{title}</SectionTitle>
      {rows}
    </View>
  );
}
