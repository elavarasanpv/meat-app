import { SlotsService } from "../slots/slots.service";
import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Headers, Param, ParseUUIDPipe, Post, Query } from "@nestjs/common";
import { z } from "zod";
import { addOrderItemsSchema, basketSlotsSchema, cancelOrderSchema, orderStatusSchema, placeBakeryOrderSchema, placeGroceryOrderSchema, placeOrderSchema, rateOrderSchema } from "@thanjozmart/shared";
import { OrdersService } from "./orders.service";
import { SuggestionsService } from "./suggestions.service";
import { OffersService } from "../offers/offers.service";
import { AssignmentService, istDay } from "../dealer/assignment.service";
import { PriceWatchService } from "../dealer/price-watch.service";
import { GroceryOffersService } from "../grocery-offers/grocery-offers.service";
import { SupabaseService } from "../supabase.service";
import { requireUser } from "../auth";

const transitionBody = z.object({
  orderId: z.string().uuid(),
  to: orderStatusSchema,
  note: z.string().max(500).optional(),
  lat: z.number().optional(),
  lng: z.number().optional(),
});

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const r = schema.safeParse(body);
  if (!r.success) throw new BadRequestException(r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  return r.data;
}

/** Google's encoded polyline format → points. */
function decodePolyline(encoded: string): { lat: number; lng: number }[] {
  const out: { lat: number; lng: number }[] = [];
  let i = 0;
  let lat = 0;
  let lng = 0;
  const next = () => {
    let shift = 0;
    let result = 0;
    let b: number;
    do {
      b = encoded.charCodeAt(i++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (i < encoded.length) {
    lat += next();
    lng += next();
    out.push({ lat: lat / 1e5, lng: lng / 1e5 });
  }
  return out;
}

@Controller("orders")
export class OrdersController {
  constructor(
    private readonly orders: OrdersService,
    private readonly supabase: SupabaseService,
    private readonly assignment: AssignmentService,
    private readonly suggest: SuggestionsService,
    private readonly offers: OffersService,
    private readonly groceryOffers: GroceryOffersService,
    private readonly slotsSvc: SlotsService,
    private readonly priceWatch: PriceWatchService,
  ) {}

  /** The slot must be one the admin offers now, with room left. A repeat of a checkout that already went through is let by. */
  private async slotCheck(customerId: string, vertical: "meat" | "grocery", input: { slot: { startsAt: string; endsAt: string }; requestId?: string | null }) {
    if (input.requestId && (await this.orders.findByRequest(customerId, input.requestId)).order) return;
    await this.slotsSvc.check(vertical, input.slot);
  }

  /**
   * The delivery time of this checkout. A quick delivery skips the slots: it
   * starts now and is due within the minutes the admin promised.
   */
  private async timing<T extends { slot?: { startsAt: string; endsAt: string }; quick?: boolean; requestId?: string | null }>(customerId: string, vertical: "meat" | "grocery", input: T) {
    if (!input.quick) {
      await this.slotCheck(customerId, vertical, { slot: input.slot!, requestId: input.requestId });
      return { input: { ...input, slot: input.slot! }, quick: null };
    }
    const quick = await this.orders.quickSettings(vertical);
    if (!quick.enabled) throw new ConflictException("Quick delivery is not available right now. Please pick a delivery time.");
    const now = Date.now();
    // A minute ahead: the database only takes a slot that has not started.
    const slot = { startsAt: new Date(now + 60_000).toISOString(), endsAt: new Date(now + quick.minutes * 60_000).toISOString() };
    return { input: { ...input, slot }, quick };
  }

  /**
   * No order for a day on which every shop of the kind serving the address is
   * closed (today: closed right now). The app hides those days; this also
   * stops an older app that still shows them.
   */
  private async shopOpenCheck(customerId: string, vertical: "meat" | "grocery" | "bakery", input: { addressId: string; slot?: { startsAt: string }; quick?: boolean; requestId?: string | null }, productIds?: string[]) {
    if (input.requestId && (await this.orders.findByRequest(customerId, input.requestId)).order) return;
    const today = istDay();
    const day = input.quick || !input.slot ? today : istDay(new Date(input.slot.startsAt).getTime());
    if (!(await this.assignment.closedDays(input.addressId, vertical)).has(day)) {
      // A shop is open that day; a meat shop that works only some days may still not sell these items then.
      const items = vertical === "meat" ? productIds : undefined;
      if (!items?.length || !(await this.assignment.closedDays(input.addressId, vertical, items)).has(day)) return;
      throw new ConflictException(day === today ? "Some items in your basket are not sold today. Please pick a delivery time on another day." : "Some items in your basket are not sold on that day. Please pick another delivery time.");
    }
    throw new ConflictException(day === today ? "The shop is closed today. Please pick a delivery time on another day." : "The shop is closed on that day. Please pick another delivery time.");
  }

  /** GET /orders/quick — quick delivery per category: is it on, what it costs, how soon. */
  @Get("quick")
  async quick() {
    const [meat, grocery] = await Promise.all([this.orders.quickSettings("meat"), this.orders.quickSettings("grocery")]);
    return { meat, grocery };
  }

  /**
   * GET /orders/slots?vertical=meat|grocery|bakery — delivery windows the customer can pick right now (full ones left out for that category).
   * Bakery has its own windows, listed for the days ahead; which of them a basket can be ready for comes from POST /orders/slots/basket.
   */
  @Get("slots")
  async slots(@Query("vertical") vertical?: string) {
    if (vertical === "bakery") return (await this.slotsSvc.upcomingOwn("bakery")).slots;
    return this.slotsSvc.upcoming(vertical === "meat" || vertical === "grocery" ? vertical : undefined);
  }

  /**
   * POST /orders/slots/basket { vertical, items } — the delivery times this
   * basket can pick: after its preparation time, the same-day last order time,
   * the notice its weight or quantity needs, and inside its selling hours.
   * `timing.large` / `timing.bulk`: the checkout must ask the customer to agree
   * to the cancel rule. `timing.blocked`: why it cannot be ordered in the app.
   */
  @Post("slots/basket")
  async basketSlots(@Headers("authorization") auth: string | undefined, @Body() body: unknown) {
    const user = await requireUser(this.supabase, auth);
    const v = parse(basketSlotsSchema, body);
    if (v.vertical !== "bakery") return { slots: await this.slotsSvc.upcoming(v.vertical), timing: null };
    // With the customer's address, a line the shop has ready on its shelf is offered the times of a ready item.
    const { data: address } = v.addressId
      ? await this.supabase.admin.from("addresses").select("pincode, lat, lng").eq("id", v.addressId).eq("user_id", user.id).maybeSingle()
      : { data: null };
    return this.slotsSvc.upcomingOwn("bakery", v.items, address as { pincode: string; lat: number | null; lng: number | null } | null);
  }

  /** GET /orders/suggestions — "For you" on the home screen, from the customer's own orders. */
  @Get("suggestions")
  async suggestions(@Headers("authorization") auth: string | undefined) {
    const user = await requireUser(this.supabase, auth);
    return this.suggest.forCustomer(user.id);
  }

  /** GET /orders/request/:requestId — did this checkout already become an order? (asked after a lost reply) */
  @Get("request/:requestId")
  async byRequest(@Headers("authorization") auth: string | undefined, @Param("requestId", new ParseUUIDPipe()) requestId: string) {
    const user = await requireUser(this.supabase, auth);
    return this.orders.findByRequest(user.id, requestId);
  }

  /** POST /orders — place an order from the cart. */
  @Post()
  async place(@Headers("authorization") auth: string | undefined, @Body() body: unknown) {
    const user = await requireUser(this.supabase, auth);
    const asked = parse(placeOrderSchema, body);
    await this.shopOpenCheck(user.id, "meat", asked, asked.items.map((i) => i.productId));
    const { input, quick } = await this.timing(user.id, "meat", asked);
    const result = await this.orders.placeOrder(user.id, input);
    if (quick && !result.replayed) await this.orders.applyQuick(result.orderId, quick.fee);
    // Best single offer (automatic or the typed coupon) comes off the items total.
    // A repeat of a checkout already placed: the offer and the shop were handled the first time.
    if (!result.replayed) await this.offers.applyToOrder(user.id, result.orderId, input.couponCode).catch((e) => console.error("[offers] apply", e));
    const { data: placed } = await this.supabase.admin.from("orders").select("est_amount, discount_amount").eq("id", result.orderId).single();
    if (placed) Object.assign(result, { estAmount: Number(placed.est_amount), discount: Number(placed.discount_amount ?? 0) });
    // Ordered today for a later day: watched for price changes until it goes to the shop.
    if (!quick && !result.replayed) await this.priceWatch.markIfAdvance(result.orderId, input.slot.startsAt).catch((e) => console.error("[price] mark", e));
    // A slot order waits for its slot (meat is cut fresh); a quick or due one goes to the nearest open shop now. A failure here never blocks checkout.
    if (!result.replayed) await this.assignment.place(result.orderId).catch((e) => console.error("[assign] offer", e));
    return result;
  }

  /** POST /orders/grocery — place a grocery basket; the server split it into one order per shop. */
  @Post("grocery")
  async placeGrocery(@Headers("authorization") auth: string | undefined, @Body() body: unknown) {
    const user = await requireUser(this.supabase, auth);
    const asked = parse(placeGroceryOrderSchema, body);
    await this.shopOpenCheck(user.id, "grocery", asked);
    const { input, quick } = await this.timing(user.id, "grocery", asked);
    const result = await this.orders.placeGroceryOrder(user.id, input);
    // The quick charge rides on the first order, like the delivery fee.
    if (quick && !result.replayed) {
      await this.orders.applyQuick(result.orderId, quick.fee);
      result.orders[0].estAmount += quick.fee;
      result.estAmount += quick.fee;
    }
    // Shop offers: free items, the coupon this order earns, and the customer's own coupon.
    if (!result.replayed) {
      const amounts = await this.groceryOffers.applyToOrders(user.id, result.orders).catch((e) => (console.error("[offers] grocery apply", e), null));
      if (amounts) {
        for (const o of result.orders) o.estAmount = amounts.get(o.orderId) ?? o.estAmount;
        result.estAmount = result.orders.reduce((s, o) => s + o.estAmount, 0);
      }
    }
    // Each order goes to the shop the server chose (same accept window + ring), a slot order only just before its slot.
    for (const o of result.replayed ? [] : result.orders) {
      await this.assignment.placeGrocery(o.orderId, o.dealerId).catch((e) => console.error("[assign] grocery offer", e));
    }
    return result;
  }

  /**
   * POST /orders/bakery — place a bakery basket. The delivery time must be one
   * of bakery's own windows; the database refuses a time the basket cannot be
   * ready for, with the reason. Bakery stays switched off until the shop side
   * handles these orders (phase 3): while it is off the database refuses every
   * order here.
   */
  @Post("bakery")
  async placeBakery(@Headers("authorization") auth: string | undefined, @Body() body: unknown) {
    const user = await requireUser(this.supabase, auth);
    const input = parse(placeBakeryOrderSchema, body);
    await this.shopOpenCheck(user.id, "bakery", input);
    if (!(input.requestId && (await this.orders.findByRequest(user.id, input.requestId)).order)) await this.slotsSvc.checkOwn("bakery", input.slot);
    const result = await this.orders.placeBakeryOrder(user.id, input);
    // Shop offers work as they do for grocery: free items, the coupon this order earns, the customer's own coupon.
    if (!result.replayed) {
      const amounts = await this.groceryOffers.applyToOrders(user.id, result.orders, input.items.some((i) => i.dealerId) ? { appCouponDealerId: input.appCouponDealerId } : undefined).catch((e) => (console.error("[offers] bakery apply", e), null));
      if (amounts) {
        for (const o of result.orders) o.estAmount = amounts.get(o.orderId) ?? o.estAmount;
        result.estAmount = result.orders.reduce((s, o) => s + o.estAmount, 0);
      }
    }
    // A bakery order goes to its shop at once: a cake needs its preparation time.
    for (const o of result.replayed ? [] : result.orders) {
      await this.assignment.placeGrocery(o.orderId, o.dealerId).catch((e) => console.error("[assign] bakery offer", e));
    }
    return result;
  }

  /**
   * GET /orders/:id/queue — where this order sits in the rider's trip:
   * { position: 2, total: 3 } means one delivery comes before it. null when
   * the order isn't on a trip (or is already handled).
   */
  @Get(":id/queue")
  async queue(@Headers("authorization") auth: string | undefined, @Param("id") id: string) {
    const user = await requireUser(this.supabase, auth);
    const db = this.supabase.admin;
    const { data: order } = await db.from("orders").select("id, customer_id").eq("id", id).maybeSingle();
    if (!order || order.customer_id !== user.id) throw new ForbiddenException("Not your order");
    const { data: stop } = await db.from("trip_stops").select("trip_id, delivered_at, failed_at").eq("order_id", id).maybeSingle();
    if (!stop || stop.delivered_at || stop.failed_at) return null;
    const { data: open } = await db
      .from("trip_stops")
      .select("order_id, seq")
      .eq("trip_id", stop.trip_id)
      .is("delivered_at", null)
      .is("failed_at", null)
      .order("seq");
    const position = (open ?? []).findIndex((s) => s.order_id === id) + 1;
    return position > 0 ? { position, total: open!.length } : null;
  }

  /**
   * GET /orders/:id/rider-contact — who to call about this order's delivery.
   * Today the rider's real number; later a masked number from the same
   * endpoint, with no app change. null until a rider has accepted.
   */
  @Get(":id/rider-contact")
  async riderContact(@Headers("authorization") auth: string | undefined, @Param("id") id: string) {
    const user = await requireUser(this.supabase, auth);
    const db = this.supabase.admin;
    const { data: order } = await db.from("orders").select("id, customer_id, rider_id").eq("id", id).maybeSingle();
    if (!order || order.customer_id !== user.id) throw new ForbiddenException("Not your order");
    if (!order.rider_id) return null;
    const { data: rider } = await db.from("delivery_partners").select("vehicle, profiles(full_name, phone)").eq("id", order.rider_id).maybeSingle();
    const p = rider?.profiles as unknown as { full_name: string | null; phone: string | null } | null;
    // The photo the admin put up, if any (read on its own so a missing column never breaks the call).
    const { data: ph } = await db.from("delivery_partners").select("photo_path").eq("id", order.rider_id).maybeSingle();
    const photoPath = (ph as { photo_path?: string | null } | null)?.photo_path ?? null;
    return { name: p?.full_name ?? null, phone: p?.phone ? `+${p.phone}` : null, vehicle: rider?.vehicle ?? null, photoPath };
  }

  /** Road routes already fetched, by order: the shop and the house don't move, so one lookup per order. */
  private readonly routes = new Map<string, { lat: number; lng: number }[]>();

  /**
   * GET /orders/:id/route — the road from the shop to the customer's house,
   * as points for the tracking map. null without GOOGLE_MAPS_SERVER_KEY or
   * when Google has no route; the app then draws its straight dashed line.
   */
  @Get(":id/route")
  async route(@Headers("authorization") auth: string | undefined, @Param("id") id: string) {
    const user = await requireUser(this.supabase, auth);
    const { data: order } = await this.supabase.admin.from("orders").select("id, customer_id, pickup_lat, pickup_lng, dealers(lat, lng), addresses(lat, lng)").eq("id", id).maybeSingle();
    if (!order || order.customer_id !== user.id) throw new ForbiddenException("Not your order");
    const cached = this.routes.get(id);
    if (cached) return { points: cached };
    const key = process.env.GOOGLE_MAPS_SERVER_KEY;
    const home = order.addresses as unknown as { lat: number | null; lng: number | null } | null;
    // Orders picked up before the pickup point was saved fall back to the shop's own pin.
    const shop = order.dealers as unknown as { lat: number | null; lng: number | null } | null;
    const fromLat = order.pickup_lat ?? shop?.lat;
    const fromLng = order.pickup_lng ?? shop?.lng;
    if (!key || fromLat == null || fromLng == null || home?.lat == null || home?.lng == null) return null;
    try {
      // Routes API (the legacy Directions API is closed to new Google Cloud projects).
      const res = (await (
        await fetch("https://routes.googleapis.com/directions/v2:computeRoutes", {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Goog-Api-Key": key, "X-Goog-FieldMask": "routes.polyline.encodedPolyline" },
          body: JSON.stringify({
            origin: { location: { latLng: { latitude: fromLat, longitude: fromLng } } },
            destination: { location: { latLng: { latitude: home.lat, longitude: home.lng } } },
            travelMode: "TWO_WHEELER",
          }),
        })
      ).json()) as { routes?: { polyline?: { encodedPolyline?: string } }[]; error?: { message?: string } };
      const encoded = res.routes?.[0]?.polyline?.encodedPolyline;
      if (!encoded) {
        console.warn("[route]", res.error?.message ?? "no route");
        return null;
      }
      const points = decodePolyline(encoded);
      if (this.routes.size > 500) this.routes.clear();
      this.routes.set(id, points);
      return { points };
    } catch (e) {
      console.warn("[route]", (e as Error).message);
      return null;
    }
  }

  /** GET /orders/:id/rating — what this customer rated, or null. */
  @Get(":id/rating")
  async rating(@Headers("authorization") auth: string | undefined, @Param("id") id: string) {
    const user = await requireUser(this.supabase, auth);
    return this.orders.getRating(user.id, id);
  }

  /** POST /orders/:id/rating — rate the items, the rider and the app on a delivered order. */
  @Post(":id/rating")
  async rate(@Headers("authorization") auth: string | undefined, @Param("id") id: string, @Body() body: unknown) {
    const user = await requireUser(this.supabase, auth);
    return this.orders.rateOrder(user.id, id, parse(rateOrderSchema, body));
  }

  /** POST /orders/:id/items — add to an order the customer just placed; 409 once the shop has accepted. */
  @Post(":id/items")
  async addItems(@Headers("authorization") auth: string | undefined, @Param("id") id: string, @Body() body: unknown) {
    const user = await requireUser(this.supabase, auth);
    return this.orders.addItems(user.id, id, parse(addOrderItemsSchema, body));
  }

  /** POST /orders/:id/cancel — customer cancels their own order (only until the shop accepts). */
  @Post(":id/cancel")
  async cancel(@Headers("authorization") auth: string | undefined, @Param("id") id: string, @Body() body: unknown) {
    const user = await requireUser(this.supabase, auth);
    const input = parse(cancelOrderSchema, body);
    return this.orders.cancelByCustomer(user.id, id, input);
  }

  /** POST /orders/:id/price — the customer's answer to a price rise: keep the order at the new price, or cancel free. */
  @Post(":id/price")
  async priceAnswer(@Headers("authorization") auth: string | undefined, @Param("id", new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const user = await requireUser(this.supabase, auth);
    const { answer } = parse(z.object({ answer: z.enum(["keep", "cancel"]) }), body);
    return answer === "keep" ? this.priceWatch.keep(user.id, id) : this.priceWatch.decline(user.id, id);
  }

  /**
   * POST /orders/transition
   * Applies a state change. Role checks per transition (dealer can only
   * ACCEPT/PACK, rider only PICK_UP/DELIVER, etc.) come next.
   */
  @Post("transition")
  async transition(@Headers("authorization") auth: string | undefined, @Body() body: unknown) {
    const user = await requireUser(this.supabase, auth);
    const input = parse(transitionBody, body);
    return this.orders.transition({ ...input, actorId: user.id });
  }
}
