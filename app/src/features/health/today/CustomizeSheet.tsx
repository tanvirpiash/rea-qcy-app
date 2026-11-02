/** Long press on Today: drag to reorder, remove and restore cards. Stored in settings. */

import { GripVertical, Minus, Plus } from "lucide-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";

import { Button, confirm, IconButton, Sheet, Text } from "@/components";
import { haptic } from "@/lib/haptics";
import { useLatestCallback } from "@/lib/useLatestCallback";
import { DEFAULT_SETTINGS, type TodayCard, useProfileStore, useSettingsStore } from "@/store";
import { ICON_STROKE, iconSize, MIN_TAP, radius, ROW_HEIGHT, space, useTheme } from "@/theme";

import {
  CARD_TITLES,
  customisableCards,
  dragTarget,
  hiddenCards,
  hideCard,
  keepUnavailable,
  moveCard,
  showCard,
} from "../model/cards";

const ROW = ROW_HEIGHT;
/** Rows are one fixed height, which the drag maths needs. */
const ROW_FONT_SCALE = 1.3;

function Row({
  card,
  index,
  count,
  shift,
  dragging,
  onDrag,
  onDrop,
  onRemove,
  onMove,
}: {
  card: TodayCard;
  index: number;
  count: number;
  shift: number;
  dragging: boolean;
  onDrag(dy: number): void;
  onDrop(dy: number): void;
  onRemove(): void;
  onMove(to: number): void;
}) {
  const { colors } = useTheme();
  const drag = useLatestCallback(onDrag);
  const drop = useLatestCallback(onDrop);
  const pan = usePanGesture({
    runOnJS: true,
    minDistance: 4,
    onUpdate: (e) => drag(e.translationY),
    onDeactivate: (e) => drop(e.translationY),
    onFinalize: () => drag(0),
  });
  return (
    <View
      style={{
        height: ROW,
        flexDirection: "row",
        alignItems: "center",
        gap: space.sm,
        paddingRight: space.sm,
        borderRadius: radius.inner,
        backgroundColor: dragging ? colors.surfaceRaised : colors.surface,
        transform: [{ translateY: shift }],
        zIndex: dragging ? 1 : 0,
      }}
    >
      <GestureDetector gesture={pan}>
        <View
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel={`Move ${CARD_TITLES[card]}`}
          accessibilityActions={[
            { name: "increment", label: "Move up" },
            { name: "decrement", label: "Move down" },
          ]}
          onAccessibilityAction={(e) =>
            onMove(
              Math.min(
                count - 1,
                Math.max(0, index + (e.nativeEvent.actionName === "increment" ? -1 : 1)),
              ),
            )
          }
          style={{ width: MIN_TAP, height: ROW, alignItems: "center", justifyContent: "center" }}
        >
          <GripVertical size={iconSize.md} color={colors.textMuted} strokeWidth={ICON_STROKE} />
        </View>
      </GestureDetector>
      <Text numberOfLines={1} maxFontSizeMultiplier={ROW_FONT_SCALE} style={{ flex: 1 }}>
        {CARD_TITLES[card]}
      </Text>
      <IconButton
        icon={Minus}
        label={`Hide ${CARD_TITLES[card]}`}
        size={iconSize.md}
        color={colors.danger}
        onPress={onRemove}
      />
    </View>
  );
}

export function CustomizeSheet({ visible, onClose }: { visible: boolean; onClose(): void }) {
  const { colors } = useTheme();
  const stored = useSettingsStore((s) => s.todayCards);
  const gender = useProfileStore((s) => s.gender);
  const update = useSettingsStore((s) => s.update);
  const [drag, setDrag] = useState<{ from: number; dy: number } | null>(null);
  const cards = customisableCards(stored, gender);
  const hidden = hiddenCards(stored, gender);
  const save = (next: TodayCard[]) => update({ todayCards: keepUnavailable(next, stored, gender) });

  const reset = async () => {
    const yes = await confirm({
      title: "Reset Today?",
      message: "Your card order and hidden cards go back to the default.",
      confirmLabel: "Reset",
      destructive: true,
    });
    if (yes) save([...DEFAULT_SETTINGS.todayCards]);
  };

  const shiftOf = (index: number): number => {
    if (!drag) return 0;
    if (index === drag.from) return drag.dy;
    const target = dragTarget(drag.from, drag.dy, ROW, cards.length);
    if (drag.from < index && index <= target) return -ROW;
    if (target <= index && index < drag.from) return ROW;
    return 0;
  };

  return (
    <Sheet visible={visible} onClose={onClose} title="Customise Today">
      <View style={{ gap: space.md }}>
        <View>
          {cards.map((card, index) => (
            <Row
              key={card}
              card={card}
              index={index}
              count={cards.length}
              shift={shiftOf(index)}
              dragging={drag?.from === index}
              onDrag={(dy) => {
                if (dy === 0) setDrag(null);
                else {
                  const next = dragTarget(index, dy, ROW, cards.length);
                  const previous = drag ? dragTarget(index, drag.dy, ROW, cards.length) : index;
                  if (next !== previous) haptic.select();
                  setDrag({ from: index, dy });
                }
              }}
              onDrop={(dy) => {
                save(moveCard(cards, index, dragTarget(index, dy, ROW, cards.length)));
                haptic.success();
              }}
              onMove={(to) => save(moveCard(cards, index, to))}
              onRemove={() => {
                haptic.select();
                save(hideCard(cards, card));
              }}
            />
          ))}
        </View>
        {hidden.length > 0 && (
          <View>
            <Text variant="label" tone="muted">
              Hidden
            </Text>
            {hidden.map((card) => (
              <Pressable
                key={card}
                accessibilityRole="button"
                accessibilityLabel={`Show ${CARD_TITLES[card]}`}
                onPress={() => {
                  haptic.select();
                  save(showCard(cards, card));
                }}
                style={{
                  height: ROW,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: space.md,
                  paddingHorizontal: space.md,
                }}
              >
                <Plus size={iconSize.md} color={colors.accent} strokeWidth={ICON_STROKE} />
                <Text>{CARD_TITLES[card]}</Text>
              </Pressable>
            ))}
          </View>
        )}
        <Button label="Reset to default" variant="secondary" onPress={() => void reset()} />
      </View>
    </Sheet>
  );
}
