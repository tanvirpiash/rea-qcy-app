/**
 * Edge-to-edge means the keyboard never resizes the window, here or in a Modal, so the app makes
 * room itself. `keyboardDidShow` reports the IME inset minus the system bars (`ReactRootView`),
 * so a layout that already pads for `insets.bottom` needs exactly this height on top of it.
 */

import { useEffect, useRef, useState } from "react";
import {
  Keyboard,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollViewInstance,
  TextInput,
} from "react-native";

import { revealOffset } from "./keyboardMath";

/** Long enough for the shrunken frame to be laid out and mounted. */
const REVEAL_DELAY_MS = 100;
const REVEAL_MARGIN = 16;
const SCROLL_THROTTLE_MS = 32;

export function useKeyboardHeight(): number {
  const [height, setHeight] = useState(() => Keyboard.metrics()?.height ?? 0);
  useEffect(() => {
    const show = Keyboard.addListener("keyboardDidShow", (e) => setHeight(e.endCoordinates.height));
    const hide = Keyboard.addListener("keyboardDidHide", () => setHeight(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return height;
}

let openSheets = 0;

/** A field in a sheet is a descendant of the screen's scroll view, which must then stay still. */
export function trackOpenSheet(): () => void {
  openSheets++;
  return () => {
    openSheets--;
  };
}

/**
 * Spread on the `ScrollView` whose frame the keyboard shrinks. Android scrolls to a field on focus,
 * which is before the frame changes, so the field is brought into view once it has.
 */
export function useKeyboardReveal(keyboard: number, inSheet: boolean) {
  const scroll = useRef<ScrollViewInstance>(null);
  const offset = useRef(0);
  const viewport = useRef(0);
  useEffect(() => {
    if (keyboard === 0 || (!inSheet && openSheets > 0)) return;
    const timer = setTimeout(() => {
      const input = TextInput.State.currentlyFocusedInput();
      const content = scroll.current?.getInnerViewRef();
      if (!input || !content) return;
      input.measureLayout(
        content,
        (_x, y, _width, height) => {
          const next = revealOffset({
            top: y,
            bottom: y + height,
            offset: offset.current,
            viewport: viewport.current,
            margin: REVEAL_MARGIN,
          });
          if (next !== offset.current) scroll.current?.scrollTo({ y: next, animated: true });
        },
        // The field is not in this scroll view.
        () => undefined,
      );
    }, REVEAL_DELAY_MS);
    return () => clearTimeout(timer);
  }, [keyboard, inSheet]);
  return {
    ref: scroll,
    scrollEventThrottle: SCROLL_THROTTLE_MS,
    onScroll: (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      offset.current = e.nativeEvent.contentOffset.y;
    },
    onLayout: (e: LayoutChangeEvent) => {
      viewport.current = e.nativeEvent.layout.height;
    },
  };
}
