import { useEffect, useRef, useState } from "react";
import { Animated, Easing, Modal, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { create } from "zustand";
import { useT } from "@/i18n";
import { Btn, Txt, useC } from "@/ui";

/** One button of a dialog: the same shape as the phone's Alert.alert buttons. */
export type DialogButton = { text: string; style?: "default" | "cancel" | "destructive"; onPress?: () => void };
type Dialog = { id: number; title: string; message?: string; buttons: DialogButton[] };

type DialogState = { queue: Dialog[]; push: (d: Omit<Dialog, "id">) => void; shift: () => void };
let nextId = 1;
const useDialogs = create<DialogState>((set) => ({
  queue: [],
  push: (d) => set((s) => ({ queue: [...s.queue, { ...d, id: nextId++ }] })),
  shift: () => set((s) => ({ queue: s.queue.slice(1) })),
}));

/**
 * The app's own popup, used everywhere instead of the phone's plain grey Alert.alert box:
 * `say(title, message?, buttons?)` takes the same arguments. With no buttons it shows one "OK".
 * Works from anywhere (screens, hooks, plain modules); the box itself is drawn by <DialogHost />.
 */
export function say(title: string, message?: string, buttons?: DialogButton[]) {
  useDialogs.getState().push({ title, message, buttons: buttons?.length ? buttons : [] });
}

/**
 * Draws the dialogs `say` asks for, one at a time: a sheet that slides up from the bottom,
 * like the other sheets of the app. Mount once at the root.
 */
export function DialogHost() {
  const c = useC();
  const t = useT();
  const insets = useSafeAreaInsets();
  const current = useDialogs((s) => s.queue[0]);
  const shift = useDialogs((s) => s.shift);
  // What is on screen: kept while the sheet slides away, so its words don't vanish mid-way.
  const [shown, setShown] = useState<Dialog | null>(null);
  const progress = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (current && current.id !== shown?.id) {
      setShown(current);
      progress.setValue(0);
      Animated.timing(progress, { toValue: 1, duration: 240, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
    }
  }, [current?.id]);

  const close = (b?: DialogButton) => {
    Animated.timing(progress, { toValue: 0, duration: 180, easing: Easing.in(Easing.cubic), useNativeDriver: true }).start(() => {
      setShown(null);
      shift();
      b?.onPress?.();
    });
  };

  if (!shown) return null;
  const buttons = shown.buttons.length ? shown.buttons : [{ text: t("ok") }];
  const cancel = buttons.find((b) => b.style === "cancel");
  const actions = buttons.filter((b) => b !== cancel);
  // Two choices sit side by side (the safe one on the left); three or more stack, the safe one last.
  const stacked = actions.length > 1;
  const kindOf = (b: DialogButton) => (b.style === "destructive" ? "danger" : "primary") as "danger" | "primary";

  return (
    <Modal visible transparent animationType="none" onRequestClose={() => close(cancel)} statusBarTranslucent>
      <Animated.View style={{ flex: 1, backgroundColor: "#00000066", opacity: progress }}>
        <Pressable onPress={() => close(cancel)} style={{ flex: 1 }} accessibilityLabel={cancel?.text ?? t("ok")} />
      </Animated.View>
      <Animated.View
        style={{
          position: "absolute", left: 0, right: 0, bottom: 0, backgroundColor: c.ground, borderTopLeftRadius: 28, borderTopRightRadius: 28,
          padding: 20, paddingBottom: 20 + insets.bottom, gap: 16,
          transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [320, 0] }) }],
        }}
      >
        <View style={{ alignSelf: "center", width: 44, height: 5, borderRadius: 3, backgroundColor: c.border }} />
        <View style={{ gap: 6 }}>
          <Txt bold size={19}>{shown.title}</Txt>
          {shown.message ? <Txt size={14.5} muted style={{ lineHeight: 21 }}>{shown.message}</Txt> : null}
        </View>
        {stacked ? (
          <View style={{ gap: 10 }}>
            {actions.map((b, i) => <Btn key={i} label={b.text} kind={b.style === "destructive" ? "outlineDanger" : i === 0 ? "primary" : "outline"} onPress={() => close(b)} />)}
            {cancel ? <Btn label={cancel.text} kind="soft" onPress={() => close(cancel)} /> : null}
          </View>
        ) : (
          <View style={{ flexDirection: "row", gap: 10 }}>
            {cancel ? <Btn label={cancel.text} kind="soft" onPress={() => close(cancel)} style={{ flex: 1 }} /> : null}
            {actions.map((b, i) => <Btn key={i} label={b.text} kind={kindOf(b)} onPress={() => close(b)} style={{ flex: cancel ? 1.3 : 1 }} />)}
          </View>
        )}
      </Animated.View>
    </Modal>
  );
}
