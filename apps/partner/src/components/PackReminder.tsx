import { useEffect, useRef, useState } from "react";
import { Animated, Easing, Pressable, View } from "react-native";
import * as Haptics from "expo-haptics";
import { useT } from "@/i18n";
import { Txt, useC } from "@/ui";
import { Icon, type IconName } from "./Icon";
import { ReadyBy, SOON_MIN } from "./ReadyBy";

/** Servers that do not say when the reminders begin: this long before the pack-by time. */
const REMIND_BEFORE_MIN = 15;

export type PackPhase = "calm" | "now" | "soon" | "late";

/** When the "time to pack" reminder begins for a slot order. */
export function packRemindFrom(readyBy: string, remindAt?: string | null) {
  return remindAt ? new Date(remindAt).getTime() : new Date(readyBy).getTime() - REMIND_BEFORE_MIN * 60_000;
}

/** calm (not time yet) → now (reminder running) → soon (last minutes) → late. */
export function packPhase(readyBy: string, remindAt: string | null | undefined, now: number, soonMin = SOON_MIN): PackPhase {
  const due = new Date(readyBy).getTime();
  if (now >= due) return "late";
  if (now < packRemindFrom(readyBy, remindAt)) return "calm";
  return due - now <= soonMin * 60_000 ? "soon" : "now";
}

function clock(iso: string) {
  return new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" }).toLowerCase();
}

/** 754 s → "12:34"; past an hour "1:02:34". */
function mmss(totalSec: number) {
  const s = Math.max(0, Math.floor(totalSec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const two = (n: number) => String(n).padStart(2, "0");
  return h ? `${h}:${two(m)}:${two(s % 60)}` : `${two(m)}:${two(s % 60)}`;
}

/**
 * A slot order's "Pack by" time. Until the reminder time it is the quiet green
 * pill; from then on it is a reminder card with a bell that rings, a clock
 * that counts down every second and a bar that runs out: amber, red in the
 * last minutes, solid red once the time is over. The phone buzzes at each
 * change. `title` and `onPress` turn it into the Home banner for all orders.
 * The rider's "Deliver by" banner is the same card with its own words (`words`).
 */
export function PackReminder({
  readyBy,
  remindAt,
  label,
  title,
  onPress,
  words,
  soonMin = SOON_MIN,
  icon = "bell",
}: {
  readyBy: string;
  remindAt?: string | null;
  /** Words of the quiet pill ("Pack by"). */
  label: string;
  title?: string;
  onPress?: () => void;
  /** Other words under the title and once the time is over (the rider's banner). */
  words?: { sub: string; lateTitle: string; lateSub: string };
  /** Minutes before the time at which the card turns red. */
  soonMin?: number;
  icon?: IconName;
}) {
  const c = useC();
  const t = useT();
  const [now, setNow] = useState(Date.now());
  const phase = packPhase(readyBy, remindAt, now, soonMin);
  const running = phase !== "calm";
  const ring = useRef(new Animated.Value(0)).current;
  const prev = useRef<PackPhase | null>(null);

  // Every second while the reminder runs, so the clock is seen moving.
  useEffect(() => {
    const h = setInterval(() => setNow(Date.now()), running ? 1000 : 15_000);
    return () => clearInterval(h);
  }, [running]);

  useEffect(() => {
    if (prev.current !== null && prev.current !== phase && phase !== "calm") {
      Haptics.notificationAsync(phase === "late" ? Haptics.NotificationFeedbackType.Error : Haptics.NotificationFeedbackType.Warning).catch(() => {});
    }
    prev.current = phase;
  }, [phase]);

  // The ring going out from the bell: slow at first, quick in the last minutes.
  useEffect(() => {
    if (!running) return;
    ring.setValue(0);
    const loop = Animated.loop(Animated.timing(ring, { toValue: 1, duration: phase === "now" ? 1600 : 900, easing: Easing.out(Easing.quad), useNativeDriver: true }));
    loop.start();
    return () => loop.stop();
  }, [running, phase, ring]);

  if (!running) return title ? null : <ReadyBy readyBy={readyBy} label={label} />;

  const due = new Date(readyBy).getTime();
  const from = packRemindFrom(readyBy, remindAt);
  const late = phase === "late";
  const bg = late ? c.danger : phase === "soon" ? c.tint : c.warningBg;
  const fg = late ? "#FFFFFF" : phase === "soon" ? c.danger : c.warning;
  const left = Math.min(1, Math.max(0, (due - now) / Math.max(1, due - from)));

  const body = (
    <View style={{ borderRadius: 18, backgroundColor: bg, borderWidth: late ? 0 : 1.5, borderColor: fg, padding: 14, gap: 12 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <View style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
          <Animated.View
            style={{
              position: "absolute",
              width: 44,
              height: 44,
              borderRadius: 22,
              backgroundColor: fg,
              opacity: ring.interpolate({ inputRange: [0, 1], outputRange: [0.35, 0] }),
              transform: [{ scale: ring.interpolate({ inputRange: [0, 1], outputRange: [0.7, 1.35] }) }],
            }}
          />
          <View style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: late ? "#FFFFFF" : fg, alignItems: "center", justifyContent: "center" }}>
            <Icon name={icon} color={late ? c.danger : "#FFFFFF"} size={icon === "rider" ? 22 : 18} strokeWidth={2.4} />
          </View>
        </View>
        <View style={{ flex: 1, gap: 1 }}>
          <Txt bold size={16} color={fg}>{late ? words?.lateTitle ?? (title ? t("packBannerLate") : t("packLateTitle")) : title ?? t("packNowTitle")}</Txt>
          <Txt size={13} color={fg}>{late ? words?.lateSub ?? t("packLateSub") : words?.sub ?? t("packNowSub").replace("{time}", clock(readyBy))}</Txt>
        </View>
        <View style={{ alignItems: "flex-end" }}>
          <Txt bold size={24} color={fg} style={{ fontVariant: ["tabular-nums"] }}>{late ? `+${mmss((now - due) / 1000)}` : mmss((due - now) / 1000)}</Txt>
          <Txt bold size={11} color={fg}>{late ? t("lateWord") : t("packLeft")}</Txt>
        </View>
        {onPress ? <Icon name="chevronRight" color={fg} size={18} /> : null}
      </View>
      {late ? null : (
        <View style={{ height: 6, borderRadius: 3, backgroundColor: c.surface, overflow: "hidden" }}>
          <View style={{ width: `${left * 100}%`, height: 6, borderRadius: 3, backgroundColor: fg }} />
        </View>
      )}
    </View>
  );

  return onPress ? (
    <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => ({ opacity: pressed ? 0.85 : 1 })}>
      {body}
    </Pressable>
  ) : (
    body
  );
}
