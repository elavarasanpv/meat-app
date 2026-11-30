import { Pressable, View } from "react-native";
import { AppText } from "./AppText";
import { Icon } from "./Icon";
import type { Slot } from "@/hooks/useOrders";
import { useT } from "@/i18n";
import { dayLabel, slotWindow } from "@/lib/format";
import { useTheme } from "@/theme";

type Quick = { minutes: number; fee: number };

/**
 * The delivery time, picked right above the bill so nobody places an order
 * without seeing it: Today or Tomorrow (which picks that day's first time),
 * then the time. `onQuick` opens
 * checkout, where quick delivery is chosen.
 */
export function SlotCard({ slots, slot, onPick, quick, onQuick }: { slots: Slot[] | undefined; slot?: Slot; onPick: (s: Slot) => void; quick?: Quick | null; onQuick: () => void }) {
  const { c } = useTheme();
  const t = useT();
  const days = (["today", "tomorrow"] as const).filter((d) => slots?.some((s) => s.day === d));
  // The day shown is always the picked time's day, so a tick is always in view.
  const shown = slot && days.includes(slot.day) ? slot.day : days[0];
  const pickDay = (d: Slot["day"]) => {
    const first = slots?.find((s) => s.day === d);
    if (first && d !== shown) onPick(first);
  };
  const times = (slots ?? []).filter((s) => s.day === shown);

  return (
    <View style={{ borderRadius: 20, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border, overflow: "hidden" }}>
      <View style={{ padding: 14, gap: 12 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <Icon name="clock" color={c.ink} size={18} />
          <AppText variant="subtitle" style={{ flex: 1 }}>{t("deliverAt")}</AppText>
          {days.length > 1 ? (
            <View style={{ flexDirection: "row", padding: 3, borderRadius: 999, backgroundColor: c.surface2 }}>
              {days.map((d) => {
                const on = d === shown;
                return (
                  <Pressable key={d} onPress={() => pickDay(d)} hitSlop={4} accessibilityRole="tab" accessibilityState={{ selected: on }} style={{ height: 28, paddingHorizontal: 12, borderRadius: 14, backgroundColor: on ? c.surface : "transparent", borderWidth: 1, borderColor: on ? c.border : "transparent", alignItems: "center", justifyContent: "center" }}>
                    <AppText variant="label" color={on ? c.ink : c.muted} style={{ fontSize: 12 }}>{t(d)}</AppText>
                  </Pressable>
                );
              })}
            </View>
          ) : days.length === 1 ? (
            <AppText variant="label" muted style={{ fontSize: 12 }}>{t(days[0])}</AppText>
          ) : null}
        </View>

        {!slots ? (
          <View style={{ height: 46, borderRadius: 14, backgroundColor: c.surface2 }} />
        ) : times.length === 0 ? (
          <AppText variant="caption" muted style={{ lineHeight: 17 }}>{t(quick ? "noSlotsQuick" : "noSlots")}</AppText>
        ) : (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {times.map((s) => {
              const on = slot?.startsAt === s.startsAt;
              return (
                <Pressable key={s.startsAt} onPress={() => onPick(s)} accessibilityRole="radio" accessibilityState={{ selected: on }} style={{ flexBasis: "47%", flexGrow: 1, height: 46, borderRadius: 14, borderWidth: 1.5, borderColor: on ? c.primary : c.border, backgroundColor: on ? c.tintSoft : c.surface, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, paddingHorizontal: 8 }}>
                  <View style={{ width: 18, height: 18, borderRadius: 9, borderWidth: on ? 0 : 1.5, borderColor: c.border, backgroundColor: on ? c.primary : "transparent", alignItems: "center", justifyContent: "center" }}>
                    {on ? <Icon name="check" color="#FFFFFF" size={11} strokeWidth={3} /> : null}
                  </View>
                  <AppText variant="bodyBold" color={on ? c.price : c.ink} numberOfLines={1} style={{ fontSize: 13.5 }}>{s.label}</AppText>
                </Pressable>
              );
            })}
          </View>
        )}
        {slot ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Icon name="truck" color={c.successText} size={15} />
            <AppText variant="caption" color={c.successText} style={{ flex: 1, fontSize: 12.5, lineHeight: 17 }}>
              {t("gt_arrives")}: <AppText variant="label" color={c.successText} style={{ fontSize: 12.5 }}>{dayLabel(slot.startsAt, { today: t("today"), tomorrow: t("tomorrow") })} · {slotWindow(slot.startsAt, slot.endsAt)}</AppText>
            </AppText>
          </View>
        ) : null}
      </View>
      {quick ? (
        <Pressable onPress={onQuick} accessibilityRole="button" style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 14, paddingVertical: 10, borderTopWidth: 1, borderTopColor: c.surface2 }}>
          <Icon name="scooter" color={c.primary} size={18} />
          <AppText variant="caption" color={c.price} style={{ flex: 1, lineHeight: 16 }}>{t("quickCartHint", { n: quick.minutes })} · {quick.fee > 0 ? t("quickExtra", { amt: quick.fee }) : t("quickNoExtra")}</AppText>
        </Pressable>
      ) : null}
    </View>
  );
}
