import { z } from "zod";
import { CANCEL_REASONS, ORDER_STATUSES } from "./order-state";
import { CARD_BACKGROUNDS, PAYMENT_MODES, ROLES } from "./constants";

export const roleSchema = z.enum(ROLES);
export const orderStatusSchema = z.enum(ORDER_STATUSES);
export const paymentModeSchema = z.enum(PAYMENT_MODES);

export const orderItemInputSchema = z.object({
  productId: z.string().uuid(),
  /** Kg (0.5 steps) for weight products, piece count for eggs. */
  qty: z.number().positive().max(50),
  size: z.enum(["small", "medium", "large"]).optional(),
  notes: z.string().max(300).optional(),   // "remove neck, keep liver"
});

export const deliverySlotSchema = z.object({
  startsAt: z.string().datetime({ offset: true }),
  endsAt: z.string().datetime({ offset: true }),
});

export const placeOrderSchema = z.object({
  addressId: z.string().uuid(),
  /** Left out for a quick delivery: the server sets the time itself. */
  slot: deliverySlotSchema.optional(),
  /** Quick delivery: as soon as possible, for the extra charge the admin set. */
  quick: z.boolean().optional(),
  /** Prepaid UPI comes with the payment gateway later. */
  paymentMode: z.enum(["cod", "upi_on_delivery"]),
  items: z.array(orderItemInputSchema).min(1).max(20),
  /** Coupon the customer typed in the cart; the server picks the best offer either way. */
  couponCode: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{3,20}$/).optional(),
  /** One id per checkout, sent with every attempt; the server never makes a second order for the same id. */
  requestId: z.string().uuid().optional(),
}).refine((o) => o.quick || !!o.slot, { message: "Pick a delivery time" });

/** Items the customer adds to an order they already placed (allowed until the shop accepts). */
export const addOrderItemsSchema = z.object({
  items: z.array(orderItemInputSchema).min(1).max(10),
});

/** Grocery line: a master product from the chosen shop; qty in packs/pieces, or kg for loose items. */
export const groceryOrderItemSchema = z.object({
  masterProductId: z.string().uuid(),
  qty: z.number().positive().max(99),
  notes: z.string().max(300).optional(),
});
/** POST /orders/grocery — items for the address's pincode; the server picks the shop(s). No coupons in G2. */
export const placeGroceryOrderSchema = z.object({
  addressId: z.string().uuid(),
  /** Left out for a quick delivery: the server sets the time itself. */
  slot: deliverySlotSchema.optional(),
  quick: z.boolean().optional(),
  paymentMode: z.enum(["cod", "upi_on_delivery"]),
  items: z.array(groceryOrderItemSchema).min(1).max(40),
  /** One id per checkout, sent with every attempt; the server never makes a second order for the same id. */
  requestId: z.string().uuid().optional(),
}).refine((o) => o.quick || !!o.slot, { message: "Pick a delivery time" });
export type PlaceGroceryOrderInput = z.infer<typeof placeGroceryOrderSchema>;

export const addressInputSchema = z.object({
  label: z.string().min(1).max(30),
  addressText: z.string().min(5).max(300),
  landmark: z.string().max(120).optional(),
  pincode: z.string().regex(/^[1-9]\d{5}$/),
});

export const packOrderSchema = z.object({
  orderId: z.string().uuid(),
  labelCode: z.string().regex(/^LBL-\d{6}$/),
  actualWeights: z.array(
    z.object({ orderItemId: z.string().uuid(), actualKg: z.number().positive() })
  ),
  packedPhotoPath: z.string().min(1),
});

export const deliverOrderSchema = z.object({
  orderId: z.string().uuid(),
  otp: z.string().length(4).regex(/^\d{4}$/),
  handoverPhotoPath: z.string().min(1),
  paymentMethod: z.enum(["cash", "upi_qr"]).optional(), // required for COD orders
  lat: z.number().optional(),
  lng: z.number().optional(),
});

export const riderLocationSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  heading: z.number().min(0).max(360).optional(),
  speedKmh: z.number().min(0).max(200).optional(),
});

/** Reasons a rider may mark a stop as failed (after calling and waiting). */
export const DELIVERY_FAIL_REASONS = ["no_answer", "refused", "wrong_address", "other"] as const;

/** Pick up one or more RIDER_ASSIGNED orders at the same shop; starts a trip. */
export const riderPickupSchema = z.object({
  // up to 3 single orders, or one slot batch (as many as the admin allows per trip)
  orderIds: z.array(z.string().uuid()).min(1).max(30),
});

/** Hand over one stop: the customer's OTP plus how they paid. */
export const riderDeliverSchema = z.object({
  orderId: z.string().uuid(),
  otp: z.string().regex(/^\d{4}$/, "4-digit OTP"),
  payment: z.enum(["cash", "upi"]),
});

export const riderFailSchema = z.object({
  orderId: z.string().uuid(),
  reason: z.enum(DELIVERY_FAIL_REASONS),
  photoPath: z.string().max(500).optional(),
});

/** Day-end cash hand-over to the admin. */
export const riderCashSubmitSchema = z.object({
  amount: z.number().min(0).max(100000),
});

/** A batch of GPS fixes from the rider app (sent live, or buffered while offline). */
export const riderLocationBatchSchema = z.object({
  points: z
    .array(
      z.object({
        lat: z.number().min(-90).max(90),
        lng: z.number().min(-180).max(180),
        heading: z.number().min(0).max(360).optional(),
        speedKmh: z.number().min(0).max(200).optional(),
        /** When the phone took the fix (ISO). */
        at: z.string().datetime(),
      }),
    )
    .min(1)
    .max(300),
});

export const DEALER_REJECT_REASONS = ["out_of_stock", "closing", "too_busy", "other"] as const;

export const dealerAcceptSchema = z.object({
  orderId: z.string().uuid(),
  /** Minutes until the order will be packed and ready for pickup. Not needed for a for-later order: that is ready by its slot. */
  readyMinutes: z.number().int().min(5).max(120).optional(),
});

export const dealerRejectSchema = z.object({
  orderId: z.string().uuid(),
  reason: z.enum(DEALER_REJECT_REASONS),
  note: z.string().max(200).optional(),
});

export const itemUnavailableSchema = z.object({
  orderId: z.string().uuid(),
  orderItemId: z.string().uuid(),
});

export const weighItemSchema = z.object({
  orderId: z.string().uuid(),
  orderItemId: z.string().uuid(),
  /** Actual packed weight in kg (or piece count for per-piece items). */
  actualQty: z.number().positive().max(100),
  /** Storage path of the scale photo in the order-proofs bucket. */
  photoPath: z.string().min(1).max(500).optional(),
});

/** Photo of one packed item on the weighing scale (already uploaded to the order-proofs bucket). */
export const itemPhotoSchema = z.object({
  orderId: z.string().uuid(),
  orderItemId: z.string().uuid(),
  /** Storage path: <orderId>/<orderItemId>-<time>.jpg */
  photoPath: z.string().min(1).max(500),
});

export const shopStateSchema = z.object({
  isOpen: z.boolean().optional(),
  /** ISO time the shop stays closed until; null clears it. */
  closedUntil: z.string().datetime({ offset: true }).nullable().optional(),
});

/** A shop marks one day (India date, YYYY-MM-DD) closed, or open again. */
export const shopClosedDaySchema = z
  .object({
    day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    /** Last day of a range (from `day` to `until`, both included). Left out for one day. */
    until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    closed: z.boolean(),
  })
  .refine((v) => !v.until || v.until >= v.day, { message: "The last day must be on or after the first day", path: ["until"] });

/** A shop that is closing cannot do these orders: the admin is told, with the reason. */
export const shopCantDoSchema = z.object({
  orderIds: z.array(z.string().uuid()).min(1).max(50),
  reason: z.string().trim().min(2).max(200),
});

export const stockSchema = z.object({
  productId: z.string().uuid(),
  /** null = in stock; an ISO time = out until then; "infinity" = until switched on. */
  outOfStockUntil: z.union([z.string().datetime({ offset: true }), z.literal("infinity"), z.null()]),
});

/** A meat shop updates its live market (counter) price for a product. */
export const marketPriceSchema = z.object({
  productId: z.string().uuid(),
  price: z.number().positive().max(100000),
});

export const cancelOrderSchema = z.object({
  reason: z.enum(CANCEL_REASONS),
  note: z.string().max(200).optional(),
});

export type OrderItemInput = z.infer<typeof orderItemInputSchema>;
export type DeliverySlotInput = z.infer<typeof deliverySlotSchema>;
export type PlaceOrderInput = z.infer<typeof placeOrderSchema>;
export type AddOrderItemsInput = z.infer<typeof addOrderItemsSchema>;
export type AddressInput = z.infer<typeof addressInputSchema>;
export type RiderLocationInput = z.infer<typeof riderLocationSchema>;
export type RiderPickupInput = z.infer<typeof riderPickupSchema>;
export type RiderLocationBatchInput = z.infer<typeof riderLocationBatchSchema>;
export type RiderDeliverInput = z.infer<typeof riderDeliverSchema>;
export type RiderFailInput = z.infer<typeof riderFailSchema>;
export type RiderCashSubmitInput = z.infer<typeof riderCashSubmitSchema>;
export type CancelOrderInput = z.infer<typeof cancelOrderSchema>;
export type PackOrderInput = z.infer<typeof packOrderSchema>;
export type DealerAcceptInput = z.infer<typeof dealerAcceptSchema>;
export type DealerRejectInput = z.infer<typeof dealerRejectSchema>;
export type ShopClosedDayInput = z.infer<typeof shopClosedDaySchema>;
export type ShopCantDoInput = z.infer<typeof shopCantDoSchema>;
export type ItemUnavailableInput = z.infer<typeof itemUnavailableSchema>;
export type WeighItemInput = z.infer<typeof weighItemSchema>;
export type ItemPhotoInput = z.infer<typeof itemPhotoSchema>;
export type ShopStateInput = z.infer<typeof shopStateSchema>;
export type StockInput = z.infer<typeof stockSchema>;
export type MarketPriceInput = z.infer<typeof marketPriceSchema>;
export type DeliverOrderInput = z.infer<typeof deliverOrderSchema>;

// ───────────────────────── admin ─────────────────────────
/** Indian mobile number, 10 digits (a leading +91/91/0 is stripped). */
export const indianMobileSchema = z
  .string()
  .transform((s) => s.replace(/\D/g, "").replace(/^(91|0)(?=\d{10}$)/, ""))
  .pipe(z.string().regex(/^[6-9]\d{9}$/, "Enter a 10-digit mobile number"));

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM");

export const adminShopSchema = z.object({
  phone: indianMobileSchema,
  ownerName: z.string().trim().min(2).max(80),
  shopName: z.string().trim().min(2).max(80),
  fssaiNo: z.string().trim().max(20).optional().nullable(),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  pincodes: z.array(z.string().regex(/^[1-9]\d{5}$/)).min(1, "Pick at least one pincode"),
  openWindows: z.array(z.tuple([hhmm, hhmm])).min(1).max(4),
  weeklyOff: z.number().int().min(0).max(6).nullable(),
  /** Meat shop: the week days it takes orders for (0 = Sunday … 6 = Saturday). Null = every day. Omitted = unchanged. */
  workDays: z.array(z.number().int().min(0).max(6)).min(1).max(7).nullable().optional(),
  /** Meat shop: show its part-week products in the customer app's Specials banner. Omitted = unchanged. */
  showSpecials: z.boolean().optional(),
  products: z.array(z.object({ productId: z.string().uuid(), pricePerKg: z.number().positive().max(100000) })),
  isActive: z.boolean().optional(),
  /** Which vertical the shop sells (G1). Omitted = unchanged (meat for new shops). */
  storeType: z.enum(["meat", "grocery"]).optional(),
});
export type AdminShopInput = z.infer<typeof adminShopSchema>;

export const adminRiderSchema = z.object({
  phone: indianMobileSchema,
  name: z.string().trim().min(2).max(80),
  vehicle: z.string().trim().max(20).optional().nullable(),
  isActive: z.boolean().optional(),
});
export type AdminRiderInput = z.infer<typeof adminRiderSchema>;

export const adminCancelSchema = z.object({ reason: z.string().trim().min(3).max(200) });
export const adminReassignShopSchema = z.object({ dealerId: z.string().uuid().optional() });
export const adminCashVerifySchema = z.object({
  received: z.number().min(0).max(1_000_000),
  note: z.string().trim().max(200).optional(),
});

export const adminProfileSchema = z.object({ name: z.string().trim().min(2).max(80) });
export const adminInviteSchema = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email"),
  note: z.string().trim().max(80).optional(),
  appUrl: z.string().url(),
});

// ───────────────────────── support ─────────────────────────
export const TICKET_TYPES = ["missing_item", "quality", "late", "rider_behaviour", "charged_wrong", "other"] as const;
export type TicketType = (typeof TICKET_TYPES)[number];

export const createTicketSchema = z.object({
  orderId: z.string().uuid().optional(),
  orderItemId: z.string().uuid().optional(),
  type: z.enum([...TICKET_TYPES, "delivery_failed", "app_issue", "cash_dispute"]),
  body: z.string().trim().min(5, "Tell us a little more").max(1000),
  photoBase64: z.string().max(1_500_000).optional(), // ~1 MB JPEG
});
export type CreateTicketInput = z.infer<typeof createTicketSchema>;

export const ticketReplySchema = z.object({
  body: z.string().trim().min(1).max(1000),
  photoBase64: z.string().max(1_500_000).optional(),
});

export const ticketResolveSchema = z.object({
  resolution: z.enum(["credit", "refund_upi", "apology", "none"]),
  fault: z.enum(["shop", "rider", "thanjozmart", "customer", "none"]),
  amount: z.number().positive().max(100_000).optional(),
  note: z.string().trim().max(500).optional(),
});
export type TicketResolveInput = z.infer<typeof ticketResolveSchema>;

/** Auto-credit: missing-item claims up to this much, with a photo, settle instantly. */
export const AUTO_CREDIT_MAX = 100;
/** …but only once per customer per this many days. */
export const AUTO_CREDIT_COOLDOWN_DAYS = 7;

// ───────────────────────── ratings ─────────────────────────
const stars = z.number().int().min(1).max(5);
const note = z.string().trim().max(300).optional().nullable();
/** Quick chips a customer can tap about the delivery; the apps translate them. */
export const RIDER_TAGS = ["fast", "polite", "packaging", "careful", "late", "rude", "packaging_bad", "not_hygienic"] as const;
export const rateOrderSchema = z.object({
  rider: z.object({ stars, note, tags: z.array(z.enum(RIDER_TAGS)).max(8).optional() }).optional().nullable(),
  app: z.object({ stars, note }).optional().nullable(),
  items: z.array(z.object({ orderItemId: z.string().uuid(), stars, note })).max(30),
});
export type RateOrderInput = z.infer<typeof rateOrderSchema>;

// ───────────────────────── offers ─────────────────────────
export const adminOfferSchema = z.object({
  kind: z.enum(["banner", "coupon"]),
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{3,20}$/, "3–20 letters or digits").optional().nullable(),
  title: z.string().trim().min(3).max(80),
  titleTa: z.string().trim().max(120).optional().nullable(),
  subtitle: z.string().trim().max(120).optional().nullable(),
  imageBase64: z.string().max(1_500_000).optional().nullable(), // new upload
  removeImage: z.boolean().optional(), // drop the current photo
  tint: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional().nullable(),
  discountType: z.enum(["percent", "flat"]),
  discountValue: z.number().positive().max(100_000),
  maxDiscount: z.number().positive().max(100_000).optional().nullable(),
  minOrder: z.number().positive().max(1_000_000).optional().nullable(),
  categoryId: z.string().uuid().optional().nullable(),
  subcategoryId: z.string().uuid().optional().nullable(),
  productIds: z.array(z.string().uuid()).max(50).optional().nullable(),
  pincodes: z.array(z.string().regex(/^[1-9]\d{5}$/)).optional().nullable(),
  startsAt: z.string().datetime({ offset: true }),
  endsAt: z.string().datetime({ offset: true }),
  isActive: z.boolean().optional(),
  sort: z.number().int().min(0).max(999).optional(),
  shopSharePct: z.number().min(0).max(100),
  firstOrderOnly: z.boolean().optional(),
  perCustomerLimit: z.number().int().positive().max(1000).optional().nullable(),
  totalLimit: z.number().int().positive().max(1_000_000).optional().nullable(),
}).superRefine((v, ctx) => {
  if (v.kind === "coupon" && !v.code) ctx.addIssue({ code: "custom", path: ["code"], message: "A coupon needs a code" });
  if (v.discountType === "percent" && v.discountValue > 90) ctx.addIssue({ code: "custom", path: ["discountValue"], message: "Percent discounts are capped at 90%" });
  if (new Date(v.endsAt) <= new Date(v.startsAt)) ctx.addIssue({ code: "custom", path: ["endsAt"], message: "Must end after it starts" });
});
export type AdminOfferInput = z.infer<typeof adminOfferSchema>;

export const offerQuoteSchema = z.object({
  items: z.array(z.object({ productId: z.string().uuid(), qty: z.number().positive().max(100), price: z.number().positive().max(100_000) })).min(1).max(20),
  couponCode: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{3,20}$/).optional(),
  pincode: z.string().regex(/^[1-9]\d{5}$/).optional(),
});
export type OfferQuoteInput = z.infer<typeof offerQuoteSchema>;

export const adminHeadlineSchema = z
  .object({
    title: z.string().trim().min(3).max(60),
    titleTa: z.string().trim().max(80).optional().nullable(),
    subtitle: z.string().trim().max(80).optional().nullable(),
    subtitleTa: z.string().trim().max(100).optional().nullable(),
    startsAt: z.string().datetime({ offset: true }),
    endsAt: z.string().datetime({ offset: true }),
    isActive: z.boolean().optional(),
  })
  .refine((v) => new Date(v.endsAt) > new Date(v.startsAt), { path: ["endsAt"], message: "Must end after it starts" });
export type AdminHeadlineInput = z.infer<typeof adminHeadlineSchema>;

/** Admin pricing: selling price (default or one pincode) and shop cost. */
export const adminSellPriceSchema = z.object({
  productId: z.string().uuid(),
  /** null / absent = the default price for every pincode. */
  pincode: z.string().regex(/^[1-9]\d{5}$/).optional().nullable(),
  /** null with a pincode = remove that override (back to the default). */
  price: z.number().positive().max(100000).nullable(),
});
export const adminShopPriceSchema = z.object({
  dealerId: z.string().uuid(),
  productId: z.string().uuid(),
  price: z.number().positive().max(100000),
});
/** Margin mode: the selling price follows the shop cost by this %; null goes back to a fixed price. */
export const adminMarginSchema = z.object({
  productId: z.string().uuid(),
  marginPct: z.number().positive().max(500).nullable(),
});
/** The live market (counter) price at one shop; null clears it. */
export const adminMarketPriceSchema = z.object({
  dealerId: z.string().uuid(),
  productId: z.string().uuid(),
  price: z.number().positive().max(100000).nullable(),
});
/** The admin switches a meat product in or out of stock at one shop. */
export const adminMeatStockSchema = z.object({
  dealerId: z.string().uuid(),
  productId: z.string().uuid(),
  outOfStockUntil: z.union([z.string().datetime({ offset: true }), z.literal("infinity"), z.null()]),
});
/** A meat product's own settings: sold per kg or per piece, on sale or not, and the price before discount. */
export const adminMeatProductSchema = z.object({
  productId: z.string().uuid(),
  unit: z.enum(["kg", "piece"]).optional(),
  isActive: z.boolean().optional(),
  /** null removes the discount. */
  wasPrice: z.number().positive().max(100000).nullable().optional(),
});
/** Spending outside orders, for the P&L. */
export const EXPENSE_CATEGORIES = ["rider_pay", "marketing", "fuel", "staff", "packaging", "rent", "tech", "other"] as const;
export const adminExpenseSchema = z.object({
  spentOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  category: z.enum(EXPENSE_CATEGORIES),
  amount: z.number().positive().max(10000000),
  note: z.string().trim().max(200).optional().nullable(),
  /** Meat only, grocery only, or shared (null). */
  vertical: z.enum(["meat", "grocery"]).optional().nullable(),
});
export type AdminExpenseInput = z.infer<typeof adminExpenseSchema>;
export type AdminMarketPriceInput = z.infer<typeof adminMarketPriceSchema>;
export type AdminMeatStockInput = z.infer<typeof adminMeatStockSchema>;
export type AdminMeatProductInput = z.infer<typeof adminMeatProductSchema>;
export type AdminSellPriceInput = z.infer<typeof adminSellPriceSchema>;
export type AdminShopPriceInput = z.infer<typeof adminShopPriceSchema>;
export type AdminMarginInput = z.infer<typeof adminMarginSchema>;

/** Automatic customer pushes: salary day, weekend, and "we miss you" after a quiet spell. */
export const AUTO_PUSH_KINDS = ["salary_day", "weekend", "inactive", "reorder"] as const;
export const AUTO_PUSH_AUDIENCES = ["all", "ordered", "never_ordered"] as const;
export const autoPushSchema = z.object({
  enabled: z.boolean(),
  title: z.string().trim().min(3).max(60),
  body: z.string().trim().min(3).max(160),
  titleTa: z.string().trim().max(80).optional().nullable(),
  bodyTa: z.string().trim().max(220).optional().nullable(),
  sendAt: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Pick a time"),
  dayOfMonth: z.number().int().min(1).max(31),
  weekday: z.number().int().min(0).max(6),
  inactiveDays: z.number().int().min(2).max(90),
  audience: z.enum(AUTO_PUSH_AUDIENCES),
  pincodes: z.array(z.string().regex(/^\d{6}$/, "A pincode has 6 digits")).max(50),
});
export type AutoPushInput = z.infer<typeof autoPushSchema>;
export const autoPushTestSchema = z.object({ phone: z.string().regex(/^\d{10}$/, "Type a 10-digit phone number") });

/** A promo push from the admin: "Sunday special", a new offer, a notice to shops or riders. */
export const BROADCAST_AUDIENCES = ["customers", "shops", "riders", "all"] as const;
export const adminBroadcastSchema = z.object({
  title: z.string().trim().min(3).max(60),
  body: z.string().trim().min(3).max(140),
  titleTa: z.string().trim().max(80).optional().nullable(),
  bodyTa: z.string().trim().max(180).optional().nullable(),
  audience: z.enum(BROADCAST_AUDIENCES),
  /** Tapping the push opens this offer in the customer app. */
  offerId: z.string().uuid().optional().nullable(),
});
export type AdminBroadcastInput = z.infer<typeof adminBroadcastSchema>;

// ───────────────────────── catalog (grocery vertical, G1) ─────────────────────────
// See docs/grocery-g1.md. Meat keeps its legacy products tables; these schemas
// serve master_products / store_products / catalog_imports.
export const VERTICALS = ["meat", "grocery"] as const;
export const verticalSchema = z.enum(VERTICALS);
export const catalogUnitSchema = z.enum(["piece", "pack", "kg"]);
const money = z.number().positive().max(100_000);
const barcode = z.string().trim().regex(/^\d{8,14}$/, "Barcode is 8–14 digits");

export const catalogCategorySchema = z.object({
  verticalType: verticalSchema,
  parentId: z.string().uuid().nullable().optional(),
  name: z.string().trim().min(1).max(80),
  nameTa: z.string().trim().max(80).nullable().optional(),
  imagePath: z.string().max(500).nullable().optional(),
  sort: z.number().int().min(0).max(9999).optional(),
  isActive: z.boolean().optional(),
});
export type CatalogCategoryInput = z.infer<typeof catalogCategorySchema>;

export const masterProductSchema = z.object({
  verticalType: verticalSchema.optional(),
  categoryId: z.string().uuid().nullable().optional(),
  barcode: barcode.nullable().optional(),
  name: z.string().trim().min(2).max(120),
  nameTa: z.string().trim().max(120).nullable().optional(),
  brand: z.string().trim().max(80).nullable().optional(),
  packSize: z.string().trim().max(40).nullable().optional(),
  unit: catalogUnitSchema.optional(),
  minQty: z.number().positive().max(100).optional(),
  qtyStep: z.number().positive().max(100).optional(),
  mrp: money.nullable().optional(),
  imagePath: z.string().max(500).nullable().optional(),
  cardBg: z.enum(CARD_BACKGROUNDS).optional(),
  description: z.string().trim().max(600).nullable().optional(),
  descriptionTa: z.string().trim().max(600).nullable().optional(),
  isActive: z.boolean().optional(),
});
export type MasterProductInput = z.infer<typeof masterProductSchema>;

/** approve = shared master; keep_own = approved but store-only; reject = hidden. */
export const masterReviewSchema = z.object({
  action: z.enum(["approve", "keep_own", "reject"]),
  note: z.string().trim().max(300).optional(),
});
export const masterBulkReviewSchema = z.object({
  ids: z.array(z.string().uuid()).min(1).max(500),
  action: z.enum(["approve", "reject"]),
});
export const masterMergeSchema = z.object({ targetId: z.string().uuid() });

/** A shop listing a master product. selling defaults to shop (mode 'same'). */
export const storeListingSchema = z.object({
  masterProductId: z.string().uuid(),
  shopPrice: money,
  sellingPrice: money.optional(),
  priceMode: z.enum(["same", "custom"]).optional(),
});
export const storeListingPatchSchema = z.object({
  shopPrice: money.optional(),
  sellingPrice: money.optional(),
  priceMode: z.enum(["same", "custom"]).optional(),
  outOfStockUntil: z.union([z.string().datetime({ offset: true }), z.literal("infinity"), z.null()]).optional(),
  stockQty: z.number().int().min(0).max(100_000).nullable().optional(),
  isActive: z.boolean().optional(),
});
/** Admin sets (locks) the customer price; null hands it back to the shop. */
export const adminStoreSellingSchema = z.object({ sellingPrice: money.nullable() });

/** Shop adds its own item: a master row it owns (scope store, live at once) + its listing in one call. */
export const customProductSchema = z.object({
  name: z.string().trim().min(2).max(120),
  nameTa: z.string().trim().max(120).nullable().optional(),
  brand: z.string().trim().max(80).nullable().optional(),
  description: z.string().trim().max(600).nullable().optional(),
  descriptionTa: z.string().trim().max(600).nullable().optional(),
  categoryId: z.string().uuid().nullable().optional(),
  barcode: barcode.nullable().optional(),
  unit: catalogUnitSchema,
  packSize: z.string().trim().max(40).nullable().optional(),
  mrp: money.nullable().optional(),
  minQty: z.number().positive().max(100).optional(),
  qtyStep: z.number().positive().max(100).optional(),
  shopPrice: money,
  sellingPrice: money.optional(),
  priceMode: z.enum(["same", "custom"]).optional(),
});
export type CustomProductInput = z.infer<typeof customProductSchema>;

/** Shop edits an item it added itself: details, MRP and both prices in one save. */
export const ownProductPatchSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  nameTa: z.string().trim().max(120).nullable().optional(),
  brand: z.string().trim().max(80).nullable().optional(),
  description: z.string().trim().max(600).nullable().optional(),
  descriptionTa: z.string().trim().max(600).nullable().optional(),
  categoryId: z.string().uuid().nullable().optional(),
  unit: catalogUnitSchema.optional(),
  packSize: z.string().trim().max(40).nullable().optional(),
  mrp: money.nullable().optional(),
  shopPrice: money.optional(),
  sellingPrice: money.optional(),
});
export type OwnProductPatchInput = z.infer<typeof ownProductPatchSchema>;

export const importRowDecisionSchema = z.object({
  action: z.enum(["confirm", "new", "reject"]),
  masterProductId: z.string().uuid().optional(),
});

/** A delivery rule: the default for a vertical (no pincode) or one pincode's own. */
export const deliveryRuleSchema = z.object({
  verticalType: verticalSchema,
  pincode: z.string().regex(/^\d{6}$/, "6-digit pincode").nullable().optional(),
  minOrder: z.number().min(0).max(100_000),
  fee: z.number().min(0).max(10_000),
  freeAbove: z.number().positive().max(100_000).nullable().optional(),
  isActive: z.boolean().optional(),
});
export type DeliveryRuleInput = z.infer<typeof deliveryRuleSchema>;
export const deliveryFirstFreeSchema = z.object({ verticalType: verticalSchema, on: z.boolean() });
/** Quick delivery for one category: on or off, its extra charge, and how soon it is promised. */
export const quickDeliverySchema = z.object({
  verticalType: verticalSchema,
  enabled: z.boolean(),
  fee: z.number().min(0).max(1_000),
  minutes: z.number().int().min(10).max(180),
});
export type QuickDeliveryInput = z.infer<typeof quickDeliverySchema>;
/** How many grocery orders of one shop and slot a rider carries in one trip. */
export const riderBatchSchema = z.object({ max: z.number().int().min(1).max(30), /** Left out by older admin builds: grocery. */ vertical: z.enum(["meat", "grocery"]).optional() });
export const deliveryTestSchema = z.object({
  verticalType: verticalSchema,
  pincode: z.string().regex(/^\d{6}$/, "6-digit pincode").nullable().optional(),
  amount: z.number().min(0).max(1_000_000),
  firstOrder: z.boolean().optional(),
});
export type DeliveryTestInput = z.infer<typeof deliveryTestSchema>;
/** App charge rule: the default for a vertical, or one shop's own (mode null = use the default). */
const appChargeRuleFields = {
  mode: z.enum(["none", "percent", "flat"]),
  value: z.number().min(0).max(10_000),
};
const percentMax = (d: { mode: string | null; value?: number | null }) => d.mode !== "percent" || (d.value ?? 0) <= 100;
export const appChargeDefaultSchema = z
  .object({ verticalType: verticalSchema, ...appChargeRuleFields })
  .refine(percentMax, { message: "A percentage can't be more than 100", path: ["value"] });
export type AppChargeDefaultInput = z.infer<typeof appChargeDefaultSchema>;
export const appChargeShopSchema = z
  .object({ mode: appChargeRuleFields.mode.nullable(), value: appChargeRuleFields.value.nullable().optional() })
  .refine(percentMax, { message: "A percentage can't be more than 100", path: ["value"] });
export type AppChargeShopInput = z.infer<typeof appChargeShopSchema>;
export const verticalToggleSchema = z.object({ isActive: z.boolean() });
export const adminStoreTypeSchema = z.object({ storeType: verticalSchema });
