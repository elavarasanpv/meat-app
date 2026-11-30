import { useT } from "@/i18n";
import type { RiderOrder } from "@/hooks/useRider";
import { PackReminder } from "./PackReminder";

/** In the last minutes of the slot the banner turns red. */
const HURRY_MIN = 15;
/** Orders the rider still has to take to the door. */
const TO_DELIVER = ["RIDER_ASSIGNED", "PICKED_UP", "OUT_FOR_DELIVERY"];

function clock(iso: string) {
  return new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" }).toLowerCase();
}

/**
 * The rider's running clock: every slot order in hand has to be at the door
 * before its slot ends. One banner for the slot that ends first, with the
 * number of orders, the time left counting down and a bar that runs out;
 * red in the last minutes and once the time is over.
 */
export function DeliverBanner({ orders, onPress }: { orders: RiderOrder[]; onPress?: () => void }) {
  const t = useT();
  const due = orders
    .filter((o) => TO_DELIVER.includes(o.status) && !o.is_quick && o.delivery_slots)
    .sort((a, b) => a.delivery_slots!.ends_at.localeCompare(b.delivery_slots!.ends_at));
  const slot = due[0]?.delivery_slots;
  if (!slot) return null;
  const count = due.filter((o) => o.delivery_slots!.ends_at === slot.ends_at).length;
  // Running from the moment the rider has the orders, even before the slot opens.
  const from = new Date(Math.min(new Date(slot.starts_at).getTime(), Date.now() - 1000)).toISOString();
  return (
    <PackReminder
      readyBy={slot.ends_at}
      remindAt={from}
      label={t("deliverBy")}
      title={t(count === 1 ? "deliverBannerOne" : "deliverBannerN").replace("{n}", String(count)).replace("{time}", clock(slot.ends_at))}
      words={{ sub: t("deliverBannerSub").replace("{slot}", `${clock(slot.starts_at)} – ${clock(slot.ends_at)}`), lateTitle: t("deliverLateTitle"), lateSub: t("deliverLateSub") }}
      soonMin={HURRY_MIN}
      icon="rider"
      onPress={onPress}
    />
  );
}
