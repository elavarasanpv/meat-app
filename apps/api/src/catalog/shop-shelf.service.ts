import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { OrdersService } from "../orders/orders.service";
import { PushService } from "../push/push.service";
import { SupabaseService } from "../supabase.service";
import { CatalogService, type Master } from "./catalog.service";

type Actor = { id: string };
type Images = { store(kind: "shop", id: string, file: { buffer: Buffer; mimetype?: string; size: number }): Promise<{ path: string }>; remove(p: string | null | undefined): Promise<void> };
type PhotoRow = { dealer_id: string; product_key: string; master_product_id: string; images: string[]; pending: string[] | null; status: "pending" | "approved" | "rejected"; reject_reason: string | null; asked_at: string | null };
type Line = { id: string; order_id: string; master_product_id: string };
type OpenOrder = { id: string; displayId: string; status: string; lines: Line[] };

/** How many photos of its own a shop can put on a Thanjozmart product. */
export const MAX_SHOP_PHOTOS = 3;
/** Orders the shop has said yes to and not packed yet: it has to make them. */
const ACCEPTED = ["ACCEPTED", "PACKING"];
/** Orders still waiting for the shop's answer (kept for it, or offered to it). */
const WAITING = ["PLACED", "DEALER_ASSIGNED"];

/**
 * What a bakery does with a product on its shelf beyond prices:
 *
 *  - its own photos of a Thanjozmart catalogue product. They wait for the
 *    admin's approval; once approved, customers see them wherever the product
 *    is shown as coming from this shop (0083);
 *  - taking a product off its shelf for good, and what then happens to the
 *    orders that have it. An order the shop accepted has to be delivered, so
 *    the product stays until then. An order still waiting for the shop's
 *    answer loses that item (the customer is told, and the rest goes ahead),
 *    or is cancelled when it was the only item. Hiding a product does the same
 *    to the waiting orders;
 *  - putting a product on a festival card the admin made (Christmas, New
 *    Year). Only this shop's listing of it shows on the card (0084).
 */
/** How many products one shop can put on one festival card. */
const MAX_FESTIVAL_PICKS = 20;

@Injectable()
export class ShopShelfService {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly catalog: CatalogService,
    private readonly push: PushService,
    private readonly orders: OrdersService,
  ) {}
  private get db() {
    return this.supabase.admin;
  }

  /** Every size of the product, the one asked for, and the key its sizes share. */
  private async productOf(masterId: string) {
    const lead = await this.catalog.getMaster(masterId);
    if (lead.vertical_type !== "bakery") throw new NotFoundException("Product not found");
    let all: Master[] = [lead];
    if (lead.variant_group) {
      const { data } = await this.db.from("master_products").select("id, name, name_ta, pack_size, variant_group, scope, owner_dealer_id, is_combo, is_active, vertical_type").eq("variant_group", lead.variant_group);
      all = (data ?? []) as unknown as Master[];
    }
    return { lead, all, ids: all.map((r) => r.id), key: lead.variant_group ?? lead.id };
  }

  private async sells(dealerId: string, ids: string[]) {
    const { count } = await this.db.from("store_products").select("master_product_id", { count: "exact", head: true }).eq("dealer_id", dealerId).in("master_product_id", ids);
    return !!count;
  }

  // ───────────────────────── the shop's own photos ─────────────────────────

  private async photoRow(dealerId: string, key: string) {
    const { data, error } = await this.db.from("shop_product_photos").select("dealer_id, product_key, master_product_id, images, pending, status, reject_reason, asked_at").eq("dealer_id", dealerId).eq("product_key", key).maybeSingle();
    // Before the 0083 database update there are simply no shop photos.
    if (error) return null;
    return (data ?? null) as PhotoRow | null;
  }

  /** As the shop app shows it: what customers see now, what is waiting, and the admin's answer. */
  async shopPhotos(dealerId: string, key: string) {
    const r = await this.photoRow(dealerId, key);
    return {
      live: r?.images ?? [],
      pending: r?.pending ?? null,
      status: r ? r.status : ("none" as const),
      reason: r?.status === "rejected" ? r.reject_reason : null,
      max: MAX_SHOP_PHOTOS,
    };
  }

  /** A product the shop sells and did not make itself: the only kind that takes photos of the shop's own. */
  private async photoProduct(dealerId: string, masterId: string) {
    const p = await this.productOf(masterId);
    if (p.lead.is_combo) throw new BadRequestException("A combo shows the photos of its items.");
    if (p.lead.scope === "store" && p.lead.owner_dealer_id === dealerId) throw new BadRequestException("This is your own product. Change its photos in the product itself.");
    if (!(await this.sells(dealerId, p.ids))) throw new NotFoundException("Product not found");
    return p;
  }

  /** Add a photo of the shop's own. It joins the set waiting for the admin. */
  async addShopPhoto(dealerId: string, masterId: string, file: { buffer: Buffer; mimetype?: string; size: number }, images: Images) {
    const p = await this.photoProduct(dealerId, masterId);
    const cur = await this.photoRow(dealerId, p.key);
    const working = cur?.pending ?? cur?.images ?? [];
    if (working.length >= MAX_SHOP_PHOTOS) throw new BadRequestException(`You can add up to ${MAX_SHOP_PHOTOS} photos. Remove one first.`);
    const stored = await images.store("shop", `${dealerId}/p-${p.key}`, file);
    const now = new Date().toISOString();
    const { error } = await this.db.from("shop_product_photos").upsert({
      dealer_id: dealerId,
      product_key: p.key,
      master_product_id: p.lead.id,
      images: cur?.images ?? [],
      pending: [...working, stored.path],
      status: "pending",
      reject_reason: null,
      asked_at: now,
      updated_at: now,
    });
    if (error) {
      await images.remove(stored.path);
      throw new BadRequestException(/shop_product_photos/.test(error.message) ? "Your own photos need the 0083 database update first." : error.message);
    }
    // One alert when a product starts waiting, not one for each photo.
    if (!cur?.pending) void this.tellAdmins(dealerId, p.lead.name);
    return this.shopPhotos(dealerId, p.key);
  }

  /** Put a new photo in the place of one. The new one waits for approval like any added photo. */
  async replaceShopPhoto(dealerId: string, masterId: string, index: number, file: { buffer: Buffer; mimetype?: string; size: number }, images: Images) {
    const p = await this.photoProduct(dealerId, masterId);
    const cur = await this.photoRow(dealerId, p.key);
    const working = cur?.pending ?? cur?.images ?? [];
    if (!cur || !(index >= 0 && index < working.length)) throw new NotFoundException("Photo not found");
    const stored = await images.store("shop", `${dealerId}/p-${p.key}`, file);
    const old = working[index];
    const now = new Date().toISOString();
    const { error } = await this.db
      .from("shop_product_photos")
      .update({ pending: working.map((x, i) => (i === index ? stored.path : x)), status: "pending", reject_reason: null, asked_at: now, updated_at: now })
      .eq("dealer_id", dealerId)
      .eq("product_key", p.key);
    if (error) {
      await images.remove(stored.path);
      throw new BadRequestException(error.message);
    }
    // A live photo stays until the new set is approved; one that was only waiting goes now.
    if (!cur.images.includes(old)) await images.remove(old);
    if (!cur.pending) void this.tellAdmins(dealerId, p.lead.name);
    return this.shopPhotos(dealerId, p.key);
  }

  /**
   * Remove the photo at this place. Taking a photo away needs no approval, so
   * when nothing new is left waiting the change is live at once. With no photo
   * left the product shows the Thanjozmart photos again.
   */
  async removeShopPhoto(dealerId: string, masterId: string, index: number, images: Images) {
    const p = await this.photoProduct(dealerId, masterId);
    const cur = await this.photoRow(dealerId, p.key);
    const working = cur?.pending ?? cur?.images ?? [];
    if (!cur || !(index >= 0 && index < working.length)) throw new NotFoundException("Photo not found");
    const next = working.filter((_, i) => i !== index);
    const gone = working[index];
    const live = new Set(cur.images);
    const now = new Date().toISOString();
    if (next.every((x) => live.has(x))) {
      // Only approved photos are left: this is the live set now.
      const dropped = [...cur.images.filter((x) => !next.includes(x)), ...(live.has(gone) ? [] : [gone])];
      if (!next.length) await this.db.from("shop_product_photos").delete().eq("dealer_id", dealerId).eq("product_key", p.key);
      else await this.db.from("shop_product_photos").update({ images: next, pending: null, status: "approved", reject_reason: null, updated_at: now }).eq("dealer_id", dealerId).eq("product_key", p.key);
      for (const f of new Set(dropped)) await images.remove(f);
    } else {
      await this.db.from("shop_product_photos").update({ pending: next, status: "pending", updated_at: now }).eq("dealer_id", dealerId).eq("product_key", p.key);
      if (!live.has(gone)) await images.remove(gone);
    }
    return this.shopPhotos(dealerId, p.key);
  }

  /** Back to the Thanjozmart photos: every photo of the shop's own goes, live and waiting. */
  async clearShopPhotos(dealerId: string, key: string, images: Images) {
    const cur = await this.photoRow(dealerId, key);
    if (!cur) return;
    await this.db.from("shop_product_photos").delete().eq("dealer_id", dealerId).eq("product_key", key);
    for (const f of new Set([...cur.images, ...(cur.pending ?? [])])) await images.remove(f);
  }

  async resetShopPhotos(dealerId: string, masterId: string, images: Images) {
    const p = await this.photoProduct(dealerId, masterId);
    await this.clearShopPhotos(dealerId, p.key, images);
    return this.shopPhotos(dealerId, p.key);
  }

  private async tellAdmins(dealerId: string, product: string) {
    try {
      const { data: shop } = await this.db.from("dealers").select("shop_name").eq("id", dealerId).maybeSingle();
      await this.push.toRoles(["admin"], {
        title: "Shop photos to approve",
        body: `${shop?.shop_name ?? "A bakery"} added its own photos of ${product}.`,
        data: { kind: "shop_photos" },
        channelId: "orders",
      });
    } catch (e) {
      console.warn("[shelf] photo alert", (e as Error).message);
    }
  }

  /** Admin: every shop photo set waiting for an answer, oldest first. */
  async waitingPhotos() {
    const { data, error } = await this.db
      .from("shop_product_photos")
      .select("dealer_id, product_key, images, pending, asked_at, dealers(shop_name), master_products(name, name_ta, image_path, more_images)")
      .not("pending", "is", null)
      .order("asked_at");
    // Before the 0083 database update: nothing can be waiting.
    if (error) return [];
    return (data ?? []).map((r) => {
      const m = r.master_products as unknown as { name: string; name_ta: string | null; image_path: string | null; more_images: string[] | null } | null;
      return {
        dealerId: r.dealer_id as string,
        productKey: r.product_key as string,
        shop: (r.dealers as unknown as { shop_name: string } | null)?.shop_name ?? "",
        product: m?.name ?? "",
        productTa: m?.name_ta ?? null,
        /** The Thanjozmart photos, for comparing. */
        catalogue: [m?.image_path, ...(m?.more_images ?? [])].filter((x): x is string => !!x),
        /** The shop's photos customers see now (empty = the Thanjozmart ones). */
        live: (r.images as string[]) ?? [],
        /** What the shop is asking for. */
        pending: (r.pending as string[]) ?? [],
        askedAt: r.asked_at as string | null,
      };
    });
  }

  /** Admin: approve the waiting photos (they go live), or turn them down with a reason (what was live stays). */
  async decidePhotos(admin: Actor, dealerId: string, key: string, approve: boolean, reason: string | null, images: Images) {
    const cur = await this.photoRow(dealerId, key);
    if (!cur?.pending) throw new NotFoundException("Nothing is waiting for this product");
    const now = new Date().toISOString();
    const stamp = { decided_at: now, decided_by: admin.id, updated_at: now, pending: null };
    const drop = approve ? cur.images.filter((x) => !cur.pending!.includes(x)) : cur.pending.filter((x) => !cur.images.includes(x));
    const { error } = approve
      ? await this.db.from("shop_product_photos").update({ ...stamp, images: cur.pending, status: "approved", reject_reason: null }).eq("dealer_id", dealerId).eq("product_key", key)
      : await this.db.from("shop_product_photos").update({ ...stamp, status: "rejected", reject_reason: reason }).eq("dealer_id", dealerId).eq("product_key", key);
    if (error) throw new BadRequestException(error.message);
    for (const f of new Set(drop)) await images.remove(f);
    void this.tellShop(dealerId, cur.master_product_id, approve, reason);
    return { ok: true };
  }

  private async tellShop(dealerId: string, masterId: string, approved: boolean, reason: string | null) {
    try {
      const [{ data: d }, { data: m }] = await Promise.all([
        this.db.from("dealers").select("profile_id").eq("id", dealerId).maybeSingle(),
        this.db.from("master_products").select("name, name_ta").eq("id", masterId).maybeSingle(),
      ]);
      if (!d?.profile_id) return;
      const name = (m?.name as string) ?? "your product";
      const nameTa = (m?.name_ta as string | null) ?? name;
      await this.push.toProfiles([d.profile_id as string], approved
        ? {
            title: "Your photos are approved",
            body: `Customers now see your photos of ${name}.`,
            ta: { title: "உங்கள் புகைப்படங்கள் ஏற்கப்பட்டன", body: `${nameTa}: வாடிக்கையாளர்கள் இனி உங்கள் புகைப்படங்களைப் பார்ப்பார்கள்.` },
            data: { kind: "stock" },
            channelId: "orders",
          }
        : {
            title: "Your photos were not approved",
            body: `${name}: ${reason ?? "Please add clearer photos."}`,
            ta: { title: "உங்கள் புகைப்படங்கள் ஏற்கப்படவில்லை", body: `${nameTa}: ${reason ?? "தெளிவான புகைப்படங்களைச் சேர்க்கவும்."}` },
            data: { kind: "stock" },
            channelId: "orders",
          });
    } catch (e) {
      console.warn("[shelf] photo answer", (e as Error).message);
    }
  }

  // ───────────────────────── orders that have the product ─────────────────────────

  /** This shop's live orders that have any of these products: the ones it accepted, and the ones still waiting for its answer. */
  async openOrders(dealerId: string, ids: string[]) {
    if (!ids.length) return { accepted: [] as OpenOrder[], waiting: [] as OpenOrder[] };
    const { data, error } = await this.db
      .from("order_items")
      .select("id, order_id, master_product_id, orders!inner(id, display_id, status, dealer_id)")
      .in("master_product_id", ids)
      .eq("unavailable", false)
      .eq("orders.dealer_id", dealerId)
      .in("orders.status", [...ACCEPTED, ...WAITING]);
    if (error) throw new BadRequestException(error.message);
    const by = new Map<string, OpenOrder>();
    for (const r of data ?? []) {
      const o = r.orders as unknown as { id: string; display_id: string; status: string };
      const have = by.get(o.id) ?? { id: o.id, displayId: o.display_id, status: o.status, lines: [] };
      have.lines.push({ id: r.id as string, order_id: o.id, master_product_id: r.master_product_id as string });
      by.set(o.id, have);
    }
    const all = [...by.values()].sort((a, b) => a.displayId.localeCompare(b.displayId));
    return { accepted: all.filter((o) => ACCEPTED.includes(o.status)), waiting: all.filter((o) => WAITING.includes(o.status)) };
  }

  /**
   * The gate before a product is hidden or removed. Waiting orders need the
   * shop's yes (`confirm`) because their customers are told; with it, the item
   * is taken off them. Returns the accepted orders, for the caller to mention.
   */
  async beforeOffShelf(dealerId: string, ids: string[], productName: { name: string; name_ta: string | null }, confirm: boolean, actor: Actor) {
    const { accepted, waiting } = await this.openOrders(dealerId, ids);
    if (waiting.length && !confirm) {
      throw new ConflictException({
        code: "orders_waiting",
        message: `${waiting.length === 1 ? "1 order is" : `${waiting.length} orders are`} waiting for your answer with this product. If you go on, it is taken off ${waiting.length === 1 ? "that order" : "those orders"} and the customer is told.`,
        orders: waiting.map((o) => o.displayId),
        accepted: accepted.map((o) => o.displayId),
      });
    }
    let dropped = 0;
    let cancelled = 0;
    for (const o of waiting) {
      const out = await this.dropFromOrder(dealerId, o, productName, actor).catch((e) => {
        console.warn("[shelf] drop from order", o.displayId, (e as Error).message);
        return null;
      });
      if (out === "cancelled") cancelled += 1;
      else if (out === "dropped") dropped += 1;
    }
    return { accepted: accepted.map((o) => o.displayId), dropped, cancelled };
  }

  /** Take the product's lines off one waiting order; cancel the order when nothing else is on it. Tells the customer. */
  private async dropFromOrder(dealerId: string, open: OpenOrder, product: { name: string; name_ta: string | null }, actor: Actor): Promise<"dropped" | "cancelled" | null> {
    const db = this.db;
    const { data: o } = await db
      .from("orders")
      .select("id, display_id, status, customer_id, delivery_fee, discount_amount, dealers(shop_name), order_items(id, unavailable, requested_kg, unit_price_per_kg, is_free)")
      .eq("id", open.id)
      .maybeSingle();
    // The shop answered it in the meantime: it is no longer ours to change.
    if (!o || !WAITING.includes(o.status as string)) return null;
    const gone = new Set(open.lines.map((l) => l.id));
    const items = (o.order_items ?? []) as { id: string; unavailable: boolean; requested_kg: number; unit_price_per_kg: number; is_free: boolean | null }[];
    const rest = items.filter((i) => !i.unavailable && !gone.has(i.id));
    const shop = (o.dealers as unknown as { shop_name: string } | null)?.shop_name ?? "The bakery";
    const nameTa = product.name_ta ?? product.name;

    // Nothing the customer pays for is left: the order has no reason to go on.
    if (!rest.some((i) => !i.is_free)) {
      await this.orders.transition({ orderId: open.id, to: "CANCELLED", actorId: actor.id, note: `shop no longer delivers: ${product.name}` });
      await db.from("orders").update({ cancel_reason: "shop_item" }).eq("id", open.id);
      await db.from("order_assignments").update({ outcome: "cancelled", responded_at: new Date().toISOString() }).eq("order_id", open.id).eq("outcome", "pending");
      void this.push
        .toProfiles([o.customer_id as string], {
          title: "Your order was cancelled",
          body: `${o.display_id} · Sorry, ${shop} no longer delivers ${product.name}, and it was the only item. You don't need to pay anything.`,
          ta: { title: "உங்கள் ஆர்டர் ரத்து செய்யப்பட்டது", body: `${o.display_id} · மன்னிக்கவும், ${shop} இப்போது ${nameTa} டெலிவரி செய்வதில்லை; ஆர்டரில் அது மட்டுமே இருந்தது. நீங்கள் எதுவும் செலுத்த வேண்டியதில்லை.` },
          data: { kind: "status", status: "CANCELLED", orderId: open.id },
          channelId: "delivery",
        })
        .catch((e) => console.warn("[shelf] cancel push", (e as Error).message));
      return "cancelled";
    }

    const { error } = await db.from("order_items").update({ unavailable: true }).in("id", [...gone]);
    if (error) throw new BadRequestException(error.message);
    const itemsTotal = rest.reduce((sum, i) => sum + Math.round(Number(i.unit_price_per_kg) * Number(i.requested_kg)), 0);
    const discount = Math.min(Math.round(Number(o.discount_amount ?? 0)), itemsTotal);
    const estAmount = itemsTotal - discount + Number(o.delivery_fee ?? 0);
    await db.from("orders").update({ est_amount: estAmount }).eq("id", open.id);
    await db.from("order_status_history").insert({ order_id: open.id, from_status: o.status, to_status: o.status, actor_id: actor.id, note: `shop no longer delivers: ${product.name}` });
    void this.push
      .toProfiles([o.customer_id as string], {
        title: "An item was taken off your order",
        body: `${o.display_id} · Sorry, ${shop} no longer delivers ${product.name}. The rest of your order is going ahead. New total ₹${estAmount}.`,
        ta: { title: "உங்கள் ஆர்டரில் ஒரு பொருள் நீக்கப்பட்டது", body: `${o.display_id} · மன்னிக்கவும், ${shop} இப்போது ${nameTa} டெலிவரி செய்வதில்லை. மீதமுள்ள ஆர்டர் தொடர்கிறது. புதிய மொத்தம் ₹${estAmount}.` },
        data: { kind: "status", status: o.status, orderId: open.id },
        channelId: "delivery",
      })
      .catch((e) => console.warn("[shelf] item push", (e as Error).message));
    return "dropped";
  }

  // ───────────────────────── off the shelf for good ─────────────────────────

  /**
   * Remove a product from the shop. A Thanjozmart product leaves this shop
   * only (it can be added again from the catalogue); a product of the shop's
   * own is closed. Refused while an accepted order has it, or a combo of the
   * shop is made with it.
   */
  async remove(dealerId: string, masterId: string, confirm: boolean, actor: Actor, images: Images) {
    const p = await this.productOf(masterId);
    if (p.lead.is_combo) throw new BadRequestException("Remove a combo from the combo itself.");
    const own = p.lead.scope === "store" && p.lead.owner_dealer_id === dealerId;
    if (!own && !(await this.sells(dealerId, p.ids))) throw new NotFoundException("Product not found");

    const { data: uses } = await this.db.from("combo_items").select("combo_id").in("part_id", p.ids);
    const comboIds = [...new Set((uses ?? []).map((u) => u.combo_id as string))];
    const { data: inCombo } = comboIds.length ? await this.db.from("master_products").select("name").in("id", comboIds).eq("owner_dealer_id", dealerId).eq("is_active", true).limit(1) : { data: [] as { name: string }[] };
    const combo = inCombo?.[0]?.name as string | undefined;
    if (combo) throw new ConflictException({ code: "in_combo", message: `This product is in your combo "${combo}". Take it out of the combo, or remove the combo, first.` });

    const { accepted } = await this.openOrders(dealerId, p.ids);
    if (accepted.length) {
      throw new ConflictException({
        code: "orders_accepted",
        message: `You have accepted ${accepted.length === 1 ? "an order" : `${accepted.length} orders`} with this product (${accepted.map((o) => o.displayId).join(", ")}). Please deliver ${accepted.length === 1 ? "it" : "them"} first, then remove the product.`,
        orders: accepted.map((o) => o.displayId),
      });
    }
    const out = await this.beforeOffShelf(dealerId, p.ids, p.lead, confirm, actor);

    const { error } = await this.db.from("store_products").delete().eq("dealer_id", dealerId).in("master_product_id", p.ids);
    if (error) throw new BadRequestException(error.message);
    await this.clearShopPhotos(dealerId, p.key, images);
    // The shop's own product is closed (kept for the orders that had it), not deleted.
    if (own) await this.db.from("master_products").update({ is_active: false }).in("id", p.ids);
    return { ok: true, dropped: out.dropped, cancelled: out.cancelled };
  }

  // ───────────────────────── festival cards (0084) ─────────────────────────

  /** The festival cards that are on and not over yet (India's date), the nearest first. Empty before the 0084 database update. */
  private async openFestivals() {
    const today = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
    const { data, error } = await this.db
      .from("catalog_tags")
      .select("id, name, name_ta, image_path, festival_day, show_from, theme")
      .eq("vertical_type", "bakery")
      .eq("kind", "festival")
      .eq("is_active", true)
      .gte("festival_day", today)
      .order("festival_day");
    if (error) return [];
    return (data ?? []) as { id: string; name: string; name_ta: string | null; image_path: string | null; festival_day: string; show_from: string | null; theme: string | null }[];
  }

  /**
   * For the shop app: the open festival cards, each with the products this shop put on it
   * (`mine`) and the ones Thanjozmart put there for every bakery (`ours`), as product keys.
   */
  async myFestivals(dealerId: string) {
    const list = await this.openFestivals();
    if (!list.length) return [];
    const ids = list.map((x) => x.id);
    const [{ data: picks }, { data: links }] = await Promise.all([
      this.db.from("shop_festival_products").select("tag_id, product_key").eq("dealer_id", dealerId).in("tag_id", ids),
      this.db.from("master_product_tags").select("tag_id, product:master_products(id, variant_group)").in("tag_id", ids),
    ]);
    const mine = new Map<string, Set<string>>();
    for (const r of picks ?? []) mine.set(r.tag_id as string, (mine.get(r.tag_id as string) ?? new Set()).add(r.product_key as string));
    const ours = new Map<string, Set<string>>();
    for (const r of (links ?? []) as unknown as { tag_id: string; product: { id: string; variant_group: string | null } | null }[]) {
      if (r.product) ours.set(r.tag_id, (ours.get(r.tag_id) ?? new Set()).add(r.product.variant_group ?? r.product.id));
    }
    return list.map((x) => ({ ...x, mine: [...(mine.get(x.id) ?? [])], ours: [...(ours.get(x.id) ?? [])] }));
  }

  /** Put one of the shop's products on a festival card, or take it off. Only this shop's listing shows there. */
  async setFestivalPick(dealerId: string, tagId: string, masterId: string, on: boolean) {
    const p = await this.productOf(masterId);
    if (!(await this.sells(dealerId, p.ids))) throw new NotFoundException("Product not found");
    if (on) {
      if (!(await this.openFestivals()).some((x) => x.id === tagId)) throw new BadRequestException("That festival card is no longer open. Pull down to refresh.");
      const { count } = await this.db.from("shop_festival_products").select("tag_id", { count: "exact", head: true }).eq("dealer_id", dealerId).eq("tag_id", tagId);
      if ((count ?? 0) >= MAX_FESTIVAL_PICKS) throw new BadRequestException(`A shop can put up to ${MAX_FESTIVAL_PICKS} products on one festival card. Take one off first.`);
      const { error } = await this.db.from("shop_festival_products").upsert({ dealer_id: dealerId, tag_id: tagId, product_key: p.key, master_product_id: p.lead.id }, { onConflict: "dealer_id,tag_id,product_key" });
      if (error) throw new BadRequestException(error.message);
    } else {
      const { error } = await this.db.from("shop_festival_products").delete().eq("dealer_id", dealerId).eq("tag_id", tagId).eq("product_key", p.key);
      if (error) throw new BadRequestException(error.message);
    }
    return { ok: true };
  }

  /** For the admin: what shops put on a festival card. */
  async festivalShopPicks(tagId: string) {
    const { data, error } = await this.db
      .from("shop_festival_products")
      .select("dealer_id, product_key, added_at, dealer:dealers(shop_name), product:master_products(id, name, pack_size, image_path, variant_group)")
      .eq("tag_id", tagId)
      .order("added_at", { ascending: false });
    if (error) return [];
    return ((data ?? []) as unknown as { dealer_id: string; product_key: string; added_at: string; dealer: { shop_name: string } | null; product: { id: string; name: string; pack_size: string | null; image_path: string | null; variant_group: string | null } | null }[]).map((r) => ({
      dealer_id: r.dealer_id,
      shop_name: r.dealer?.shop_name ?? "",
      product_key: r.product_key,
      name: r.product?.name ?? "",
      pack_size: r.product?.variant_group ? null : r.product?.pack_size ?? null,
      image_path: r.product?.image_path ?? null,
      added_at: r.added_at,
    }));
  }

  /** For the admin: take a shop's product off a festival card. */
  async removeFestivalPick(tagId: string, dealerId: string, key: string) {
    const { error } = await this.db.from("shop_festival_products").delete().eq("tag_id", tagId).eq("dealer_id", dealerId).eq("product_key", key);
    if (error) throw new BadRequestException(error.message);
    return { ok: true };
  }
}
