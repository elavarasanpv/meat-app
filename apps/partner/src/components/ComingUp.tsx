import { useEffect, useState } from "react";
import { View } from "react-native";
import { Icon } from "@/components/Icon";
import { clock, useSlotLabel } from "@/components/OrderCard";
import { useComing } from "@/hooks/useRider";
import { useT } from "@/i18n";
import { Txt, useC } from "@/ui";

/**
 * A heads-up for the rider: orders nearby shops are packing right now, per
 * shop and slot, with when to expect them. Nothing to tap; they ring as
 * offers once the shop is done.
 */
export function ComingUp({ online }: { online: boolean | undefined }) {
  const c = useC();
  const t = useT();
  const slotLabel = useSlotLabel();
  const coming = useComing(online).data ?? [];
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const h = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(h);
  }, []);
  if (!online || !coming.length) return null;

  return (
    <View style={{ gap: 10 }}>
      <View>
        <Txt bold size={17}>{t("comingTitle")}</Txt>
        <Txt size={12} muted>{t("comingHint")}</Txt>
      </View>
      {coming.map((g) => {
        const one = g.orders === 1;
        const title = t(g.vertical === "bakery" ? (one ? "comingBakeryOne" : "comingBakeryN") : g.vertical === "grocery" ? (one ? "comingGroceryOne" : "comingGroceryN") : one ? "comingMeatOne" : "comingMeatN").replace("{n}", String(g.orders));
        const allPacked = g.packed >= g.orders;
        const mins = g.expectedAt ? Math.ceil((new Date(g.expectedAt).getTime() - now) / 60_000) : null;
        const when = allPacked
          ? mins != null && mins > 0 ? t("comingSoon").replace("{m}", String(mins)) : t("comingAnyMoment")
          : [g.orders > 1 ? t("comingPacked").replace("{packed}", String(g.packed)).replace("{n}", String(g.orders)) : null, g.expectedAt ? t("comingBy").replace("{time}", clock(g.expectedAt)) : null].filter(Boolean).join(" · ");
        return (
          <View key={g.key} style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 10, paddingHorizontal: 14, borderRadius: 16, backgroundColor: c.infoBg }}>
            <Icon name="hourglass" color={c.info} size={22} />
            <View style={{ flex: 1 }}>
              <Txt bold size={14} color={c.info}>{title}</Txt>
              <Txt size={12} color={c.info}>{[g.shopName, g.slot ? slotLabel({ starts_at: g.slot.startsAt, ends_at: g.slot.endsAt }) : null].filter(Boolean).join(" · ")}</Txt>
              {when ? <Txt size={12} color={c.info}>{when}</Txt> : null}
            </View>
          </View>
        );
      })}
    </View>
  );
}
