import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { randomInt, randomUUID } from "node:crypto";
import * as bcrypt from "bcryptjs";
import {
  CAKE_MAX_ROUNDS,
  CAKE_REQUEST_OPEN,
  type CakeChangeInput,
  type CakeQuoteInput,
  type CakeRequestInput,
  type CakeSettingsInput,
} from "@thanjozmart/shared";
import { SupabaseService } from "../supabase.service";
import { PushService, type PushMessage } from "../push/push.service";
import { SlotsService } from "../slots/slots.service";
import { BatchService } from "../dealer/batch.service";

const BUCKET = "order-proofs"; // private: design pictures and payment screenshots are read through signed links only
const SWEEP_MS = 60_000;
/**
 * A payment screenshot waiting for the bakery: it is reminded this many minutes
 * after the screenshot came, then every hour, until it answers. Not at night.
 */
const PAY_REMIND_MIN = [10, 30, 60];
const PAY_REMIND_EVERY_MIN = 60;
/** A confirmed custom cake: the bakery gets "time to prepare" this long before the cake must be ready. */
const CAKE_START_REMIND_MIN = 180;
const PAY_REMIND_HOURS = { from: 7, until: 22 }; // Indian time
/** An unfinished request is closed when its delivery time is this near. */
const TOO_LATE_MIN = 120;
/** A screenshot the bakery has not answered for this long is shown to the admins. */
const ADMIN_ALERT_MIN = 6 * 60;
/** Requests one customer can have open at a time. */
const MAX_OPEN = 3;

type Row = Record<string, unknown> & {
  id: string;
  display_id: string;
  customer_id: string;
  dealer_id: string;
  address_id: string;
  status: string;
  photos: string[];
  need_start: string;
  need_end: string;
  deliver_start: string | null;
  deliver_end: string | null;
  price: number | null;
  advance: number | null;
  delivery_fee: number | null;
  rounds: number;
  advance_proof: string | null;
  order_id: string | null;
};
type Actor = "customer" | "shop" | "admin" | "system";
type Shop = { id: string; profile_id: string; shop_name: string; store_type: string | null; custom_cakes: boolean; upi_id: string | null; upi_name: string | null; custom_notice_hours: number; custom_reply_hours: number; is_active: boolean };

const SHOP_COLS = "id, profile_id, shop_name, store_type, custom_cakes, upi_id, upi_name, custom_notice_hours, custom_reply_hours, is_active";

/** "Sat 19 Dec, 4 PM – 6 PM" in Indian time. */
function whenText(start: string, end: string): string {
  const day = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short" }).format(new Date(start));
  const hour = (iso: string) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit", hour12: true }).format(new Date(iso)).replace(":00", "").toUpperCase();
  return `${day}, ${hour(start)} – ${hour(end)}`;
}
const rs = (n: number | null | undefined) => `₹${Math.round(Number(n ?? 0)).toLocaleString("en-IN")}`;
const kg = (n: unknown) => `${Number(n)} kg`;

/**
 * Custom cakes. A customer shows the bakery what they want; the bakery replies
 * with a price, the advance it wants and when it can deliver; the customer
 * agrees, pays the advance to the bakery's own UPI and attaches the screenshot;
 * the bakery says the money has arrived and the request becomes an order
 * (create_cake_order). There is no payment gateway: the app never touches the
 * money, it only keeps the screenshot and the bakery's word.
 */
@Injectable()
export class CakeService implements OnModuleInit, OnModuleDestroy {
  private timer?: ReturnType<typeof setInterval>;
  private warned = false;

  constructor(
    private readonly supabase: SupabaseService,
    private readonly push: PushService,
    private readonly slots: SlotsService,
    private readonly batch: BatchService,
  ) {}

  private get db() {
    return this.supabase.admin;
  }

  onModuleInit() {
    this.timer = setInterval(() => void this.sweep().catch((e) => this.sweepFailed(e)), SWEEP_MS);
  }
  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }
  /** Before migration 0076 is run there is no table to sweep: say so once, not every five minutes. */
  private sweepFailed(e: unknown) {
    if (this.warned) return;
    this.warned = true;
    console.warn("[cake] sweep", (e as Error).message);
  }

  // ───────────────────────── small helpers ─────────────────────────

  private async sign(path: string | null | undefined): Promise<string | null> {
    if (!path) return null;
    const { data } = await this.db.storage.from(BUCKET).createSignedUrl(path, 3600);
    return data?.signedUrl ?? null;
  }

  private async upload(requestId: string, name: string, base64: string): Promise<string> {
    const body = Buffer.from(base64.replace(/^data:image\/\w+;base64,/, ""), "base64");
    if (body.byteLength > 1_000_000) throw new BadRequestException("That picture is too large. Please try another one.");
    const path = `cake/${requestId}/${name}-${Date.now()}.jpg`;
    const { error } = await this.db.storage.from(BUCKET).upload(path, body, { contentType: "image/jpeg", upsert: true });
    if (error) throw new BadRequestException(error.message);
    return path;
  }

  private async event(requestId: string, actor: Actor, kind: string, note?: string | null, data?: Record<string, unknown>) {
    const { error } = await this.db.from("cake_request_events").insert({ request_id: requestId, actor, kind, note: note || null, data: data ?? null });
    if (error) console.warn("[cake] event", error.message);
  }

  private tell(profileIds: string[], msg: PushMessage) {
    void this.push.toProfiles(profileIds, msg).catch((e) => console.warn("[cake] push", (e as Error).message));
  }
  private tellCustomer(r: Row, msg: Omit<PushMessage, "data" | "channelId">) {
    this.tell([r.customer_id], { ...msg, data: { kind: "cake", requestId: r.id, orderId: r.order_id ?? undefined }, channelId: "delivery" });
  }
  private async tellShop(r: Row, msg: Omit<PushMessage, "data" | "channelId">, loud = true) {
    const { data: d } = await this.db.from("dealers").select("profile_id").eq("id", r.dealer_id).maybeSingle();
    if (d?.profile_id) this.tell([d.profile_id as string], { ...msg, data: { kind: "cake", requestId: r.id }, channelId: loud ? "orders" : "default" });
  }

  private async row(id: string): Promise<Row> {
    const { data, error } = await this.db.from("cake_requests").select("*").eq("id", id).maybeSingle();
    if (error) throw new BadRequestException(error.message);
    if (!data) throw new NotFoundException("Request not found");
    return data as Row;
  }

  /** Move a request from one of `from` to a new state; refuses if someone else moved it first. */
  private async move(id: string, from: string[], patch: Record<string, unknown>): Promise<Row> {
    const { data, error } = await this.db
      .from("cake_requests")
      .update({ ...patch, updated_at: new Date().toISOString() })
      .eq("id", id)
      .in("status", from)
      .select("*")
      .maybeSingle();
    if (error) throw new BadRequestException(error.message);
    if (!data) throw new ConflictException("This request has just changed. Please look at it again.");
    return data as Row;
  }

  private async shop(dealerId: string): Promise<Shop> {
    const { data, error } = await this.db.from("dealers").select(SHOP_COLS).eq("id", dealerId).maybeSingle();
    if (error) throw new BadRequestException(error.message);
    if (!data) throw new NotFoundException("Bakery not found");
    return data as Shop;
  }

  /** The delivery charge of a cake of this price at this address, as a normal bakery order would pay. */
  private async fee(customerId: string, addressId: string, price: number) {
    const { data: a } = await this.db.from("addresses").select("pincode").eq("id", addressId).maybeSingle();
    const { data: first } = await this.db.rpc("is_first_order", { p_customer: customerId });
    const { data, error } = await this.db.rpc("delivery_charge", { p_vertical: "bakery", p_pincode: a?.pincode ?? null, p_items: price, p_first: !!first });
    if (error) throw new BadRequestException(error.message);
    const f = (Array.isArray(data) ? data[0] : data) as { charge: number; free_above: number | null; rule_id: string | null; reason: string | null } | null;
    return { charge: Number(f?.charge ?? 0), freeAbove: f?.free_above ?? null, ruleId: f?.rule_id ?? null, reason: f?.reason ?? null };
  }

  /** The request as the apps show it, with links to its pictures. */
  private async view(r: Row, who: "customer" | "shop" | "admin") {
    const [photos, proof, shop, events, customer, address, order] = await Promise.all([
      Promise.all((r.photos ?? []).map((p) => this.sign(p))),
      this.sign(r.advance_proof),
      this.shop(r.dealer_id),
      this.db.from("cake_request_events").select("id, actor, kind, note, data, created_at").eq("request_id", r.id).order("id"),
      this.db.from("profiles").select("full_name, phone").eq("id", r.customer_id).maybeSingle(),
      this.db.from("addresses").select("address_text, pincode, landmark").eq("id", r.address_id).maybeSingle(),
      r.order_id ? this.db.from("orders").select("id, display_id, status, est_amount, final_amount, advance_paid").eq("id", r.order_id).maybeSingle() : Promise.resolve({ data: null }),
    ]);
    const price = r.price == null ? null : Number(r.price);
    const advance = r.advance == null ? null : Number(r.advance);
    // Until the customer agrees the delivery charge is today's; after that it is the one saved.
    const deliveryFee = price == null ? null : r.delivery_fee != null ? Number(r.delivery_fee) : (await this.fee(r.customer_id, r.address_id, price)).charge;
    const total = price == null ? null : price + (deliveryFee ?? 0);
    // The bakery's UPI is shown to the customer only when there is something to pay.
    const pay = who !== "customer" || r.status === "accepted" || r.status === "paid";
    // The shop gets the customer's number and full address once it is an order, as with any order.
    const known = who === "admin" || r.status === "confirmed";
    const c = customer.data as { full_name: string | null; phone: string | null } | null;
    const a = address.data as { address_text: string; pincode: string; landmark?: string | null } | null;
    return {
      id: r.id,
      displayId: r.display_id,
      status: r.status,
      flavour: r.flavour,
      weightKg: Number(r.weight_kg),
      shape: r.shape ?? null,
      eggChoice: r.egg_choice ?? null,
      cakeMessage: r.cake_message ?? null,
      note: r.note ?? null,
      photos: photos.filter(Boolean) as string[],
      need: { startsAt: r.need_start, endsAt: r.need_end },
      deliver: r.deliver_start && r.deliver_end ? { startsAt: r.deliver_start, endsAt: r.deliver_end } : null,
      price,
      advance,
      deliveryFee,
      total,
      balance: total == null ? null : total - (advance ?? 0),
      shopNote: r.shop_note ?? null,
      quotedAt: r.quoted_at ?? null,
      rounds: r.rounds,
      roundsLeft: Math.max(0, CAKE_MAX_ROUNDS - r.rounds),
      changeNote: r.change_note ?? null,
      replyBy: r.reply_by ?? null,
      advanceProof: who === "customer" || who === "shop" || who === "admin" ? proof : null,
      advanceSentAt: r.advance_sent_at ?? null,
      advanceProblem: r.advance_problem ?? null,
      closedReason: r.closed_reason ?? null,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      shop: { id: shop.id, name: shop.shop_name, upiId: pay ? shop.upi_id : null, upiName: pay ? (shop.upi_name ?? shop.shop_name) : null },
      customer: { name: (c?.full_name ?? "").trim() || "Customer", phone: known ? (c?.phone ?? null) : null },
      address: { pincode: a?.pincode ?? null, text: known || who === "customer" ? (a?.address_text ?? null) : null, landmark: known || who === "customer" ? (a?.landmark ?? null) : null },
      order: order.data ? { id: order.data.id as string, displayId: order.data.display_id as string, status: order.data.status as string } : null,
      events: (events.data ?? []) as { id: number; actor: Actor; kind: string; note: string | null; data: Record<string, unknown> | null; created_at: string }[],
    };
  }

  /** One line of a list: enough for a card. */
  private async card(r: Row, names: Map<string, string>, shops: Map<string, string>) {
    return {
      id: r.id,
      displayId: r.display_id,
      status: r.status,
      flavour: r.flavour,
      weightKg: Number(r.weight_kg),
      eggChoice: r.egg_choice ?? null,
      photo: await this.sign(r.photos?.[0]),
      need: { startsAt: r.need_start, endsAt: r.need_end },
      deliver: r.deliver_start && r.deliver_end ? { startsAt: r.deliver_start, endsAt: r.deliver_end } : null,
      price: r.price == null ? null : Number(r.price),
      advance: r.advance == null ? null : Number(r.advance),
      rounds: r.rounds,
      changeNote: r.change_note ?? null,
      replyBy: r.reply_by ?? null,
      orderId: r.order_id,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      shopName: shops.get(r.dealer_id) ?? "",
      customerName: names.get(r.customer_id) ?? "Customer",
    };
  }

  private async cards(rows: Row[]) {
    const customerIds = [...new Set(rows.map((r) => r.customer_id))];
    const dealerIds = [...new Set(rows.map((r) => r.dealer_id))];
    const [{ data: ps }, { data: ds }] = await Promise.all([
      customerIds.length ? this.db.from("profiles").select("id, full_name").in("id", customerIds) : Promise.resolve({ data: [] as { id: string; full_name: string | null }[] }),
      dealerIds.length ? this.db.from("dealers").select("id, shop_name").in("id", dealerIds) : Promise.resolve({ data: [] as { id: string; shop_name: string }[] }),
    ]);
    const names = new Map((ps ?? []).map((p) => [p.id as string, ((p.full_name as string | null) ?? "").trim() || "Customer"]));
    const shops = new Map((ds ?? []).map((d) => [d.id as string, d.shop_name as string]));
    return Promise.all(rows.map((r) => this.card(r, names, shops)));
  }

  /** The time asked for must be one of bakery's delivery windows, far enough ahead for this bakery. */
  private async checkTime(slot: { startsAt: string; endsAt: string }, noticeHours: number, forShop = false) {
    await this.slots.checkOwn("bakery", slot);
    if (forShop) return;
    if (Date.parse(slot.startsAt) < Date.now() + noticeHours * 3600_000) {
      throw new ConflictException(`This bakery needs at least ${noticeHours} hours to make a custom cake. Please pick a later time.`);
    }
  }

  // ───────────────────────── customer ─────────────────────────

  /** The bakeries that take custom cakes for this address. Empty while bakery is switched off. */
  async shopsFor(customerId: string, addressId: string) {
    const { data: section } = await this.db.from("verticals").select("is_active").eq("type", "bakery").maybeSingle();
    if (!section?.is_active) return [];
    const { data: a } = await this.db.from("addresses").select("pincode, lat, lng").eq("id", addressId).eq("user_id", customerId).maybeSingle();
    if (!a) throw new NotFoundException("Address not found");
    const { data: shops, error } = await this.db.from("dealers").select(SHOP_COLS).eq("store_type", "bakery").eq("is_active", true).eq("custom_cakes", true).not("upi_id", "is", null);
    if (error) throw new BadRequestException(error.message);
    const out: { id: string; name: string; noticeHours: number; replyHours: number }[] = [];
    for (const s of (shops ?? []) as Shop[]) {
      const { data: serves } = await this.db.rpc("dealer_serves", { p_dealer: s.id, p_pincode: a.pincode, p_lat: a.lat, p_lng: a.lng });
      if (serves) out.push({ id: s.id, name: s.shop_name, noticeHours: s.custom_notice_hours, replyHours: s.custom_reply_hours });
    }
    return out;
  }

  /** The delivery times a customer can ask this bakery for. */
  async timesFor(dealerId: string) {
    const shop = await this.shop(dealerId);
    const { slots } = await this.slots.upcomingOwn("bakery");
    const from = Date.now() + shop.custom_notice_hours * 3600_000;
    return { noticeHours: shop.custom_notice_hours, slots: slots.filter((s) => Date.parse(s.startsAt) >= from) };
  }

  async create(customerId: string, input: CakeRequestInput) {
    const mine = await this.shopsFor(customerId, input.addressId);
    const shop = mine.find((s) => s.id === input.dealerId);
    if (!shop) throw new ConflictException("This bakery does not take custom cake orders for your address right now.");
    await this.checkTime(input.slot, shop.noticeHours);
    const { count } = await this.db.from("cake_requests").select("id", { count: "exact", head: true }).eq("customer_id", customerId).in("status", CAKE_REQUEST_OPEN);
    if ((count ?? 0) >= MAX_OPEN) throw new ConflictException("You already have custom cake requests waiting. Please finish or cancel one first.");

    const id = randomUUID();
    const photos: string[] = [];
    for (const [i, p] of input.photos.entries()) photos.push(await this.upload(id, `design-${i + 1}`, p));
    const { data, error } = await this.db
      .from("cake_requests")
      .insert({
        id,
        customer_id: customerId,
        dealer_id: input.dealerId,
        address_id: input.addressId,
        flavour: input.flavour,
        weight_kg: input.weightKg,
        shape: input.shape || null,
        egg_choice: input.eggChoice,
        cake_message: input.cakeMessage || null,
        note: input.note || null,
        photos,
        need_start: new Date(input.slot.startsAt).toISOString(),
        need_end: new Date(input.slot.endsAt).toISOString(),
        reply_by: new Date(Date.now() + shop.replyHours * 3600_000).toISOString(),
      })
      .select("*")
      .single();
    if (error) throw new BadRequestException(error.message);
    const r = data as Row;
    await this.event(r.id, "customer", "sent", input.note, { flavour: input.flavour, weightKg: input.weightKg, slot: input.slot });
    const what = `${input.flavour}, ${kg(input.weightKg)} · ${whenText(r.need_start, r.need_end)}`;
    void this.tellShop(r, {
      title: "New custom cake request",
      body: `${r.display_id} · ${what}. Open to see the design and reply with your price.`,
      ta: { title: "புதிய கஸ்டம் கேக் கோரிக்கை", body: `${r.display_id} · ${what}. டிசைனைப் பார்த்து உங்கள் விலையைச் சொல்லுங்கள்.` },
    });
    return this.view(r, "customer");
  }

  async mine(customerId: string) {
    const { data, error } = await this.db.from("cake_requests").select("*").eq("customer_id", customerId).order("created_at", { ascending: false }).limit(40);
    if (error) throw new BadRequestException(error.message);
    return this.cards((data ?? []) as Row[]);
  }

  private async own(customerId: string, id: string): Promise<Row> {
    const r = await this.row(id);
    if (r.customer_id !== customerId) throw new NotFoundException("Request not found");
    return r;
  }

  async detail(customerId: string, id: string) {
    return this.view(await this.own(customerId, id), "customer");
  }

  /** The customer agrees to the bakery's price and time. The delivery charge is fixed now. */
  async accept(customerId: string, id: string) {
    const before = await this.own(customerId, id);
    if (before.status !== "quoted" || before.price == null) throw new ConflictException("The bakery has not replied to this request yet.");
    const start = before.deliver_start ?? before.need_start;
    if (Date.parse(start) < Date.now() + TOO_LATE_MIN * 60_000) throw new ConflictException("It is too late for this delivery time. Please ask for a change of time.");
    const fee = await this.fee(customerId, before.address_id, Number(before.price));
    let r = await this.move(id, ["quoted"], {
      status: "accepted",
      delivery_fee: fee.charge,
      fee_free_above: fee.freeAbove,
      fee_rule_id: fee.ruleId,
      fee_reason: fee.reason,
      accepted_at: new Date().toISOString(),
      advance_problem: null,
    });
    await this.event(id, "customer", "accepted", null, { price: Number(r.price), advance: Number(r.advance ?? 0), deliveryFee: fee.charge });
    if (!Number(r.advance ?? 0)) {
      // No advance asked for: the order is placed straight away.
      r = await this.move(id, ["accepted"], { status: "paid" });
      return this.confirm(r, "system");
    }
    void this.tellShop(
      r,
      {
        title: "Customer agreed to your price",
        body: `${r.display_id} · ${rs(r.price)}. They will pay the advance of ${rs(r.advance)} to your UPI and send the screenshot.`,
        ta: { title: "வாடிக்கையாளர் உங்கள் விலையை ஏற்றார்", body: `${r.display_id} · ${rs(r.price)}. முன்பணம் ${rs(r.advance)} உங்கள் UPI-க்கு செலுத்தி ஸ்கிரீன்ஷாட் அனுப்புவார்.` },
      },
      false,
    );
    return this.view(r, "customer");
  }

  /** The customer wants something different from the bakery's reply: back to the bakery. */
  async change(customerId: string, id: string, input: CakeChangeInput) {
    const before = await this.own(customerId, id);
    if (!["quoted", "accepted"].includes(before.status)) throw new ConflictException("This request cannot be changed now.");
    if (before.rounds >= CAKE_MAX_ROUNDS) throw new ConflictException("This request has been changed many times. Please cancel it and send a new one.");
    const shop = await this.shop(before.dealer_id);
    if (input.slot) await this.checkTime(input.slot, shop.custom_notice_hours);
    const r = await this.move(id, ["quoted", "accepted"], {
      status: "sent",
      change_note: input.note,
      rounds: before.rounds + 1,
      reply_by: new Date(Date.now() + shop.custom_reply_hours * 3600_000).toISOString(),
      delivery_fee: null,
      fee_free_above: null,
      fee_rule_id: null,
      fee_reason: null,
      accepted_at: null,
      ...(input.weightKg ? { weight_kg: input.weightKg } : {}),
      ...(input.slot ? { need_start: new Date(input.slot.startsAt).toISOString(), need_end: new Date(input.slot.endsAt).toISOString(), deliver_start: null, deliver_end: null } : {}),
    });
    await this.event(id, "customer", "change", input.note, { weightKg: input.weightKg, slot: input.slot });
    void this.tellShop(r, {
      title: "Customer asked for a change",
      body: `${r.display_id} · "${input.note.slice(0, 90)}". Open to reply again.`,
      ta: { title: "வாடிக்கையாளர் மாற்றம் கேட்டார்", body: `${r.display_id} · "${input.note.slice(0, 90)}". திறந்து மீண்டும் பதில் சொல்லுங்கள்.` },
    });
    return this.view(r, "customer");
  }

  async cancel(customerId: string, id: string) {
    const before = await this.own(customerId, id);
    if (before.status === "paid") {
      throw new ConflictException("You have sent the payment screenshot, so the bakery is checking it. To cancel now, please contact Thanjozmart support.");
    }
    if (!["sent", "quoted", "accepted"].includes(before.status)) throw new ConflictException("This request is already closed.");
    const r = await this.move(id, ["sent", "quoted", "accepted"], { status: "cancelled", closed_reason: "customer", closed_at: new Date().toISOString() });
    await this.event(id, "customer", "cancelled");
    void this.tellShop(
      r,
      {
        title: "Custom cake request cancelled",
        body: `${r.display_id} · The customer cancelled this request. Nothing more to do.`,
        ta: { title: "கஸ்டம் கேக் கோரிக்கை ரத்து", body: `${r.display_id} · வாடிக்கையாளர் இந்தக் கோரிக்கையை ரத்து செய்தார்.` },
      },
      false,
    );
    return this.view(r, "customer");
  }

  /** The screenshot of the UPI payment. The bakery checks its own UPI app before the order is placed. */
  async sendAdvance(customerId: string, id: string, photo: string) {
    const before = await this.own(customerId, id);
    if (before.status !== "accepted") throw new ConflictException(before.status === "paid" ? "Your screenshot is already with the bakery." : "There is no advance to pay on this request right now.");
    const path = await this.upload(id, "advance", photo);
    const r = await this.move(id, ["accepted"], { status: "paid", advance_proof: path, advance_sent_at: new Date().toISOString(), advance_problem: null, admin_alerted_at: null });
    await this.event(id, "customer", "advance_sent", null, { advance: Number(r.advance ?? 0) });
    void this.tellShop(r, {
      title: `Advance ${rs(r.advance)} paid: please check`,
      body: `${r.display_id} · The customer sent a payment screenshot. Check your UPI app, then confirm the order.`,
      ta: { title: `முன்பணம் ${rs(r.advance)} செலுத்தப்பட்டது: சரிபார்க்கவும்`, body: `${r.display_id} · வாடிக்கையாளர் பேமெண்ட் ஸ்கிரீன்ஷாட் அனுப்பினார். உங்கள் UPI ஆப்பில் பார்த்து ஆர்டரை உறுதி செய்யுங்கள்.` },
    });
    return this.view(r, "customer");
  }

  // ───────────────────────── bakery ─────────────────────────

  async dealerOf(profileId: string): Promise<Shop> {
    const { data } = await this.db.from("dealers").select(SHOP_COLS).eq("profile_id", profileId).eq("is_active", true).maybeSingle();
    if (!data) throw new ForbiddenException("Not a dealer");
    return data as Shop;
  }

  settingsOf(shop: Shop) {
    return {
      isBakery: shop.store_type === "bakery",
      customCakes: shop.custom_cakes,
      upiId: shop.upi_id,
      upiName: shop.upi_name,
      noticeHours: shop.custom_notice_hours,
      replyHours: shop.custom_reply_hours,
    };
  }

  async saveSettings(dealerId: string, input: CakeSettingsInput) {
    const shop = await this.shop(dealerId);
    if (shop.store_type !== "bakery") throw new BadRequestException("Custom cakes are for bakeries only.");
    const upiId = input.upiId === undefined ? shop.upi_id : input.upiId || null;
    if (input.customCakes && !upiId) throw new BadRequestException("Add your UPI ID first: the customer pays the advance to it.");
    const { data, error } = await this.db
      .from("dealers")
      .update({
        custom_cakes: input.customCakes,
        upi_id: upiId,
        upi_name: input.upiName === undefined ? shop.upi_name : input.upiName || null,
        ...(input.noticeHours ? { custom_notice_hours: input.noticeHours } : {}),
        ...(input.replyHours ? { custom_reply_hours: input.replyHours } : {}),
      })
      .eq("id", dealerId)
      .select(SHOP_COLS)
      .single();
    if (error) throw new BadRequestException(error.message);
    return this.settingsOf(data as Shop);
  }

  async shopList(dealerId: string) {
    const since = new Date(Date.now() - 60 * 86400_000).toISOString();
    const { data, error } = await this.db.from("cake_requests").select("*").eq("dealer_id", dealerId).gte("created_at", since).order("updated_at", { ascending: false }).limit(80);
    if (error) throw new BadRequestException(error.message);
    const rows = (data ?? []) as Row[];
    // What the bakery has to act on comes first: a screenshot to check, then a request to answer.
    const rank = (s: string) => (s === "paid" ? 0 : s === "sent" ? 1 : s === "accepted" ? 2 : s === "quoted" ? 3 : 4);
    rows.sort((a, b) => rank(a.status) - rank(b.status));
    return { requests: await this.cards(rows), todo: rows.filter((r) => r.status === "paid" || r.status === "sent").length };
  }

  private async theirs(dealerId: string, id: string): Promise<Row> {
    const r = await this.row(id);
    if (r.dealer_id !== dealerId) throw new NotFoundException("Request not found");
    return r;
  }

  async shopDetail(dealerId: string, id: string) {
    const r = await this.theirs(dealerId, id);
    const view = await this.view(r, "shop");
    // The times the bakery can offer instead, when it cannot make the time asked for.
    const open = r.status === "sent" || r.status === "quoted";
    const slots = open ? (await this.slots.upcomingOwn("bakery")).slots.filter((s) => Date.parse(s.startsAt) > Date.now() + TOO_LATE_MIN * 60_000) : [];
    return { ...view, slots };
  }

  /** The bakery's reply: price, advance, when it can deliver, a note. */
  async quote(dealerId: string, id: string, input: CakeQuoteInput) {
    const before = await this.theirs(dealerId, id);
    if (!["sent", "quoted"].includes(before.status)) throw new ConflictException("This request is not waiting for your reply.");
    const other = input.slot && (Date.parse(input.slot.startsAt) !== Date.parse(before.need_start) || Date.parse(input.slot.endsAt) !== Date.parse(before.need_end)) ? input.slot : null;
    if (other) await this.checkTime(other, 0, true);
    const start = other?.startsAt ?? before.need_start;
    if (Date.parse(start) < Date.now() + TOO_LATE_MIN * 60_000) throw new ConflictException("That delivery time is too near. Please pick a later time.");
    const r = await this.move(id, ["sent", "quoted"], {
      status: "quoted",
      price: input.price,
      advance: input.advance,
      deliver_start: other ? new Date(other.startsAt).toISOString() : null,
      deliver_end: other ? new Date(other.endsAt).toISOString() : null,
      shop_note: input.note || null,
      quoted_at: new Date().toISOString(),
      reply_by: null,
    });
    await this.event(id, "shop", "quoted", input.note, { price: input.price, advance: input.advance, slot: other });
    const when = whenText(r.deliver_start ?? r.need_start, r.deliver_end ?? r.need_end);
    const shop = await this.shop(dealerId);
    this.tellCustomer(r, {
      title: `${shop.shop_name} replied about your cake`,
      body: `${rs(input.price)}${input.advance ? `, advance ${rs(input.advance)}` : ""} · ${other ? "can deliver " : ""}${when}. Open to agree or ask for a change.`,
      ta: { title: `${shop.shop_name} உங்கள் கேக்கிற்கு பதில் சொன்னது`, body: `${rs(input.price)}${input.advance ? `, முன்பணம் ${rs(input.advance)}` : ""} · ${when}. ஏற்க அல்லது மாற்றம் கேட்க திறக்கவும்.` },
    });
    return this.shopDetail(dealerId, id);
  }

  async decline(dealerId: string, id: string, note?: string | null) {
    const before = await this.theirs(dealerId, id);
    if (!["sent", "quoted"].includes(before.status)) throw new ConflictException("This request cannot be declined now.");
    const r = await this.move(id, ["sent", "quoted"], { status: "declined", closed_reason: note || "declined", closed_at: new Date().toISOString() });
    await this.event(id, "shop", "declined", note);
    this.tellCustomer(r, {
      title: "Sorry, the bakery cannot make this cake",
      body: `${r.display_id}${note ? ` · "${note.slice(0, 90)}"` : ""}. You can send a new request any time.`,
      ta: { title: "மன்னிக்கவும், பேக்கரியால் இந்தக் கேக்கைச் செய்ய முடியாது", body: `${r.display_id}${note ? ` · "${note.slice(0, 90)}"` : ""}. எப்போது வேண்டுமானாலும் புதிய கோரிக்கை அனுப்பலாம்.` },
    });
    return this.shopDetail(dealerId, id);
  }

  /** The bakery has looked in its UPI app: the money is there (the order is placed), or it is not. */
  async checkAdvance(dealerId: string, id: string, received: boolean, note?: string | null) {
    const before = await this.theirs(dealerId, id);
    if (before.status !== "paid") {
      if (before.status === "confirmed" && received) return this.shopDetail(dealerId, id);
      throw new ConflictException("There is no payment to check on this request.");
    }
    if (received) {
      await this.confirm(before, "shop");
      return this.shopDetail(dealerId, id);
    }
    const problem = note || "The bakery could not find this payment.";
    const r = await this.move(id, ["paid"], { status: "accepted", advance_problem: problem });
    await this.event(id, "shop", "advance_missing", problem);
    this.tellCustomer(r, {
      title: "The bakery could not find your payment",
      body: `${r.display_id} · "${problem.slice(0, 90)}". Please check and send the screenshot again.`,
      ta: { title: "பேக்கரியால் உங்கள் பேமெண்ட்டைக் கண்டுபிடிக்க முடியவில்லை", body: `${r.display_id} · சரிபார்த்து ஸ்கிரீன்ஷாட்டை மீண்டும் அனுப்புங்கள்.` },
    });
    return this.shopDetail(dealerId, id);
  }

  /** The request becomes the order. */
  private async confirm(r: Row, actor: Actor) {
    const otp = String(randomInt(1000, 10000));
    const { data, error } = await this.db.rpc("create_cake_order", { p_request: r.id, p_otp_hash: await bcrypt.hash(otp, 8), p_otp: otp });
    if (error) {
      if (error.code === "FC409") throw new ConflictException(error.message);
      throw new BadRequestException(error.message);
    }
    const o = (Array.isArray(data) ? data[0] : data) as { order_id: string; display_id: string; est_amount: number };
    const after = await this.row(r.id);
    // The bakery keeps the whole cake price: nothing goes to the app from it.
    await this.db.from("orders").update({ app_charge: 0 }).eq("id", o.order_id).is("app_charge", null);
    // It joins the bakery's trip for the promised time: once marked ready it waits for that
    // time and goes with the bakery's other orders of the same time, one rider for all.
    await this.batch.attach(o.order_id, after.dealer_id, { starts_at: after.deliver_start ?? after.need_start, ends_at: after.deliver_end ?? after.need_end });
    // The bakery is reminded to start: a few hours before the cake must be ready (half an hour before the promised time).
    const remindAt = new Date(after.deliver_start ?? after.need_start).getTime() - (30 + CAKE_START_REMIND_MIN) * 60_000;
    if (remindAt - Date.now() > 10 * 60_000) await this.db.from("orders").update({ prep_remind_at: new Date(remindAt).toISOString() }).eq("id", o.order_id);
    const balance = Math.max(0, Number(o.est_amount) - Number(after.advance ?? 0));
    await this.event(r.id, actor, "advance_ok", null, { orderId: o.order_id, orderDisplayId: o.display_id, balance });
    const when = whenText(after.deliver_start ?? after.need_start, after.deliver_end ?? after.need_end);
    this.tellCustomer(after, {
      title: "Your custom cake order is confirmed",
      body: `${o.display_id} · ${when}. ${balance ? `Pay the rest, ${rs(balance)}, at delivery.` : "Nothing more to pay."}`,
      ta: { title: "உங்கள் கஸ்டம் கேக் ஆர்டர் உறுதியானது", body: `${o.display_id} · ${when}. ${balance ? `மீதி ${rs(balance)} டெலிவரியின்போது செலுத்துங்கள்.` : "இனி செலுத்த எதுவும் இல்லை."}` },
    });
    if (actor !== "shop") {
      void this.tellShop(after, {
        title: "Custom cake order placed",
        body: `${o.display_id} · ${when}. The customer agreed; no advance was asked.`,
        ta: { title: "கஸ்டம் கேக் ஆர்டர் பதிவானது", body: `${o.display_id} · ${when}.` },
      });
    }
    return this.view(after, "customer");
  }

  // ───────────────────────── admin ─────────────────────────

  async adminList(status?: string) {
    let q = this.db.from("cake_requests").select("*").order("updated_at", { ascending: false }).limit(200);
    if (status === "open") q = q.in("status", CAKE_REQUEST_OPEN);
    else if (status) q = q.eq("status", status);
    const { data, error } = await q;
    if (error) throw new BadRequestException(error.message);
    const { data: shops } = await this.db.from("dealers").select(SHOP_COLS).eq("store_type", "bakery").order("shop_name");
    return { requests: await this.cards((data ?? []) as Row[]), bakeries: ((shops ?? []) as Shop[]).map((s) => ({ id: s.id, name: s.shop_name, isActive: s.is_active, ...this.settingsOf(s) })) };
  }

  async adminDetail(id: string) {
    return this.view(await this.row(id), "admin");
  }

  /** Support closes a request that is still open (for example after sorting out a payment by phone). */
  async adminClose(id: string, note: string) {
    const r = await this.move(id, CAKE_REQUEST_OPEN, { status: "cancelled", closed_reason: `support: ${note}`, closed_at: new Date().toISOString() });
    await this.event(id, "admin", "cancelled", note);
    this.tellCustomer(r, {
      title: "Your custom cake request was closed",
      body: `${r.display_id} · Thanjozmart support closed this request: "${note.slice(0, 90)}".`,
      ta: { title: "உங்கள் கஸ்டம் கேக் கோரிக்கை மூடப்பட்டது", body: `${r.display_id} · Thanjozmart உதவிக் குழு இந்தக் கோரிக்கையை மூடியது.` },
    });
    void this.tellShop(r, { title: "Custom cake request closed by support", body: `${r.display_id} · "${note.slice(0, 90)}"`, ta: { title: "கஸ்டம் கேக் கோரிக்கையை உதவிக் குழு மூடியது", body: r.display_id } }, false);
    return this.view(r, "admin");
  }

  // ───────────────────────── closing what nobody answered ─────────────────────────

  /**
   * The customer has paid and is waiting: ring the bakery again until it says
   * "received" or "not received". Each reminder is kept in the request's
   * history, so a restart or a second server never sends the same one twice.
   */
  private async remindToCheck(r: Row, sentAt: number, now: Date) {
    const hour = new Date(now.getTime() + 5.5 * 3600_000).getUTCHours();
    if (hour < PAY_REMIND_HOURS.from || hour >= PAY_REMIND_HOURS.until) return;
    const { data: done } = await this.db.from("cake_request_events").select("id").eq("request_id", r.id).eq("kind", "reminder").gte("created_at", new Date(sentAt).toISOString());
    const n = (done ?? []).length;
    const afterMin = n < PAY_REMIND_MIN.length ? PAY_REMIND_MIN[n] : PAY_REMIND_MIN[PAY_REMIND_MIN.length - 1] + (n - PAY_REMIND_MIN.length + 1) * PAY_REMIND_EVERY_MIN;
    const waited = Math.floor((now.getTime() - sentAt) / 60_000);
    if (waited < afterMin) return;
    await this.event(r.id, "system", "reminder", null, { n: n + 1, waitedMin: waited });
    const wait = waited >= 120 ? `${Math.floor(waited / 60)} hours` : `${waited} minutes`;
    const waitTa = waited >= 120 ? `${Math.floor(waited / 60)} மணி நேரம்` : `${waited} நிமிடம்`;
    void this.tellShop(r, {
      title: `Check the payment and confirm the order · ${rs(r.advance)}`,
      body: `${r.display_id} · The customer paid the advance ${wait} ago and is waiting. Check your UPI app, then tap "Money received".`,
      ta: { title: `பேமெண்டைச் சரிபார்த்து ஆர்டரை உறுதி செய்யுங்கள் · ${rs(r.advance)}`, body: `${r.display_id} · வாடிக்கையாளர் ${waitTa} முன்பு முன்பணம் செலுத்திக் காத்திருக்கிறார். உங்கள் UPI ஆப்பில் பார்த்து, "பணம் வந்தது" என்பதைத் தட்டுங்கள்.` },
    });
  }

  async sweep() {
    const now = new Date();
    const { data, error } = await this.db.from("cake_requests").select("*").in("status", CAKE_REQUEST_OPEN).limit(500);
    if (error) throw new Error(error.message);
    for (const r of (data ?? []) as Row[]) {
      const start = Date.parse(r.deliver_start ?? r.need_start);
      const replyBy = r.reply_by ? Date.parse(r.reply_by as string) : null;
      try {
        if (r.status === "paid") {
          // Money may have moved: never closed by the app. Left too long, the admins are told.
          const sent = r.advance_sent_at ? Date.parse(r.advance_sent_at as string) : now.getTime();
          await this.remindToCheck(r, sent, now);
          if (!r.admin_alerted_at && now.getTime() - sent > ADMIN_ALERT_MIN * 60_000) {
            await this.db.from("cake_requests").update({ admin_alerted_at: now.toISOString() }).eq("id", r.id);
            void this.push
              .toRoles(["admin"], { title: "Custom cake: advance not confirmed", body: `${r.display_id} · The customer sent a payment screenshot hours ago and the bakery has not answered.`, data: { kind: "cake", requestId: r.id } })
              .catch(() => undefined);
          }
          continue;
        }
        if (r.status === "sent" && replyBy != null && now.getTime() > replyBy) {
          const x = await this.move(r.id, ["sent"], { status: "expired", closed_reason: "no_reply", closed_at: now.toISOString() });
          await this.event(r.id, "system", "expired", "The bakery did not reply in time.");
          this.tellCustomer(x, {
            title: "Sorry, the bakery is not ready to take your order",
            body: `${r.display_id} · The bakery has not replied to your custom cake request, so we have closed it. Please try again after some time.`,
            ta: { title: "மன்னிக்கவும், பேக்கரி உங்கள் ஆர்டரை ஏற்கத் தயாராக இல்லை", body: `${r.display_id} · பேக்கரி பதில் தராததால் இந்தக் கோரிக்கையை மூடியுள்ளோம். சிறிது நேரம் கழித்து மீண்டும் முயலுங்கள்.` },
          });
          void this.tellShop(x, { title: "Custom cake request closed", body: `${r.display_id} · It was not answered in time, so the customer was told to try later.`, ta: { title: "கஸ்டம் கேக் கோரிக்கை மூடப்பட்டது", body: `${r.display_id} · நேரத்தில் பதில் தரப்படவில்லை.` } }, false);
          continue;
        }
        if (start - now.getTime() < TOO_LATE_MIN * 60_000) {
          const x = await this.move(r.id, ["sent", "quoted", "accepted"], { status: "expired", closed_reason: "too_late", closed_at: now.toISOString() });
          await this.event(r.id, "system", "expired", "The delivery time came too near.");
          this.tellCustomer(x, {
            title: "Your custom cake request was closed",
            body: `${r.display_id} · It was not finished in time for the delivery you asked for. You can send a new request.`,
            ta: { title: "உங்கள் கஸ்டம் கேக் கோரிக்கை மூடப்பட்டது", body: `${r.display_id} · நீங்கள் கேட்ட டெலிவரி நேரத்திற்குள் இது முடியவில்லை. புதிய கோரிக்கை அனுப்பலாம்.` },
          });
        }
      } catch (e) {
        console.warn("[cake] sweep", r.display_id, (e as Error).message);
      }
    }
  }
}
