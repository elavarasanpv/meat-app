import { useEffect, useState } from "react";
import { Dimensions, Keyboard, Platform, type KeyboardMetrics } from "react-native";

/** Room the keyboard takes from the bottom of the screen: its own height plus, on Android, the bar under it. */
function cover(m: KeyboardMetrics | undefined) {
  return m ? Math.max(0, Dimensions.get("screen").height - m.screenY) : 0;
}

/**
 * How much of the screen the on-screen keyboard covers, 0 while it is closed. Starts from the
 * keyboard already open, so a screen pushed while typing (login → OTP) knows about it without a new event.
 */
export function useKeyboardHeight() {
  const [height, setHeight] = useState(() => (Keyboard.isVisible() ? cover(Keyboard.metrics()) : 0));
  useEffect(() => {
    const ios = Platform.OS === "ios";
    const show = Keyboard.addListener(ios ? "keyboardWillShow" : "keyboardDidShow", (e) => setHeight(cover(e.endCoordinates)));
    const hide = Keyboard.addListener(ios ? "keyboardWillHide" : "keyboardDidHide", () => setHeight(0));
    return () => { show.remove(); hide.remove(); };
  }, []);
  return height;
}
