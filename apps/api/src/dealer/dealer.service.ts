import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import type { DealerAcceptInput, DealerRejectInput, ItemPhotoInput, ItemUnavailableInput, MarketPriceInput, ShopCantDoInput, ShopClosedDayInput, ShopStateInput, StockInput, WeighItemInput } from "@thanjozmart/shared";
import { DELIVERY_FEE, FREE_DELIVERY_ABOVE, NO_APP_CHARGE, appChargeBasis, appChargeFor, effectiveAppCharge, slotSendAt } from "@thanjozmart/shared";
import type { AppChargeMode, AppChargeRule } from "@thanjozmart/shared";
import { SupabaseService } from "../supabase.service";
import { withProductShapes } from "../orders/item-shape";
import { PushService } from "../push/push.service";
import { OffersService } from "../offers/offers.service";
import { OrdersService } from "../orders/orders.service";
import { AssignmentService, BAKERY_PREP_DEFAULT_MIN, BAKERY_READY_LEAD_MIN, istDay } from "./assignment.service";
import { RiderRingService } from "./rider-ring.service";
import { BatchService } from "./batch.service";

/** Statuses during which the shop is still working on the order. */
/** Orders the shop still sees: from the offer until the rider collects it. */
const SHOP_ACTIVE = ["DEALER_ASSIGNED", "ACCEPTED", "PACKING", "PACKED", "RIDER_ASSIGNED"];
/** A meat order with no slot to pack for (quick delivery) is due this long after the shop accepts. */
const MEAT_READY_MIN = 20;
/** How far ahead a shop can mark a day closed. */
const CLOSED_DAYS_AHEAD = 60;
/** Longest stretch of days one close can cover. */
const CLOSED_RANGE_MAX = 31;

@Injectable()
export class DealerService {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly orders: OrdersService,
    private readonly assignment: AssignmentService,
    private readonly push: PushService,
    private readonly offers: OffersService,
    private readonly ring: RiderRingService,
    private readonly batch: BatchService,
  ) {}

  /** The caller's dealer row, or 403. */
  async resolveDealer(profileId: string) {
    const { data } = await this.supabase.admin
      .from("dealers")
      .select("id, profile_id, shop_name, store_type, is_open, closed_until, lat, lng, cover_path")
      .eq("profile_id", profileId)
      .eq("is_active", true)
      .maybeSingle();
    if (!data) throw new ForbiddenException("Not a dealer");
    return data;
  }

  /** The app charge rule for this shop: its own value, else the vertical's default. */
  async appChargeRule(dealerId: string, vertical: string): Promise<AppChargeRule> {
    const db = this.supabase.admin;
    const [{ data: shop }, { data: v }] = await Promise.all([
      db.from("dealers").select("app_charge_mode, app_charge_value").eq("id", dealerId).maybeSingle(),
      db.from("verticals").select("app_charge_mode, app_charge_value").eq("type", vertical).maybeSingle(),
    ]);
    const fallback = v ? { mode: v.app_charge_mode as AppChargeMode, value: Number(v.app_charge_value) } : NO_APP_CHARGE;
    return effectiveAppCharge(shop, fallback);
  }

  /** The dealer's open orders with items, priced at the SHOP price. */
  async listOrders(dealerId: string) {
    const db = this.supabase.admin;
    // Offers still waiting on this dealer, with the time each was made (the 5-minute mark counts from there).
    const { data: pending } = await db
      .from("order_assignments")
      .select("order_id, deadline_at")
      .eq("dealer_id", dealerId)
      .eq("outcome", "pending");
    const deadlines = new Map((pending ?? []).map((p) => [p.order_id as string, p.deadline_at as string]));
    const offered = [...deadlines.keys()];
    const { data: orders, error } = await db
      .from("orders")
      .select(
        "id, display_id, status, vertical_type, is_quick, batch_id, ready_by, est_amount, app_charge, app_charge_basis, discount_amount, discount_shop_share, customer_coupon_id, created_at, items_added_at, rider_id, delivery_slots(starts_at, ends_at), order_items(id, product_id, master_product_id, requested_kg, actual_kg, size, notes, unavailable, unit_price_per_kg, shop_unit_price, is_free, was_price, products(name, name_ta, unit, image_path), master_products(name, name_ta, unit, image_path, brand, pack_size, mrp))",
      )
      .or(this.visibleTo(dealerId, offered))
      .order("created_at", { ascending: false });
    if (error) throw new BadRequestException(error.message);

    // Shop (cost) prices for this dealer; fall back to the selling price.
    const { data: prices } = await db.from("dealer_products").select("product_id, price_per_kg").eq("dealer_id", dealerId);
    const shopPrice = new Map((prices ?? []).map((p) => [p.product_id, p.price_per_kg == null ? null : Number(p.price_per_kg)]));

    // Scale photo already taken for each item (latest per item).
    const ids = (orders ?? []).map((o) => o.id);
    const { data: proofs } = ids.length
      ? await db.from("order_proofs").select("order_item_id, photo_path, created_at").in("order_id", ids).eq("type", "packed").order("created_at")
      : { data: [] as { order_item_id: string | null; photo_path: string }[] };
    const photoOf = new Map((proofs ?? []).filter((p) => p.order_item_id).map((p) => [p.order_item_id as string, p.photo_path]));

    // Who is coming to collect: name, phone and vehicle of the assigned rider.
    const riderIds = [...new Set((orders ?? []).map((o) => o.rider_id).filter(Boolean))] as string[];
    const { data: riders } = riderIds.length
      ? await db.from("delivery_partners").select("id, vehicle, profiles(full_name, phone)").in("id", riderIds)
      : { data: [] as { id: string; vehicle: string | null; profiles: unknown }[] };
    const riderOf = new Map(
      (riders ?? []).map((r) => {
        const p = r.profiles as unknown as { full_name: string | null; phone: string | null } | null;
        return [r.id, { name: p?.full_name ?? null, phone: p?.phone ? `+${p.phone}` : null, vehicle: r.vehicle }];
      }),
    );

    // Grocery offers not yet accepted show what the app charge will be under today's rule
    // (orders accepted before the charge existed have none).
    const groceryRule = (orders ?? []).some((o) => o.vertical_type === "grocery" && o.status === "DEALER_ASSIGNED") ? await this.appChargeRule(dealerId, "grocery") : null;
    const bakeryRule = (orders ?? []).some((o) => o.vertical_type === "bakery" && o.status === "DEALER_ASSIGNED") ? await this.appChargeRule(dealerId, "bakery") : null;

    // Bakery: which orders are custom cakes (made from a customer's design, advance already paid to the shop).
    // Asked separately and only for a bakery, so every other shop's list is read exactly as before.
    const cakeOf = new Map<string, { requestId: string; advance: number }>();
    const bakeryIds = (orders ?? []).filter((o) => o.vertical_type === "bakery").map((o) => o.id as string);
    // What the customer chose on each bakery line (flavour, shape, egg or eggless, the words on
    // the cake), whether it comes from the shelf, and what is inside a combo.
    type BakeryLine = { choices: unknown; egg_choice: string | null; cake_message: string | null; from_ready: boolean; combo_parts: unknown };
    const bakeryLine = new Map<string, BakeryLine>();
    const prepOf = new Map<string, number | null>();
    if (bakeryIds.length) {
      const [{ data: cakes }, { data: lines }, { data: preps }] = await Promise.all([
        db.from("orders").select("id, cake_request_id, advance_paid").in("id", bakeryIds).not("cake_request_id", "is", null),
        db.from("order_items").select("id, choices, egg_choice, cake_message, from_ready, combo_parts").in("order_id", bakeryIds),
        db.from("orders").select("id, prep_minutes").in("id", bakeryIds),
      ]);
      for (const x of cakes ?? []) cakeOf.set(x.id as string, { requestId: x.cake_request_id as string, advance: Number(x.advance_paid ?? 0) });
      for (const l of lines ?? []) bakeryLine.set(l.id as string, { choices: l.choices, egg_choice: l.egg_choice as string | null, cake_message: l.cake_message as string | null, from_ready: !!l.from_ready, combo_parts: l.combo_parts });
      for (const x of preps ?? []) prepOf.set(x.id as string, x.prep_minutes == null ? null : Number(x.prep_minutes));
    }

    // Slot orders in hand: when the "time to pack" reminders begin (the slot's "Remind shop" setting).
    const remindFrom = new Map<string, string>();
    for (const o of orders ?? []) {
      const slot = (Array.isArray(o.delivery_slots) ? o.delivery_slots[0] : o.delivery_slots) as { starts_at: string; ends_at: string } | null;
      if (!slot || o.is_quick || !o.ready_by || (o.status !== "ACCEPTED" && o.status !== "PACKING")) continue;
      // Bakery: reminded shortly before riders are called for the delivery time.
      if (o.vertical_type === "bakery") {
        remindFrom.set(o.id, new Date(slotSendAt(slot.starts_at).getTime() - 30 * 60_000).toISOString());
        continue;
      }
      const rules = await this.assignment.slotRules(slot.starts_at);
      const from = Math.min(new Date(slot.ends_at).getTime() - rules.remindMin * 60_000, new Date(o.ready_by).getTime());
      remindFrom.set(o.id, new Date(from).toISOString());
    }

    return (orders ?? []).map(({ rider_id, customer_coupon_id, discount_amount, discount_shop_share, ...o }) => {
      const items = withProductShapes(o.order_items as Record<string, unknown>[]).map((it) => ({
        ...it,
        // grocery lines snapshot the shop price; meat reads the current dealer_products price
        shop_price_per_kg: it.shop_unit_price != null ? Number(it.shop_unit_price) : shopPrice.get(it.product_id as string) ?? Number(it.unit_price_per_kg),
        photo_path: photoOf.get(it.id as string) ?? null,
        ...(bakeryLine.has(it.id as string) ? bakeryLineShape(bakeryLine.get(it.id as string)!) : {}),
      }));
      let appCharge = o.app_charge == null ? null : Number(o.app_charge);
      let basis = o.app_charge_basis as string | null;
      if (appCharge == null && o.vertical_type === "grocery" && o.status === "DEALER_ASSIGNED" && groceryRule) {
        const t = lineTotals(items);
        appCharge = appChargeFor(groceryRule, t.items, t.shop);
        basis = appChargeBasis(groceryRule) || null;
      }
      if (appCharge == null && o.vertical_type === "bakery" && o.status === "DEALER_ASSIGNED" && bakeryRule) {
        const t = lineTotals(items);
        appCharge = appChargeFor(bakeryRule, t.items, t.shop);
        basis = appChargeBasis(bakeryRule) || null;
      }
      return {
        ...o,
        app_charge: appCharge ?? 0,
        app_charge_basis: basis,
        // a next-order coupon the shop gave: it comes off the shop's amount (nothing when Thanjoz Mart pays)
        offer_discount: customer_coupon_id ? Number(discount_shop_share ?? discount_amount ?? 0) : 0,
        rider: rider_id ? riderOf.get(rider_id) ?? null : null,
        accept_deadline: deadlines.get(o.id) ?? null,
        pack_remind_at: remindFrom.get(o.id) ?? null,
        cake_request_id: cakeOf.get(o.id)?.requestId ?? null,
        advance_paid: cakeOf.get(o.id)?.advance ?? 0,
        ...(o.vertical_type === "bakery" ? { prep_minutes: prepOf.get(o.id) ?? null } : {}),
        order_items: items,
      };
    });
  }

  /** Today at a glance: counts per stage and today's sales at shop prices. */
  async summary(dealerId: string) {
    const db = this.supabase.admin;
    const dayStart = new Date();
    dayStart.setHours(0, 0, 0, 0);
    const { data: pending } = await db.from("order_assignments").select("order_id").eq("dealer_id", dealerId).eq("outcome", "pending");
    const [{ data: active }, { data: today }] = await Promise.all([
      db.from("orders").select("status").or(this.visibleTo(dealerId, (pending ?? []).map((p) => p.order_id as string))),
      db
        .from("orders")
        .select("status, app_charge, discount_amount, discount_shop_share, customer_coupon_id, order_items(product_id, requested_kg, actual_kg, unavailable, shop_unit_price)")
        .eq("dealer_id", dealerId)
        .gte("created_at", dayStart.toISOString()),
    ]);
    const shopPrice = await this.shopPrices(dealerId);
    const count = (s: string[]) => (active ?? []).filter((o) => s.includes(o.status)).length;
    let doneCount = 0;
    let sales = 0;
    let appCharge = 0;
    let offerDiscount = 0;
    for (const o of today ?? []) {
      // PLACED: still waiting for its slot, not this shop's order yet.
      if (["PLACED", "CANCELLED", "RETURNED", "REFUNDED", "DELIVERY_FAILED"].includes(o.status)) continue;
      doneCount += 1;
      for (const it of o.order_items as { product_id: string; requested_kg: number; actual_kg: number | null; unavailable: boolean; shop_unit_price: number | null }[]) {
        if (it.unavailable) continue;
        // grocery lines carry their shop price; meat reads the shop's current price
        const price = it.shop_unit_price != null ? Number(it.shop_unit_price) : shopPrice.get(it.product_id) ?? 0;
        sales += Math.round(price * Number(it.actual_kg ?? it.requested_kg));
      }
      appCharge += Number(o.app_charge ?? 0);
      if (o.customer_coupon_id) offerDiscount += Number(o.discount_shop_share ?? o.discount_amount ?? 0);
    }
    return {
      newCount: count(["DEALER_ASSIGNED"]),
      inProgressCount: count(["ACCEPTED", "PACKING"]),
      readyCount: count(["PACKED", "RIDER_ASSIGNED"]),
      todayOrders: doneCount,
      // items at the shop's price, what the shop gives the app, and what is left
      todayItems: sales,
      todayAppCharge: appCharge,
      todayOfferDiscount: offerDiscount,
      todaySales: sales - appCharge - offerDiscount,
    };
  }

  /** Finished orders (delivered / cancelled …), newest first, with the shop's amount. */
  async history(dealerId: string, limit = 50) {
    const db = this.supabase.admin;
    const { data, error } = await db
      .from("orders")
      .select("id, display_id, status, created_at, app_charge, discount_amount, discount_shop_share, customer_coupon_id, order_items(product_id, requested_kg, actual_kg, unavailable, shop_unit_price, products(name, name_ta), master_products(name, name_ta))")
      .eq("dealer_id", dealerId)
      .not("status", "in", `(${["PLACED", ...SHOP_ACTIVE].join(",")})`)
      .order("created_at", { ascending: false })
      .limit(limit);
    if (error) throw new BadRequestException(error.message);
    const shopPrice = await this.shopPrices(dealerId);
    return (data ?? []).map((o) => {
      const items = withProductShapes(o.order_items as unknown as { product_id: string; requested_kg: number; actual_kg: number | null; unavailable: boolean; shop_unit_price: number | null; products: { name: string; name_ta: string | null } | null; master_products: { name: string; name_ta: string | null } | null }[]);
      const shopAmount = items
        .filter((i) => !i.unavailable)
        .reduce((s, i) => s + Math.round((i.shop_unit_price != null ? Number(i.shop_unit_price) : shopPrice.get(i.product_id) ?? 0) * Number(i.actual_kg ?? i.requested_kg)), 0);
      const appCharge = Number(o.app_charge ?? 0);
      const offerDiscount = o.customer_coupon_id ? Number(o.discount_shop_share ?? o.discount_amount ?? 0) : 0;
      return { id: o.id, display_id: o.display_id, status: o.status, created_at: o.created_at, shop_amount: shopAmount - appCharge - offerDiscount, app_charge: appCharge, offer_discount: offerDiscount, items: items.map((i) => i.products) };
    });
  }

  /**
   * Coming up: slot orders (meat or grocery) waiting for their slot that are
   * kept for this shop. They reach the shop 15 minutes before the slot starts.
   * Until then the shop only sees how many per slot: no items, so nothing is
   * cut or packed early, no customer details, and nothing to accept yet.
   */
  async upcoming(dealerId: string) {
    const { data, error } = await this.supabase.admin
      .from("orders")
      .select("id, delivery_slots!inner(starts_at, ends_at)")
      .eq("dealer_id", dealerId)
      .eq("status", "PLACED")
      .in("vertical_type", ["meat", "grocery"])
      .eq("is_quick", false);
    if (error) throw new BadRequestException(error.message);
    const slots = new Map<string, { startsAt: string; endsAt: string; sendAt: string; orders: number }>();
    const now = Date.now();
    for (const o of data ?? []) {
      const slot = (Array.isArray(o.delivery_slots) ? o.delivery_slots[0] : o.delivery_slots) as { starts_at: string; ends_at: string } | null;
      if (!slot) continue;
      const sendAt = slotSendAt(slot.starts_at);
      // Due already: it is on its way to the New tab.
      if (sendAt.getTime() <= now) continue;
      const g = slots.get(slot.starts_at) ?? { startsAt: slot.starts_at, endsAt: slot.ends_at, sendAt: sendAt.toISOString(), orders: 0 };
      g.orders += 1;
      slots.set(slot.starts_at, g);
    }
    return [...slots.values()].sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  }

  /**
   * What a shop sees: orders offered to it and not answered yet (it may be one
   * of several shops shown the same order), and orders it accepted.
   */
  private visibleTo(dealerId: string, offeredIds: string[]) {
    const mine = `and(dealer_id.eq.${dealerId},status.in.(${SHOP_ACTIVE.filter((s) => s !== "DEALER_ASSIGNED").join(",")}))`;
    return offeredIds.length ? `${mine},and(id.in.(${offeredIds.join(",")}),status.eq.DEALER_ASSIGNED)` : mine;
  }

  private async shopPrices(dealerId: string) {
    const { data } = await this.supabase.admin.from("dealer_products").select("product_id, price_per_kg").eq("dealer_id", dealerId);
    return new Map((data ?? []).map((p) => [p.product_id as string, Number(p.price_per_kg ?? 0)]));
  }

  /** Accept the offer and promise a ready time. */
  async accept(profileId: string, input: DealerAcceptInput) {
    const dealer = await this.resolveDealer(profileId);
    const db = this.supabase.admin;
    const assignment = await this.pendingAssignment(input.orderId, dealer.id);

    const { data: o } = await db.from("orders").select("vertical_type, est_amount, is_quick, delivery_slots(starts_at, ends_at)").eq("id", input.orderId).single();
    const slot = (Array.isArray(o?.delivery_slots) ? o?.delivery_slots[0] : o?.delivery_slots) as { starts_at: string; ends_at: string } | null | undefined;
    if (o?.vertical_type === "bakery") return this.acceptBakery(profileId, dealer.id, input.orderId, assignment.id, Number(o.est_amount), slot ?? null);
    // A slot order is packed for its slot, so no minutes are asked. Meat and
    // grocery are both due when the rider leaves ("Send rider" minutes before
    // the slot ends).
    const meatSlot = o?.vertical_type === "meat" && !o.is_quick && !!slot;
    const grocerySlot = o?.vertical_type === "grocery" && !o.is_quick && !!slot;
    // Meat sent ahead of its time (by an admin): the shop is rung again when it is time to cut.
    const scheduled = meatSlot && Date.now() < slotSendAt(slot!.starts_at).getTime();
    const minutes = input.readyMinutes ?? (o?.vertical_type === "meat" ? MEAT_READY_MIN : null);
    if (!meatSlot && !grocerySlot && !minutes) throw new BadRequestException("Choose when the order will be ready");
    const slotDue = meatSlot || grocerySlot ? await this.assignment.packBy(slot!) : null;
    // Accepted after the deadline: meat still needs its time to be cut.
    const readyBy = new Date(
      slotDue ? Math.max(slotDue.getTime(), Date.now() + (meatSlot ? MEAT_READY_MIN * 60_000 : 0)) : Date.now() + minutes! * 60_000,
    ).toISOString();
    await this.orders.transition({ orderId: input.orderId, to: "ACCEPTED", actorId: profileId, note: slotDue ? "accepted for the slot" : `ready in ${minutes} min` });
    // The order may have been shown to several shops: it is this shop's now, and the others lose it.
    await db.from("orders").update({ ready_by: readyBy, dealer_id: dealer.id }).eq("id", input.orderId);
    if (o?.vertical_type === "meat") await this.lockMeatCost(input.orderId, dealer.id);
    await db
      .from("order_assignments")
      .update({ outcome: "cancelled", responded_at: new Date().toISOString(), reason: "accepted by another shop" })
      .eq("order_id", input.orderId)
      .eq("outcome", "pending")
      .neq("id", assignment.id);
    if (scheduled) {
      const { error } = await db.from("orders").update({ prep_remind_at: slotSendAt(slot!.starts_at).toISOString() }).eq("id", input.orderId);
      if (error) console.warn("[dealer] prep reminder not saved", error.message);
    }
    // A meat slot order joins the shop's trip for the slot, so one rider can take it with the others.
    if (meatSlot) await this.batch.attach(input.orderId, dealer.id, slot!);
    await db.from("order_assignments").update({ outcome: "accepted", responded_at: new Date().toISOString() }).eq("id", assignment.id);

    // Grocery: nothing to cut or weigh. The bill is the estimate. A slot order
    // is packed with the rest of its slot and waits for the shop's "Packed";
    // a quick order rings riders at once so one is on the way while it is packed.
    if (o?.vertical_type === "grocery") {
      const amount = Number(o.est_amount);
      // The app charge is fixed now, from today's rule, so a later change never moves it.
      const { data: lines } = await db.from("order_items").select("requested_kg, actual_kg, unavailable, unit_price_per_kg, shop_unit_price").eq("order_id", input.orderId);
      const rule = await this.appChargeRule(dealer.id, "grocery");
      const t = lineTotals((lines ?? []).map((l) => ({ ...l, shop_price_per_kg: l.shop_unit_price ?? l.unit_price_per_kg })));
      const appCharge = appChargeFor(rule, t.items, t.shop);
      await db
        .from("orders")
        .update({ final_amount: amount, app_charge: appCharge, app_charge_basis: appChargeBasis(rule) || null })
        .eq("id", input.orderId);
      if (o.is_quick || !slot) {
        await this.orders.transition({ orderId: input.orderId, to: "PACKED", actorId: profileId, note: "grocery quick: ready for a rider" });
        void this.ring.ring(input.orderId);
      } else {
        await this.orders.transition({ orderId: input.orderId, to: "PACKING", actorId: profileId, note: "grocery: packing for the slot" });
        // Packing is due when the rider leaves for the slot (ready_by above); past that the admin sees it as late.
        await this.batch.attach(input.orderId, dealer.id, slot);
      }
    }
    return { orderId: input.orderId, readyBy, scheduled };
  }

  /**
   * A bakery accepts with one tap: the order is made for its delivery time.
   * It must be ready half an hour before that time starts (riders are called
   * 15 minutes before it), the bakery is reminded when to start, the app
   * charge is fixed from today's rule, and the order joins the bakery's trip
   * for that time so one rider takes everything that goes then.
   */
  private async acceptBakery(profileId: string, dealerId: string, orderId: string, assignmentId: string, estAmount: number, slot: { starts_at: string; ends_at: string } | null) {
    const db = this.supabase.admin;
    const now = Date.now();
    const { data: more } = await db.from("orders").select("prep_minutes").eq("id", orderId).maybeSingle();
    const prepMin = Number(more?.prep_minutes ?? 0) || BAKERY_PREP_DEFAULT_MIN;
    // Accepted late: it still needs its time to be made.
    const readyAt = slot ? Math.max(new Date(slot.starts_at).getTime() - BAKERY_READY_LEAD_MIN * 60_000, now + prepMin * 60_000) : now + prepMin * 60_000;
    const readyBy = new Date(readyAt).toISOString();
    await this.orders.transition({ orderId, to: "ACCEPTED", actorId: profileId, note: slot ? "bakery: accepted for the delivery time" : `bakery: ready in ${prepMin} min` });
    const { data: lines } = await db.from("order_items").select("requested_kg, actual_kg, unavailable, unit_price_per_kg, shop_unit_price").eq("order_id", orderId);
    const rule = await this.appChargeRule(dealerId, "bakery");
    const t = lineTotals((lines ?? []).map((l) => ({ ...l, shop_price_per_kg: l.shop_unit_price ?? l.unit_price_per_kg })));
    // "Time to prepare" comes when the work must begin; no reminder when that is already now.
    const startAt = readyAt - prepMin * 60_000;
    const scheduled = startAt - now > 10 * 60_000;
    const { error } = await db
      .from("orders")
      .update({
        ready_by: readyBy,
        dealer_id: dealerId,
        final_amount: estAmount,
        app_charge: appChargeFor(rule, t.items, t.shop),
        app_charge_basis: appChargeBasis(rule) || null,
        prep_remind_at: scheduled ? new Date(startAt).toISOString() : null,
      })
      .eq("id", orderId);
    if (error) console.warn("[dealer] bakery accept not saved in full", error.message);
    if (slot) await this.batch.attach(orderId, dealerId, slot);
    await db.from("order_assignments").update({ outcome: "accepted", responded_at: new Date().toISOString() }).eq("id", assignmentId);
    return { orderId, readyBy, scheduled };
  }

  /** Turn the order down; it is immediately offered to the next shop. */
  async reject(profileId: string, input: DealerRejectInput) {
    const dealer = await this.resolveDealer(profileId);
    const assignment = await this.pendingAssignment(input.orderId, dealer.id);
    const reason = input.note ? `${input.reason}: ${input.note}` : input.reason;
    await this.supabase.admin
      .from("order_assignments")
      .update({ outcome: "rejected", reason, responded_at: new Date().toISOString() })
      .eq("id", assignment.id);
    const next = await this.assignment.offer(input.orderId);
    // A bakery order has no other shop to go to: the admin is told and decides (another bakery, or cancel).
    if (dealer.store_type === "bakery" && !next.assigned) void this.tellAdminsBakeryRejected(input.orderId, dealer.id, reason);
    return { orderId: input.orderId, passedOn: next.assigned };
  }

  private async tellAdminsBakeryRejected(orderId: string, dealerId: string, reason: string) {
    try {
      const db = this.supabase.admin;
      const [{ data: o }, { data: shop }] = await Promise.all([
        db.from("orders").select("display_id").eq("id", orderId).maybeSingle(),
        db.from("dealers").select("shop_name").eq("id", dealerId).maybeSingle(),
      ]);
      await this.push.toRoles(["admin"], {
        title: `Bakery order ${o?.display_id ?? ""} was rejected`,
        body: `${shop?.shop_name ?? "The bakery"} cannot do it (${reason}). Give it to another bakery or cancel it.`,
        data: { kind: "order", orderId },
        channelId: "orders",
      });
    } catch (e) {
      console.warn("[dealer] bakery reject alert", (e as Error).message);
    }
  }

  /**
   * One item cannot be supplied: drop it from the bill, tell the customer
   * (realtime picks up the change), and mark the product out of stock today.
   */
  async itemUnavailable(profileId: string, input: ItemUnavailableInput) {
    const dealer = await this.resolveDealer(profileId);
    const db = this.supabase.admin;
    const order = await this.ownedOrder(input.orderId, dealer.id, ["DEALER_ASSIGNED", "ACCEPTED", "PACKING"]);

    const items = order.order_items as { id: string; unavailable: boolean; requested_kg: number; unit_price_per_kg: number; product_id: string | null; master_product_id: string | null }[];
    const item = items.find((i) => i.id === input.orderItemId);
    if (!item) throw new NotFoundException("Item not found on this order");
    if (item.unavailable) throw new ConflictException("Already marked unavailable");
    if (items.filter((i) => !i.unavailable).length <= 1) {
      throw new BadRequestException("Last item — reject the whole order instead");
    }

    await db.from("order_items").update({ unavailable: true }).eq("id", item.id);

    // New estimate from the remaining items. The delivery fee stays as it was when the order was placed.
    const rest = items.filter((i) => !i.unavailable && i.id !== item.id);
    const itemsTotal = rest.reduce((sum, i) => sum + Math.round(Number(i.unit_price_per_kg) * Number(i.requested_kg)), 0);
    const estAmount = itemsTotal + savedFee(order.delivery_fee, itemsTotal);
    await db.from("orders").update({ est_amount: estAmount }).eq("id", input.orderId);
    await db.from("order_status_history").insert({
      order_id: input.orderId,
      from_status: order.status,
      to_status: order.status,
      actor_id: profileId,
      note: `item unavailable: ${item.product_id}`,
    });

    // Out of stock for the rest of the day (12 h), so new orders skip this shop.
    const productId = item.product_id ?? item.master_product_id;
    if (productId) await this.writeStock(dealer.id, dealer.store_type, productId, new Date(Date.now() + 12 * 3600_000).toISOString());
    return { orderId: input.orderId, estAmount };
  }

  /** The shop started cutting — the customer's journey moves to "Cutting". */
  async startCutting(profileId: string, orderId: string) {
    const dealer = await this.resolveDealer(profileId);
    await this.ownedOrder(orderId, dealer.id, ["ACCEPTED"]);
    return this.orders.transition({ orderId, to: "PACKING", actorId: profileId });
  }

  /** Record one item's actual packed weight (and its scale photo). */
  async weighItem(profileId: string, input: WeighItemInput) {
    const dealer = await this.resolveDealer(profileId);
    const db = this.supabase.admin;
    const order = await this.ownedOrder(input.orderId, dealer.id, ["PACKING"]);
    const item = (order.order_items as { id: string; unavailable: boolean }[]).find((i) => i.id === input.orderItemId);
    if (!item) throw new NotFoundException("Item not found on this order");
    if (item.unavailable) throw new BadRequestException("Item was marked unavailable");

    await db.from("order_items").update({ actual_kg: input.actualQty }).eq("id", item.id);
    if (input.photoPath) {
      await db.from("order_proofs").insert({
        order_id: input.orderId,
        type: "packed",
        photo_path: input.photoPath,
        weight_kg: input.actualQty,
        created_by: profileId,
      });
    }
    return { orderItemId: item.id, actualQty: input.actualQty };
  }

  /**
   * Photo of one packed item on the weighing scale — the shop's proof that at
   * least the ordered weight was packed. A retake replaces the earlier photo.
   */
  async itemPhoto(profileId: string, input: ItemPhotoInput) {
    const dealer = await this.resolveDealer(profileId);
    const db = this.supabase.admin;
    const order = await this.ownedOrder(input.orderId, dealer.id, ["PACKING"]);
    const item = (order.order_items as { id: string; unavailable: boolean }[]).find((i) => i.id === input.orderItemId);
    if (!item) throw new NotFoundException("Item not found on this order");
    if (item.unavailable) throw new BadRequestException("Item was marked unavailable");
    if (!input.photoPath.startsWith(`${input.orderId}/`)) throw new BadRequestException("Photo is not stored under this order");

    const { data: before } = await db.from("order_proofs").delete().eq("order_item_id", item.id).eq("type", "packed").select("photo_path");
    const { error } = await db.from("order_proofs").insert({
      order_id: input.orderId,
      order_item_id: item.id,
      type: "packed",
      photo_path: input.photoPath,
      created_by: profileId,
    });
    if (error) throw new BadRequestException(error.message);
    // A retake: the earlier photo file is no longer pointed at by anything, so it goes too.
    const stale = (before ?? []).map((r) => r.photo_path as string | null).filter((x): x is string => !!x && x !== input.photoPath);
    if (stale.length) await db.storage.from("order-proofs").remove(stale).catch(() => undefined);
    return { orderItemId: item.id, photoPath: input.photoPath };
  }

  /**
   * Every item photographed on the scale → PACKED (rider next).
   * The customer pays exactly what they saw: the bill is the ordered quantity
   * at the checkout price (minus any item the shop could not supply).
   */
  async packed(profileId: string, orderId: string) {
    const dealer = await this.resolveDealer(profileId);
    const db = this.supabase.admin;
    // A bakery may say "ready" without first saying "preparing"; everyone else packs from PACKING only.
    const order = await this.ownedOrder(orderId, dealer.id, ["ACCEPTED", "PACKING"]);
    if (order.status === "ACCEPTED" && order.vertical_type !== "bakery") throw new ConflictException(`Order is ${order.status}`);

    // Bakery: nothing to weigh. The bill is the estimate. The order waits at the shop for its
    // promised time: it is in the shop's trip for that delivery time (BatchService), so riders
    // are called just before the time, once, for every order of the shop that goes then.
    if (order.vertical_type === "bakery") {
      const finalAmount = Number(order.est_amount);
      await db.from("orders").update({ final_amount: finalAmount }).eq("id", orderId);
      const result = await this.orders.transition({ orderId, to: "PACKED", actorId: profileId, note: "bakery: ready" });
      await this.batch.onPacked(orderId);
      return { ...result, finalAmount };
    }

    // Grocery: no scale photos. The bill is the estimate as it stands now
    // (an item marked unavailable while packing has already come off it).
    if (order.vertical_type === "grocery") {
      const finalAmount = Number(order.est_amount);
      await db.from("orders").update({ final_amount: finalAmount }).eq("id", orderId);
      const result = await this.orders.transition({ orderId, to: "PACKED", actorId: profileId, note: "grocery: packed" });
      await this.batch.onPacked(orderId);
      return { ...result, finalAmount };
    }

    const items = (order.order_items as { id: string; unavailable: boolean; requested_kg: number; unit_price_per_kg: number }[]).filter((i) => !i.unavailable);
    const { data: proofs } = await db.from("order_proofs").select("order_item_id").eq("order_id", orderId).eq("type", "packed");
    const shot = new Set((proofs ?? []).map((p) => p.order_item_id));
    const missing = items.filter((i) => !shot.has(i.id)).length;
    if (missing) throw new BadRequestException(`${missing} item(s) still need a photo on the scale`);

    const itemsTotal = items.reduce((sum, i) => sum + Math.round(Number(i.unit_price_per_kg) * Number(i.requested_kg)), 0);
    // The delivery fee is the one saved on the order at checkout; a rule change since then doesn't touch it.
    const discount = await this.offers.discountAtPacking(orderId, itemsTotal);
    const finalAmount = itemsTotal - discount + savedFee(order.delivery_fee, itemsTotal);
    await db.from("orders").update({ final_amount: finalAmount }).eq("id", orderId);
    const result = await this.orders.transition({ orderId, to: "PACKED", actorId: profileId });
    // In a slot trip: riders are called when the trip is ready. Otherwise at once.
    await this.batch.onPacked(orderId);
    return { ...result, finalAmount };
  }

  /** Open/close the shop now, or close it until a date. */
  async shopState(profileId: string, input: ShopStateInput) {
    const dealer = await this.resolveDealer(profileId);
    const patch: Record<string, unknown> = {};
    if (input.isOpen !== undefined) patch.is_open = input.isOpen;
    if (input.closedUntil !== undefined) patch.closed_until = input.closedUntil;
    if (!Object.keys(patch).length) throw new BadRequestException("Nothing to change");
    const { error } = await this.supabase.admin.from("dealers").update(patch).eq("id", dealer.id);
    if (error) throw new BadRequestException(error.message);
    return { ...patch };
  }

  /** The days from today on that this shop marked closed, and whether it takes orders right now. */
  async closedDays(dealer: { id: string; is_open: boolean; closed_until: string | null }) {
    const today = istDay();
    // No table yet (migration 0063 not run): no closed days.
    const { data } = await this.supabase.admin.from("dealer_closed_days").select("day").eq("dealer_id", dealer.id).gte("day", today).order("day");
    const days = (data ?? []).map((r) => r.day as string);
    const openNow = dealer.is_open && (!dealer.closed_until || new Date(dealer.closed_until).getTime() <= Date.now()) && !days.includes(today);
    return { closed_days: days, open_now: openNow };
  }

  /**
   * A shop marks a day closed (today, tomorrow, a later date or a run of
   * dates), or open again. A closed day takes no new orders; the orders the
   * shop already has for those days come back, so the shop can say which ones
   * it cannot do. Opening today again also turns the shop's switch on.
   */
  async setClosedDay(profileId: string, input: ShopClosedDayInput) {
    const dealer = await this.resolveDealer(profileId);
    const db = this.supabase.admin;
    const today = istDay();
    const last = input.until ?? input.day;
    if (input.day < today || last > istDay(Date.now() + CLOSED_DAYS_AHEAD * 86_400_000)) throw new BadRequestException("Pick a day from today onwards");
    const days: string[] = [];
    for (let at = Date.parse(`${input.day}T00:00:00Z`); days.length <= CLOSED_RANGE_MAX; at += 86_400_000) {
      const d = new Date(at).toISOString().slice(0, 10);
      if (d > last) break;
      days.push(d);
    }
    if (days.length > CLOSED_RANGE_MAX) throw new BadRequestException(`Close at most ${CLOSED_RANGE_MAX} days at a time`);
    if (input.closed) {
      const { error } = await db.from("dealer_closed_days").upsert(days.map((day) => ({ dealer_id: dealer.id, day })), { onConflict: "dealer_id,day", ignoreDuplicates: true });
      if (error) throw new BadRequestException(error.message);
    } else {
      const { error } = await db.from("dealer_closed_days").delete().eq("dealer_id", dealer.id).gte("day", input.day).lte("day", last);
      if (error) throw new BadRequestException(error.message);
      if (input.day === today) {
        const { error: e } = await db.from("dealers").update({ is_open: true, closed_until: null }).eq("id", dealer.id);
        if (e) throw new BadRequestException(e.message);
        dealer.is_open = true;
        dealer.closed_until = null;
      }
    }
    return { ...(await this.closedDays(dealer)), orders: input.closed ? await this.ordersInHand(dealer.id, dealer.store_type, new Set(days)) : [] };
  }

  /**
   * Orders this shop has for these days: accepted ones not packed yet, offers
   * it has not answered and slot orders kept for it. A quick order counts for today.
   */
  private async ordersInHand(dealerId: string, vertical: "meat" | "grocery" | "bakery", days: Set<string>) {
    const db = this.supabase.admin;
    const cols = "id, display_id, status, dealer_id, is_quick, created_at, delivery_slots(starts_at, ends_at)";
    const [{ data: mine }, { data: offered }] = await Promise.all([
      db.from("orders").select(cols).eq("dealer_id", dealerId).eq("vertical_type", vertical).in("status", ["PLACED", "ACCEPTED", "PACKING"]),
      db.from("order_assignments").select(`orders!inner(${cols})`).eq("dealer_id", dealerId).eq("outcome", "pending").eq("orders.status", "DEALER_ASSIGNED"),
    ]);
    type Row = { id: string; display_id: string; status: string; is_quick: boolean; delivery_slots: { starts_at: string; ends_at: string } | { starts_at: string; ends_at: string }[] | null };
    const rows = [...((mine ?? []) as unknown as Row[]), ...(offered ?? []).map((a) => a.orders as unknown as Row)];
    const seen = new Set<string>();
    const today = istDay();
    return rows
      .map((o) => {
        const slot = Array.isArray(o.delivery_slots) ? o.delivery_slots[0] ?? null : o.delivery_slots;
        return { o, slot, day: slot && !o.is_quick ? istDay(new Date(slot.starts_at).getTime()) : today };
      })
      .filter((x) => days.has(x.day) && !seen.has(x.o.id) && !!seen.add(x.o.id))
      .map(({ o, slot, day }) => ({
        id: o.id,
        day,
        displayId: o.display_id,
        /** accepted: the shop said yes. offered: waiting for its answer. coming: kept for it until the slot. */
        kind: o.status === "PLACED" ? "coming" : o.status === "DEALER_ASSIGNED" ? "offered" : "accepted",
        quick: !!o.is_quick,
        slot: slot && !o.is_quick ? { startsAt: slot.starts_at, endsAt: slot.ends_at } : null,
      }))
      .sort((a, b) => a.day.localeCompare(b.day) || (a.slot?.startsAt ?? "").localeCompare(b.slot?.startsAt ?? ""));
  }

  /**
   * The shop cannot do these orders (it is closing). The admin is told, with
   * the reason, and decides what happens. A meat order the shop had not
   * accepted yet also goes on to the other shops; an accepted one stays where
   * it is until the admin acts. A grocery order always stays put: the shop
   * was picked for its items, and mostly it is the only one in the region.
   */
  async cantDo(profileId: string, input: ShopCantDoInput) {
    const dealer = await this.resolveDealer(profileId);
    const db = this.supabase.admin;
    const now = new Date().toISOString();
    let sent = 0;
    for (const orderId of [...new Set(input.orderIds)]) {
      const [{ data: o }, { data: offer }] = await Promise.all([
        db.from("orders").select("id, status, dealer_id").eq("id", orderId).maybeSingle(),
        db.from("order_assignments").select("id").eq("order_id", orderId).eq("dealer_id", dealer.id).eq("outcome", "pending").maybeSingle(),
      ]);
      if (!o) continue;
      const offered = o.status === "DEALER_ASSIGNED" && !!offer;
      const coming = o.status === "PLACED" && o.dealer_id === dealer.id;
      const accepted = ["ACCEPTED", "PACKING"].includes(o.status) && o.dealer_id === dealer.id;
      if (!offered && !coming && !accepted) continue;
      const { error } = await db.from("shop_order_issues").insert({ order_id: orderId, dealer_id: dealer.id, reason: input.reason });
      // 23505: this order is already with the admin.
      if (error && error.code !== "23505") throw new BadRequestException(error.message);
      sent += 1;
      // Out of the slot trip, so the rider does not wait for it.
      await db.from("orders").update({ batch_id: null }).eq("id", orderId).not("batch_id", "is", null);
      // Grocery and bakery stay put: the shop was picked for its items and prices.
      if (dealer.store_type !== "meat") continue;
      if (offered) {
        await db.from("order_assignments").update({ outcome: "rejected", reason: `closing: ${input.reason}`, responded_at: now }).eq("id", offer!.id);
        await this.assignment.offer(orderId).catch((e) => console.error("[dealer] cant-do offer", e));
      } else if (coming) {
        await db.from("orders").update({ dealer_id: null }).eq("id", orderId).eq("status", "PLACED");
        await this.assignment.reserve(orderId, dealer.id).catch((e) => console.error("[dealer] cant-do reserve", e));
      }
    }
    return { sent };
  }

  /**
   * Stock switch for one product: in stock, out today, or out until turned on.
   * A grocery shop's items live in store_products (productId is then the
   * master product), a meat shop's in dealer_products.
   */
  async setStock(profileId: string, input: StockInput) {
    const dealer = await this.resolveDealer(profileId);
    // The admin looks after meat stock; a meat shop only updates its market price.
    if (dealer.store_type === "meat") throw new ForbiddenException("Meat stock is set by Thanjoz Mart");
    await this.writeStock(dealer.id, dealer.store_type, input.productId, input.outOfStockUntil);
    return { productId: input.productId, outOfStockUntil: input.outOfStockUntil };
  }

  private async writeStock(dealerId: string, storeType: string, productId: string, outOfStockUntil: string | null) {
    const db = this.supabase.admin;
    const { data: listing } = await db
      .from("store_products")
      .select("master_product_id")
      .eq("dealer_id", dealerId)
      .eq("master_product_id", productId)
      .maybeSingle();
    // Only a meat shop has rows in dealer_products: a grocery shop never touches meat.
    if (!listing && storeType !== "meat") throw new NotFoundException("Product not found");
    const { error } = listing
      ? await db.from("store_products").update({ out_of_stock_until: outOfStockUntil }).eq("dealer_id", dealerId).eq("master_product_id", productId)
      : await db.from("dealer_products").upsert({ dealer_id: dealerId, product_id: productId, out_of_stock_until: outOfStockUntil });
    if (error) throw new BadRequestException(error.message);
  }

  /**
   * The meat shop's live market price for a product: what it sells for over
   * the counter today. The admin sees it beside the cost; it does not change
   * what the customer pays or what the shop is paid.
   */
  async setMarketPrice(profileId: string, input: MarketPriceInput) {
    const dealer = await this.resolveDealer(profileId);
    if (dealer.store_type !== "meat") throw new ForbiddenException("Only meat shops set a market price");
    const db = this.supabase.admin;
    const { data: row } = await db.from("dealer_products").select("market_price").eq("dealer_id", dealer.id).eq("product_id", input.productId).maybeSingle();
    if (!row) throw new NotFoundException("Product not found");
    const old = row.market_price == null ? null : Number(row.market_price);
    const at = new Date().toISOString();
    if (old === input.price) return { productId: input.productId, marketPrice: input.price, marketPriceAt: at };
    const { error } = await db.from("dealer_products").update({ market_price: input.price, market_price_at: at }).eq("dealer_id", dealer.id).eq("product_id", input.productId);
    if (error) throw new BadRequestException(error.message);
    await db.from("price_history").insert({ product_id: input.productId, kind: "market", dealer_id: dealer.id, old_price: old, new_price: input.price, changed_by: profileId });
    return { productId: input.productId, marketPrice: input.price, marketPriceAt: at };
  }

  // ───────────────────────── helpers ─────────────────────────

  /**
   * A meat order keeps the shop price of the moment the shop accepted it, so a
   * later cost change does not change what this order owes the shop or earns us.
   */
  private async lockMeatCost(orderId: string, dealerId: string) {
    const db = this.supabase.admin;
    const { data: rows } = await db.from("dealer_products").select("product_id, price_per_kg, market_price").eq("dealer_id", dealerId);
    const at = new Map((rows ?? []).map((r) => [r.product_id as string, r]));
    const { data: lines } = await db.from("order_items").select("id, product_id").eq("order_id", orderId).is("shop_unit_price", null).not("product_id", "is", null);
    for (const l of lines ?? []) {
      const r = at.get(l.product_id as string);
      const cost = r?.price_per_kg == null ? null : Number(r.price_per_kg);
      // The shop's counter price today too, for the P&L's "customer saved against the market".
      const market = r?.market_price == null ? null : Number(r.market_price);
      if (cost) await db.from("order_items").update({ shop_unit_price: cost, market_unit_price: market }).eq("id", l.id);
    }
  }

  private async pendingAssignment(orderId: string, dealerId: string) {
    const { data } = await this.supabase.admin
      .from("order_assignments")
      .select("id, deadline_at")
      .eq("order_id", orderId)
      .eq("dealer_id", dealerId)
      .eq("outcome", "pending")
      .maybeSingle();
    if (!data) throw new ConflictException("This order is no longer offered to you");
    return data;
  }

  private async ownedOrder(orderId: string, dealerId: string, statuses: string[]) {
    const { data: order } = await this.supabase.admin
      .from("orders")
      .select("id, status, dealer_id, vertical_type, est_amount, delivery_fee, order_items(id, product_id, master_product_id, requested_kg, actual_kg, unit_price_per_kg, unavailable)")
      .eq("id", orderId)
      .maybeSingle();
    if (!order || order.dealer_id !== dealerId) throw new NotFoundException("Order not found");
    if (!statuses.includes(order.status)) throw new ConflictException(`Order is ${order.status}`);
    return order;
  }
}

/** The fee fixed on the order when it was placed; orders from before that was saved use the old flat rule. */
function savedFee(fee: number | string | null | undefined, itemsTotal: number): number {
  return fee == null ? (itemsTotal >= FREE_DELIVERY_ABOVE ? 0 : DELIVERY_FEE) : Number(fee);
}

/** Items at the customer price and at the shop price, rounded per line like the shop app shows them. */
function lineTotals(items: Record<string, unknown>[]) {
  let total = 0;
  let shop = 0;
  for (const it of items) {
    if (it.unavailable) continue;
    const qty = Number(it.actual_kg ?? it.requested_kg);
    total += Math.round(Number(it.unit_price_per_kg) * qty);
    shop += Math.round(Number(it.shop_price_per_kg) * qty);
  }
  return { items: total, shop };
}

/** A bakery line as the shop app reads it: what was chosen, whether it is on the shelf, what a combo holds. */
function bakeryLineShape(l: { choices: unknown; egg_choice: string | null; cake_message: string | null; from_ready: boolean; combo_parts: unknown }) {
  const choices = (Array.isArray(l.choices) ? l.choices : []) as { name?: string; name_ta?: string | null; choice?: string; choice_ta?: string | null }[];
  const parts = (Array.isArray(l.combo_parts) ? l.combo_parts : []) as { name?: string; name_ta?: string | null; pack_size?: string | null; qty?: number }[];
  return {
    choices: choices.filter((c) => c.choice).map((c) => ({ name: String(c.name ?? ""), name_ta: c.name_ta ?? null, choice: String(c.choice), choice_ta: c.choice_ta ?? null })),
    egg_choice: l.egg_choice,
    cake_message: l.cake_message,
    from_ready: l.from_ready,
    combo_parts: parts.map((p) => ({ name: String(p.name ?? ""), name_ta: p.name_ta ?? null, pack_size: p.pack_size ?? null, qty: Number(p.qty ?? 1) })),
  };
}
