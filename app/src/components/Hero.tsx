/**
 * Shared transitions into detail screens: `useHeroSource` on the tile, `HeroTarget` on the
 * destination, `HeroLayer` draws the flight. JS rather than Reanimated's `sharedTransitionTag`,
 * which is experimental and unsupported through tabs: see `docs/work/polish.md`.
 */

import {
  type ComponentRef,
  createContext,
  type ReactNode,
  type RefObject,
  use,
  useEffect,
  useRef,
} from "react";
import { Dimensions, type StyleProp, View, type ViewStyle } from "react-native";
import Animated, {
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import { motion } from "../theme";
import {
  abortFlight,
  beginFlight,
  finishFlight,
  type Flight,
  flightDelta,
  type HeroLayerName,
  isUsableRect,
  landFlight,
  type Rect,
  useHeroStore,
} from "./heroFlight";

export type ViewNode = ComponentRef<typeof View>;

const FLY_MS = motion.normal;
/** Navigation goes ahead without a flight if the measurement has not come back by then. */
const MEASURE_LIMIT_MS = 48;

/**
 * Set by a bottom sheet. Its panel is still sliding up when a target inside it is measured, so
 * targets measure against this root, which ignores transforms, instead of the window.
 */
export const HeroRootContext = createContext<RefObject<ViewNode | null> | null>(null);

export interface HeroSource {
  anchor: RefObject<ViewNode | null>;
  hidden: boolean;
  /** Starts the flight when it can and always runs `navigate`, exactly once. */
  fly(content: ReactNode, navigate: () => void): void;
}

export function useHeroSource(id: string, layer: HeroLayerName = "root"): HeroSource {
  const ref = useRef<ViewNode>(null);
  const reduced = useReducedMotion();
  const hidden = useHeroStore((s) => s.flight?.id === id && s.flight.to !== null);
  const fly = (content: ReactNode, navigate: () => void) => {
    const node = ref.current;
    if (reduced || !node) {
      navigate();
      return;
    }
    let gone = false;
    const go = () => {
      if (gone) return;
      gone = true;
      navigate();
    };
    const limit = setTimeout(go, MEASURE_LIMIT_MS);
    node.measureInWindow((x, y, width, height) => {
      clearTimeout(limit);
      const from = { x, y, width, height };
      if (!gone && isUsableRect(from, Dimensions.get("window"))) {
        beginFlight({ id, layer, from, content });
      }
      go();
    });
  };
  return { anchor: ref, hidden, fly };
}

/** Wraps what flies out on the source screen. */
export function HeroAnchor({
  source: { anchor, hidden },
  style,
  children,
}: {
  source: HeroSource;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  return (
    <View ref={anchor} collapsable={false} style={[style, hidden ? { opacity: 0 } : null]}>
      {children}
    </View>
  );
}

/** Wraps where it lands. Renders plainly unless a flight is on its way here, as on a deep link. */
export function HeroTarget({
  id,
  style,
  children,
}: {
  id: string;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  const ref = useRef<ViewNode>(null);
  const root = use(HeroRootContext);
  const incoming = useHeroStore((s) => s.flight?.id === id);

  const report = () => {
    const node = ref.current;
    if (!node || useHeroStore.getState().flight?.id !== id) return;
    const land = (x: number, y: number, width: number, height: number) => {
      const rect: Rect = { x, y, width, height };
      landFlight(id, rect, Dimensions.get("window"), FLY_MS);
    };
    if (root?.current) node.measureLayout(root.current, land, () => undefined);
    else node.measureInWindow(land);
  };

  useEffect(() => {
    // `onLayout` does not fire again for a target that was already on screen.
    if (incoming) report();
  });
  useEffect(() => () => abortFlight(id), [id]);

  return (
    <View
      ref={ref}
      collapsable={false}
      onLayout={report}
      style={[style, incoming ? { opacity: 0 } : null]}
    >
      {children}
    </View>
  );
}

function Flying({ flight, to }: { flight: Flight; to: Rect }) {
  const { token, from, content } = flight;
  const { dx, dy, scale } = flightDelta(from, to);
  const progress = useSharedValue(0);
  useEffect(() => {
    progress.set(
      withTiming(
        1,
        {
          duration: FLY_MS,
          easing: Easing.out(Easing.cubic),
          reduceMotion: ReduceMotion.System,
        },
        (done) => {
          if (done) scheduleOnRN(finishFlight, token);
        },
      ),
    );
  }, [progress, token]);
  const style = useAnimatedStyle(() => {
    const left = 1 - progress.get();
    return {
      transform: [
        { translateX: dx * left },
        { translateY: dy * left },
        { scale: 1 + (scale - 1) * left },
      ],
    };
  });
  return (
    <Animated.View
      style={[
        { position: "absolute", left: to.x, top: to.y, width: to.width, height: to.height },
        style,
      ]}
    >
      {content}
    </Animated.View>
  );
}

/** Mounted once at the root, and inside a `Sheet` that takes flights. */
export function HeroLayer({ layer }: { layer: HeroLayerName }) {
  const flight = useHeroStore((s) => (s.flight?.layer === layer ? s.flight : null));
  if (!flight?.to) return null;
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }}
    >
      <Flying key={flight.token} flight={flight} to={flight.to} />
    </View>
  );
}
