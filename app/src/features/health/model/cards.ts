/** Today dashboard layout and the edits behind long-press customising. */

import type { Gender } from "@/store/profileModel";
import { TODAY_CARDS, type TodayCard } from "@/store/settingsModel";

import { cycleAvailable } from "./cycle";

const FULL_WIDTH: ReadonlySet<TodayCard> = new Set([
  "rings",
  "watchStatus",
  "budsControl",
  "cycle",
]);

export const CARD_TITLES: Record<TodayCard, string> = {
  rings: "Activity rings",
  watchStatus: "Watch",
  budsControl: "Buds ANC",
  heart: "Heart rate",
  sleep: "Sleep",
  spo2: "Blood oxygen",
  stress: "Stress",
  cycle: "Cycle",
  weather: "Weather",
};

export type BentoRow = readonly [TodayCard] | readonly [TodayCard, TodayCard];

/** Half-width cards pair up in order; a full card or the end of the list closes a row. */
export function bentoRows(cards: readonly TodayCard[]): BentoRow[] {
  const rows: BentoRow[] = [];
  let open: TodayCard | null = null;
  for (const card of cards) {
    if (FULL_WIDTH.has(card)) {
      if (open) rows.push([open]);
      open = null;
      rows.push([card]);
    } else if (open) {
      rows.push([open, card]);
      open = null;
    } else {
      open = card;
    }
  }
  if (open) rows.push([open]);
  return rows;
}

const WATCH_CARDS: ReadonlySet<TodayCard> = new Set([
  "rings",
  "watchStatus",
  "heart",
  "sleep",
  "spo2",
  "stress",
]);

const allowed = (card: TodayCard, gender: Gender) => card !== "cycle" || cycleAvailable(gender);

/** What can show right now: the watch card and tiles need a watch, the buds card bound buds. */
export const visibleCards = (
  cards: readonly TodayCard[],
  state: { watchBound: boolean; budsBound: boolean; gender: Gender },
): TodayCard[] =>
  cards.filter(
    (card) =>
      allowed(card, state.gender) &&
      (card === "budsControl" ? state.budsBound : state.watchBound || !WATCH_CARDS.has(card)),
  );

/** The rows customising can reorder or hide. */
export const customisableCards = (cards: readonly TodayCard[], gender: Gender): TodayCard[] =>
  cards.filter((card) => allowed(card, gender));

/** The rows customising can bring back. */
export const hiddenCards = (visible: readonly TodayCard[], gender: Gender): TodayCard[] =>
  TODAY_CARDS.filter((card) => !visible.includes(card) && allowed(card, gender));

/** Customising works on `customisableCards`: a card it never saw keeps its place in the order. */
export function keepUnavailable(
  next: readonly TodayCard[],
  previous: readonly TodayCard[],
  gender: Gender,
): TodayCard[] {
  const at = previous.indexOf("cycle");
  if (allowed("cycle", gender) || at < 0 || next.includes("cycle")) return [...next];
  return [...next.slice(0, at), "cycle", ...next.slice(at)];
}

export function moveCard(cards: readonly TodayCard[], from: number, to: number): TodayCard[] {
  const next = [...cards];
  const target = Math.max(0, Math.min(next.length - 1, to));
  const [card] = next.splice(from, 1);
  if (card === undefined) return [...cards];
  next.splice(target, 0, card);
  return next;
}

export const hideCard = (cards: readonly TodayCard[], card: TodayCard): TodayCard[] =>
  cards.filter((c) => c !== card);

export const showCard = (cards: readonly TodayCard[], card: TodayCard): TodayCard[] =>
  cards.includes(card) ? [...cards] : [...cards, card];

/** Row a card lands on while dragged, from its start row and the drag distance. */
export const dragTarget = (start: number, dy: number, rowHeight: number, count: number): number =>
  Math.max(0, Math.min(count - 1, start + Math.round(dy / rowHeight)));
