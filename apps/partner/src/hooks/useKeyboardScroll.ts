import { useEffect, useRef, useState } from "react";
import { Dimensions, Keyboard, TextInput, type NativeScrollEvent, type NativeSyntheticEvent, type ScrollView } from "react-native";
import type { KeyboardEvent } from "react-native";

/**
 * For a scrolling page with a text box low on it (the rider's delivery code).
 * The Android keyboard sits over the page instead of shrinking it, so the box
 * and the buttons under it end up hidden with nothing left to scroll. This
 * gives the page room equal to the keyboard and scrolls the focused box, plus
 * `below` points of what is under it, to just above the keyboard.
 */
/**
 * The room the keyboard takes from the bottom of the screen. Its reported height leaves out the
 * phone's own bar under the keys on some phones, so it is measured from where the keys start.
 */
export function keyRoom(e: KeyboardEvent): number {
  return Math.max(e.endCoordinates.height, Dimensions.get("screen").height - e.endCoordinates.screenY);
}

export function useKeyboardScroll(below = 170) {
  const ref = useRef<ScrollView>(null);
  const y = useRef(0);
  const [pad, setPad] = useState(0);
  useEffect(() => {
    const up = Keyboard.addListener("keyboardDidShow", (e) => {
      const keys = keyRoom(e);
      setPad(keys);
      const input = TextInput.State.currentlyFocusedInput();
      // After the extra room has been laid out.
      setTimeout(() => {
        input?.measureInWindow((_x, top, _w, h) => {
          const over = top + h + below - (Dimensions.get("window").height - keys);
          if (over > 0) ref.current?.scrollTo({ y: y.current + over, animated: true });
        });
      }, 80);
    });
    const down = Keyboard.addListener("keyboardDidHide", () => setPad(0));
    return () => {
      up.remove();
      down.remove();
    };
  }, [below]);
  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    y.current = e.nativeEvent.contentOffset.y;
  };
  return { ref, onScroll, pad };
}
