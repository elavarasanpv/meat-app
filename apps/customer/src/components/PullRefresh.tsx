import { useRef, useState, type RefObject } from "react";
import { ActivityIndicator, Animated, Easing, ScrollView, View } from "react-native";
import * as Haptics from "expo-haptics";
import { useQueryClient } from "@tanstack/react-query";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Icon } from "./Icon";
import { useTheme } from "@/theme";

/** Empty space above the page that a pull-down scrolls into. The page rests just below it. */
export const PULL_ZONE = 230;
/** How far into that space the finger must pull before letting go refreshes. */
const TRIGGER = 140;
/** The first part of a pull shows nothing: a small slip at the top of the page is not a pull. */
const SLACK = 48;
/** A pull shorter than this is a flick, not a pull. */
const MIN_PULL_MS = 300;
/** A second pull within this time shows the tick but asks the server nothing: the data is that fresh. */
const QUIET_MS = 60_000;
let lastRun = 0;

type Phase = "idle" | "ready" | "busy" | "done";
const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/**
 * Pull-down-to-refresh without Android's SwipeRefreshLayout (it steals fast
 * sideways swipes from the product rows). The pull is plain scrolling into the
 * space above the page, so rows inside keep their own swipes. It refreshes
 * only when the drag starts with the page at its top, goes past TRIGGER and
 * is let go there; a fling that reaches the top just stops at the top.
 */
export function usePullRefresh(scroll: RefObject<ScrollView | null>) {
  const qc = useQueryClient();
  const [phase, setPhase] = useState<Phase>("idle");
  const now = useRef<Phase>("idle");
  const pull = useRef(new Animated.Value(0)).current;
  const hold = useRef(new Animated.Value(0)).current;
  const s = useRef({ y: 0, dragging: false, armed: false, settling: false, since: 0 }).current;

  const go = (p: Phase) => { now.current = p; setPhase(p); };
  const rest = (animated: boolean) => { s.settling = animated; scroll.current?.scrollTo({ y: PULL_ZONE, animated }); };

  const run = async () => {
    go("busy");
    const started = Date.now();
    if (started - lastRun > QUIET_MS) {
      lastRun = started;
      // Offline the refetch waits for signal: don't keep the spinner up for it.
      await Promise.race([qc.invalidateQueries().catch(() => {}), wait(8000)]);
    }
    await wait(Math.max(0, 700 - (Date.now() - started)));
    go("done");
    await wait(450);
    Animated.timing(hold, { toValue: 0, duration: 200, easing: Easing.in(Easing.quad), useNativeDriver: false }).start(() => go("idle"));
  };

  const settle = () => {
    s.settling = false;
    if (!s.dragging && s.y < PULL_ZONE) rest(false);
  };

  return {
    phase,
    pull,
    hold,
    onScroll(y: number) {
      s.y = y;
      if (s.settling && y >= PULL_ZONE - 1) s.settling = false;
      const depth = Math.max(0, PULL_ZONE - y);
      if (s.dragging && s.armed) {
        pull.setValue(Math.min(1, Math.max(0, depth - SLACK) / (TRIGGER - SLACK)));
        const ready = depth >= TRIGGER;
        if (ready !== (now.current === "ready")) {
          go(ready ? "ready" : "idle");
          if (ready) Haptics.selectionAsync().catch(() => {});
        }
      } else if (!s.dragging && !s.settling && depth > 0) rest(false); // a fling stops at the top
    },
    onBeginDrag(y: number) {
      s.dragging = true;
      s.settling = false;
      s.armed = y <= PULL_ZONE + 2 && now.current === "idle";
      s.since = Date.now();
    },
    onEndDrag(y: number) {
      s.dragging = false;
      const fire = s.armed && now.current === "ready" && Date.now() - s.since >= MIN_PULL_MS;
      s.armed = false;
      if (fire) {
        hold.setValue(1);
        pull.setValue(0);
        void run();
      } else {
        if (now.current === "ready") go("idle");
        Animated.timing(pull, { toValue: 0, duration: 150, useNativeDriver: false }).start();
      }
      if (y < PULL_ZONE) rest(true);
    },
    settle,
  };
}

/** The round badge that slides down from the top while pulling: arrow, then spinner, then tick. */
export function PullBadge({ pull, hold, phase, color }: { pull: Animated.Value; hold: Animated.Value; phase: Phase; color: string }) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const shown = Animated.add(pull, hold).interpolate({ inputRange: [0, 1], outputRange: [0, 1], extrapolate: "clamp" });
  return (
    <Animated.View
      pointerEvents="none"
      style={{ position: "absolute", top: insets.top + 14, alignSelf: "center", opacity: shown, transform: [{ translateY: shown.interpolate({ inputRange: [0, 1], outputRange: [-(insets.top + 70), 0] }) }] }}
    >
      <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: c.surface, alignItems: "center", justifyContent: "center", elevation: 6, shadowColor: "#000", shadowOpacity: 0.18, shadowRadius: 8, shadowOffset: { width: 0, height: 3 } }}>
        {phase === "busy" ? <ActivityIndicator color={color} /> : <Icon name={phase === "done" ? "check" : phase === "ready" ? "chevronUp" : "chevronDown"} color={color} size={22} strokeWidth={2.6} />}
      </View>
    </Animated.View>
  );
}
