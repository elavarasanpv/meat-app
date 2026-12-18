import { Pressable, ScrollView, View } from "react-native";
import { AppText } from "./AppText";
import { Icon } from "./Icon";
import { prepWords, type BakerySlot, type BasketTiming } from "@/hooks/useBakery";
import { useLocalName, useT } from "@/i18n";
import { dayLabel, slotWindow } from "@/lib/format";
import { useCart } from "@/store/cart";
import { useTheme } from "@/theme";

/** "Sat" for an India calendar day (YYYY-MM-DD). */
const weekday = (date: string) => new Date(`${date}T12:00:00+05:30`).toLocaleDateString("en-IN", { weekday: "short", timeZone: "Asia/Kolkata" });

/**
 * The delivery time of a bakery basket: the days it can be ordered for across
 * the top (a cake can be booked days ahead), then that day's times. Only times
 * the basket can be ready for are listed, so the earliest one already allows
 * for the preparation time. The whole basket comes in one delivery, so the
 * card says which item the time waits for ("Black Forest Cake (Heart) takes
 * 4 hours to make") and that the rest comes with it; a basket taken from the
 * shelf says there is nothing to wait for.
 */
export function BakerySlotCard({ slots, slot, timing, loading, onPick }: { slots: BakerySlot[] | undefined; slot?: BakerySlot; timing: BasketTiming | null; loading?: boolean; onPick: (s: BakerySlot) => void }) {
  const { c } = useTheme();
  const t = useT();
  const names = { today: t("today"), tomorrow: t("tomorrow") };
  const dates = [...new Set((slots ?? []).map((s) => s.date))];
  const shown = slot && dates.includes(slot.date) ? slot.date : dates[0];
  const times = (slots ?? []).filter((s) => s.date === shown);
  const pickDay = (d: string) => {
    const first = slots?.find((s) => s.date === d);
    if (first && d !== shown) onPick(first);
  };
  const prep = timing?.prepMinutes ? prepWords(timing.prepMinutes, { min: t("bk_min"), hour: t("bk_hour"), hours: t("bk_hours") }) : null;
  const localName = useLocalName();
  const items = useCart((st) => st.baskets.bakery);
  // The item the delivery waits for, named with what was picked for it: "Black Forest Cake (1 kg, Heart)".
  const slow = timing?.slowItem ? items.find((i) => (i.masterId ?? i.productId) === timing.slowItem) : undefined;
  const slowPicks = slow ? [slow.packSize, ...(slow.choiceLines ?? []).map((l) => localName({ name: l.choice, name_ta: l.choiceTa }))].filter(Boolean).join(", ") : "";
  const slowName = slow ? `${localName({ name: slow.name, name_ta: slow.nameTa })}${slowPicks ? ` (${slowPicks})` : ""}` : null;
  const first = slots?.[0];
  const fromShelf = !prep && (timing?.readyItems?.length ?? 0) > 0;
  // A limited item that is sold out for today: the order comes from its next batch.
  const laterLine = timing?.laterItems?.length ? items.find((i) => timing.laterItems!.some((l) => l.masterProductId === (i.masterId ?? i.productId))) : undefined;
  const laterName = laterLine ? localName({ name: laterLine.name, name_ta: laterLine.nameTa }) : null;

  return (
    <View style={{ borderRadius: 20, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border, padding: 14, gap: 12 }}>
      <View style={{ gap: 2 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <Icon name="clock" color={c.ink} size={18} />
          <AppText variant="subtitle" style={{ flex: 1 }}>{t("deliverAt")}</AppText>
        </View>
        {prep && !slowName ? <AppText variant="caption" muted style={{ lineHeight: 17 }}>{t("bk_prepLine", { time: prep })}</AppText> : null}
        {fromShelf ? <AppText variant="caption" color={c.successText} style={{ lineHeight: 17 }}>{t("bk_shelfLine")}</AppText> : null}
      </View>

      {prep && slowName && !timing?.blocked ? (
        <View style={{ gap: 3, padding: 12, borderRadius: 14, backgroundColor: c.tintSoft, borderWidth: 1, borderColor: c.tint }}>
          {first ? (
            <AppText variant="bodyBold" style={{ fontSize: 13.5, lineHeight: 19 }}>
              {t("bk_earliest")}: {dayLabel(first.startsAt, names)} · {slotWindow(first.startsAt, first.endsAt)}
            </AppText>
          ) : null}
          <AppText variant="caption" muted style={{ lineHeight: 18 }}>
            {t("bk_waitsFor", { name: slowName, time: prep })}
            {items.length > 1 ? ` ${t("bk_waitsOthers")}` : ""}
          </AppText>
        </View>
      ) : null}

      {laterName && !timing?.blocked ? (
        <View style={{ gap: 3, padding: 12, borderRadius: 14, backgroundColor: c.tintSoft, borderWidth: 1, borderColor: c.tint }}>
          {first && !(prep && slowName) ? (
            <AppText variant="bodyBold" style={{ fontSize: 13.5, lineHeight: 19 }}>
              {t("bk_earliest")}: {dayLabel(first.startsAt, names)} · {slotWindow(first.startsAt, first.endsAt)}
            </AppText>
          ) : null}
          <AppText variant="caption" muted style={{ lineHeight: 18 }}>{t("bk_laterLine", { name: laterName })}</AppText>
        </View>
      ) : null}

      {timing?.blocked ? (
        <View style={{ gap: 4, padding: 12, borderRadius: 14, backgroundColor: c.tintSoft, borderWidth: 1, borderColor: c.tint }}>
          <AppText variant="bodyBold" style={{ fontSize: 13.5 }}>{t("bk_partyOrder")}</AppText>
          <AppText variant="caption" muted style={{ lineHeight: 17 }}>{timing.blocked}</AppText>
        </View>
      ) : !slots || loading ? (
        <View style={{ height: 46, borderRadius: 14, backgroundColor: c.surface2 }} />
      ) : dates.length === 0 ? (
        <AppText variant="caption" muted style={{ lineHeight: 17 }}>{t("bk_noTimes")}</AppText>
      ) : (
        <>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            {dates.map((d) => {
              const on = d === shown;
              const label = dayLabel(`${d}T12:00:00+05:30`, names);
              return (
                <Pressable key={d} onPress={() => pickDay(d)} accessibilityRole="tab" accessibilityState={{ selected: on }} style={{ minWidth: 66, height: 50, paddingHorizontal: 12, borderRadius: 14, borderWidth: 1.5, borderColor: on ? c.primary : c.border, backgroundColor: on ? c.tint : c.surface, alignItems: "center", justifyContent: "center" }}>
                  <AppText variant="bodyBold" color={on ? c.primary : c.ink} numberOfLines={1} style={{ fontSize: 13 }}>{label}</AppText>
                  <AppText variant="caption" muted numberOfLines={1} style={{ fontSize: 10.5, lineHeight: 13 }}>{weekday(d)}</AppText>
                </Pressable>
              );
            })}
          </ScrollView>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {times.map((s) => {
              const on = slot?.startsAt === s.startsAt;
              return (
                <Pressable key={s.startsAt} onPress={() => onPick(s)} accessibilityRole="radio" accessibilityState={{ selected: on }} style={{ flexBasis: "47%", flexGrow: 1, height: 46, borderRadius: 14, borderWidth: 1.5, borderColor: on ? c.primary : c.border, backgroundColor: on ? c.tintSoft : c.surface, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, paddingHorizontal: 8 }}>
                  <View style={{ width: 18, height: 18, borderRadius: 9, borderWidth: on ? 0 : 1.5, borderColor: c.border, backgroundColor: on ? c.primary : "transparent", alignItems: "center", justifyContent: "center" }}>
                    {on ? <Icon name="check" color="#FFFFFF" size={11} strokeWidth={3} /> : null}
                  </View>
                  <AppText variant="bodyBold" color={on ? c.price : c.ink} numberOfLines={1} style={{ fontSize: 13.5 }}>{slotWindow(s.startsAt, s.endsAt)}</AppText>
                </Pressable>
              );
            })}
          </View>
          {slot ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Icon name="truck" color={c.successText} size={15} />
              <AppText variant="caption" color={c.successText} style={{ flex: 1, fontSize: 12.5, lineHeight: 17 }}>
                {t("gt_arrives")}: <AppText variant="label" color={c.successText} style={{ fontSize: 12.5 }}>{dayLabel(slot.startsAt, names)} · {slotWindow(slot.startsAt, slot.endsAt)}</AppText>
              </AppText>
            </View>
          ) : null}
        </>
      )}
    </View>
  );
}

/**
 * The cancel rule a large cake or a bulk order comes with: the customer ticks
 * it before the order can be placed. Shown only when the basket needs it.
 */
export function NoCancelAgree({ timing, agreed, onToggle }: { timing: BasketTiming | null; agreed: boolean; onToggle: () => void }) {
  const { c } = useTheme();
  const t = useT();
  if (!timing || (!timing.large && !timing.bulk)) return null;
  return (
    <Pressable onPress={onToggle} accessibilityRole="checkbox" accessibilityState={{ checked: agreed }} style={{ flexDirection: "row", gap: 12, padding: 14, borderRadius: 20, backgroundColor: agreed ? c.tintSoft : c.surface, borderWidth: 1.5, borderColor: agreed ? c.primary : c.border }}>
      <View style={{ width: 24, height: 24, borderRadius: 7, borderWidth: agreed ? 0 : 2, borderColor: c.border, backgroundColor: agreed ? c.primary : "transparent", alignItems: "center", justifyContent: "center", marginTop: 1 }}>
        {agreed ? <Icon name="check" color="#FFFFFF" size={15} strokeWidth={3} /> : null}
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <AppText variant="bodyBold" style={{ fontSize: 14 }}>{t(timing.large ? "bk_agreeLargeTitle" : "bk_agreeBulkTitle")}</AppText>
        <AppText variant="caption" muted style={{ lineHeight: 18 }}>{t("bk_agreeBody")}</AppText>
      </View>
    </Pressable>
  );
}
