import { useRef, useState, type ReactNode, type RefObject } from "react";
import { ActivityIndicator, Animated, Platform, ScrollView, View, type NativeScrollEvent, type NativeSyntheticEvent } from "react-native";
import * as Haptics from "expo-haptics";
import { useQueryClient } from "@tanstack/react-query";
import { Icon } from "./Icon";

/**
 * Empty space above the page that a pull-down scrolls into. The page rests just below it.
 * None in the web app: a browser can't open the page scrolled past it (it ignores the start
 * offset and snap point this needs), so the space would show as an empty band. With no space
 * a pull never arms, and the browser's own reload refreshes instead.
 */
export const PULL_ZONE = Platform.OS === "web" ? 0 : 230;
/** How far into that space the finger must pull before letting go refreshes. */
const TRIGGER = 140;
/** The first part of a pull shows nothing: a small slip at the top of the page is not a pull. */
const SLACK = 48;
/** A pull shorter than this is a flick, not a pull. */
const MIN_PULL_MS = 300;
/** The page must sit still at its top this long before a drag counts as a pull: scrolling up to the top and carrying on is not one. */
const STILL_MS = 400;
/** The gap that stays open under the search bar while the refresh runs: room for the spinner. */
const HOLD = 60;
/** The spinner: how far under the search bar it sits, and its box. */
const MARK_TOP = 16;
const MARK = 28;
/** The header's round bottom corners, carried down with the gap. */
const CORNER = 26;
/** A second pull within this time shows the tick but asks the server nothing: the data is that fresh. */
const QUIET_MS = 60_000;
let lastRun = 0;

type Phase = "idle" | "ready" | "busy" | "done";
const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
type Drag = NativeSyntheticEvent<NativeScrollEvent>;
/**
 * When something happened, by the phone's own clock where it gives one and by the
 * app's as well. The app's clock runs late while the screen is busy, and a late
 * "finger up" would make a quick flick look like a slow pull.
 */
type Stamp = { phone?: number; app: number };
const stamp = (e: Drag): Stamp => ({ phone: (e.nativeEvent as NativeScrollEvent & { timestamp?: number }).timestamp, app: Date.now() });
const between = (a: Stamp, b: Stamp) => (a.phone != null && b.phone != null ? b.phone - a.phone : b.app - a.app);

/**
 * Pull-down-to-refresh without Android's SwipeRefreshLayout (it steals fast
 * sideways swipes from the product rows). The pull is plain scrolling into the
 * space above the page, so rows inside keep their own swipes. It refreshes
 * only when the drag starts with the page at its top, goes past TRIGGER and
 * is let go there; a fling that reaches the top just stops at the top (the
 * page's snap point does that on the phone's side, with no flash of the gap).
 *
 * The header does not move with the pull: `lift` holds it in place and `gap`
 * opens a space under the search bar (see PullGap), where the spinner sits.
 * Both follow the scroll on the native side, so the header never shakes.
 */
export function usePullRefresh(scroll: RefObject<ScrollView | null>, onY?: (y: number) => void) {
  const qc = useQueryClient();
  const [phase, setPhase] = useState<Phase>("idle");
  const now = useRef<Phase>("idle");
  const pull = useRef(new Animated.Value(0)).current;
  const s = useRef({ y: PULL_ZONE, dragging: false, armed: false, settling: false, since: { app: 0 } as Stamp, moved: { app: 0 } as Stamp }).current;
  const seen = useRef(onY);
  seen.current = onY;

  const go = (p: Phase) => { now.current = p; setPhase(p); };
  /** Where the page rests: at its top, or a little open while the refresh runs. */
  const restY = () => (now.current === "busy" || now.current === "done" ? PULL_ZONE - HOLD : PULL_ZONE);
  const rest = (animated: boolean) => { s.settling = animated; scroll.current?.scrollTo({ y: restY(), animated }); };

  const track = (y: number, at: Stamp) => {
    if (Math.abs(y - s.y) > 0.5) s.moved = at;
    s.y = y;
    if (s.settling && y >= restY() - 1) s.settling = false;
    const depth = Math.max(0, PULL_ZONE - y);
    if (s.dragging && s.armed) {
      pull.setValue(Math.min(1, Math.max(0, depth - SLACK) / (TRIGGER - SLACK)));
      const ready = depth >= TRIGGER;
      if (ready !== (now.current === "ready")) {
        go(ready ? "ready" : "idle");
        if (ready) Haptics.selectionAsync().catch(() => {});
      }
    } else if (!s.dragging && !s.settling && y < restY() - 1) rest(false); // a fling stops at the top
  };

  const wired = useRef<{ y: Animated.Value; lift: Animated.AnimatedInterpolation<number>; gap: Animated.AnimatedInterpolation<number>; onScroll: (e: NativeSyntheticEvent<NativeScrollEvent>) => void } | null>(null);
  if (!wired.current) {
    const y = new Animated.Value(PULL_ZONE);
    const range = { inputRange: [0, PULL_ZONE], extrapolate: "clamp" as const };
    wired.current = {
      y,
      lift: y.interpolate({ ...range, outputRange: [-PULL_ZONE, 0] }),
      gap: y.interpolate({ ...range, outputRange: [PULL_ZONE, 0] }),
      onScroll: Animated.event([{ nativeEvent: { contentOffset: { y } } }], {
        useNativeDriver: true,
        listener: (e: NativeSyntheticEvent<NativeScrollEvent>) => {
          const at = e.nativeEvent.contentOffset.y;
          track(at, stamp(e));
          seen.current?.(at);
        },
      }),
    };
  }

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
    go("idle");
    pull.setValue(0);
    if (!s.dragging && s.y < PULL_ZONE - 1) rest(true); // the gap closes
  };

  const settle = () => {
    s.settling = false;
    if (!s.dragging && s.y < restY() - 1) rest(false);
  };

  return {
    phase,
    pull,
    /** Moves the header blocks up by the pull, so they stay where they are on screen. */
    lift: wired.current.lift,
    /** How far the gap under the search bar is open. */
    gap: wired.current.gap,
    onScroll: wired.current.onScroll,
    onBeginDrag(e: Drag) {
      const y = e.nativeEvent.contentOffset.y;
      s.dragging = true;
      s.settling = false;
      s.since = stamp(e);
      // Only a press-and-drag on a page already resting at its top is a pull.
      s.armed = Math.abs(y - PULL_ZONE) <= 2 && now.current === "idle" && between(s.moved, s.since) >= STILL_MS;
    },
    onEndDrag(e: Drag) {
      const y = e.nativeEvent.contentOffset.y;
      s.dragging = false;
      const fire = s.armed && now.current === "ready" && between(s.since, stamp(e)) >= MIN_PULL_MS;
      s.armed = false;
      if (fire) void run();
      else {
        if (now.current === "ready") go("idle");
        Animated.timing(pull, { toValue: 0, duration: 150, useNativeDriver: false }).start();
      }
      if (y < restY() - 1) rest(true);
    },
    settle,
  };
}

/**
 * The gap a pull opens under the search bar. It goes inside the search block,
 * behind its content: the header's colour and round corners slide down with the
 * page, and the spinner stays just under the search bar, uncovered as the gap
 * grows. `children` is the header's backdrop.
 */
export function PullGap({ gap, lift, pull, phase, color, children }: { gap: Animated.AnimatedInterpolation<number>; lift: Animated.AnimatedInterpolation<number>; pull: Animated.Value; phase: Phase; color: string; children: ReactNode }) {
  const on = phase === "busy" || phase === "done";
  return (
    <View pointerEvents="none" style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: -PULL_ZONE, overflow: "hidden" }}>
      <Animated.View style={{ position: "absolute", left: 0, right: 0, bottom: PULL_ZONE, height: PULL_ZONE + CORNER * 2, borderBottomLeftRadius: CORNER, borderBottomRightRadius: CORNER, overflow: "hidden", transform: [{ translateY: gap }] }}>
        {children}
        <Animated.View style={{ position: "absolute", left: 0, right: 0, bottom: -(MARK_TOP + MARK), height: MARK, alignItems: "center", justifyContent: "center", transform: [{ translateY: lift }] }}>
          {/* The spinner only once the refresh has really started: an arrow while the finger is still down */}
          <Animated.View style={{ opacity: on ? 1 : pull }}>
            {phase === "busy" ? <ActivityIndicator color={color} size={MARK} /> : <Icon name={phase === "done" ? "check" : phase === "ready" ? "chevronUp" : "chevronDown"} color={color} size={22} strokeWidth={2.6} />}
          </Animated.View>
        </Animated.View>
      </Animated.View>
    </View>
  );
}
