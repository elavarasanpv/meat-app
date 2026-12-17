import { useEffect, useState } from "react";
import { useIsFocused } from "@react-navigation/native";

/**
 * Web app version of useKeyboard.ts. A browser sends no keyboard events; iPhone Safari just lays
 * the keyboard over the page. What it covers is the gap between the page's height and the part
 * still visible (visualViewport), so screens that make room for the keyboard themselves (login
 * folds its picture away, OTP shrinks its drawing) get the same number they get on Android.
 *
 * While such a screen is in front, WebShell leaves the page at full height (see `selfHandled`):
 * shrinking it as well would take the keyboard's room away twice.
 */

const view = typeof window !== "undefined" ? window.visualViewport : null;

/** Below this it is Safari's toolbar sliding or a pinch-zoom, not a keyboard. */
const MIN_KEYBOARD = 120;

export function keyboardCover() {
  if (!view || Math.abs(view.scale - 1) > 0.01) return 0;
  const gap = Math.round(window.innerHeight - view.height);
  return gap >= MIN_KEYBOARD ? gap : 0;
}

let users = 0;
/** True while the screen in front handles the keyboard through useKeyboardHeight. */
export const selfHandled = () => users > 0;

export function useKeyboardHeight() {
  const focused = useIsFocused();
  const [height, setHeight] = useState(keyboardCover);
  useEffect(() => {
    if (!focused || !view) return;
    users += 1;
    const update = () => setHeight(keyboardCover());
    view.addEventListener("resize", update);
    update();
    return () => {
      users -= 1;
      view.removeEventListener("resize", update);
    };
  }, [focused]);
  return focused ? height : 0;
}
