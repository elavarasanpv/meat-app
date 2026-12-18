import { z } from "zod";
import { productSizeSchema } from "./sizes";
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
  storeType: z.enum(["meat", "grocery", "bakery"]).optional(),
});
export type AdminShopInput = z.infer<typeof adminShopSchema>;

export const adminRiderSchema = z.object({
  phone: indianMobileSchema,
  name: z.string().trim().min(2).max(80),
  vehicle: z.string().trim().max(20).optional().nullable(),
  isActive: z.boolean().optional(),
  /** The rider's usual delivery pincodes: used only when the phone gives no location. */
  pincodes: z.array(z.string().regex(/^\d{6}$/, "A pincode has 6 digits")).max(50).optional(),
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
  /** Bakery: stars for the shop the order came from. */
  shop: z.object({ stars }).optional().nullable(),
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
export const VERTICALS = ["meat", "grocery", "bakery"] as const;
export type Vertical = (typeof VERTICALS)[number];
export const verticalSchema = z.enum(VERTICALS);
export const catalogUnitSchema = z.enum(["piece", "pack", "kg"]);
const money = z.number().positive().max(100_000);
const barcode = z.string().trim().regex(/^\d{8,14}$/, "Barcode is 8–14 digits");

/** Veg (only veg items) or non-veg (egg, chicken and so on). */
export const FOOD_TYPES = ["veg", "nonveg"] as const;
export const foodTypeSchema = z.enum(FOOD_TYPES);
const sameName = (a: string) => a.trim().toLowerCase();
const noRepeats = (list: { name: string }[]) => new Set(list.map((x) => sameName(x.name))).size === list.length;
/**
 * A choice the customer makes on a product: "Flavour" with Vanilla, Chocolate;
 * "Bread" with White, Brown. One choice is picked in every group. A choice
 * can add time to make (extraMinutes, on top of the product's preparation
 * time) and money per unit (extraPrice, to the shop in full): a heart shape
 * takes an hour more and costs ₹50 more. The first choice of a group is the
 * standard one: what a ready piece on the shop's shelf is.
 */
export const choiceSchema = z.object({
  name: z.string().trim().min(1).max(60),
  nameTa: z.string().trim().max(60).nullable().optional(),
  extraMinutes: z.number().int().min(0).max(20_160).nullable().optional(),
  extraPrice: z.number().min(0).max(10_000).nullable().optional(),
});
export const choiceGroupSchema = z.object({
  name: z.string().trim().min(1).max(40),
  nameTa: z.string().trim().max(40).nullable().optional(),
  choices: z
    .array(choiceSchema)
    .min(1, "Add at least one choice")
    .max(20)
    .refine(noRepeats, "The same choice is listed twice"),
});
export type ChoiceGroupInput = z.infer<typeof choiceGroupSchema>;
export const choiceGroupsSchema = z.array(choiceGroupSchema).max(6).refine(noRepeats, "Two groups have the same name");

/** What a category offers its products in the admin form: the sizes to tick and the choice groups to use. */
export const categoryPresetsSchema = z.object({
  sizes: z.array(productSizeSchema).max(20).optional(),
  groups: choiceGroupsSchema.optional(),
});
export type CategoryPresetsInput = z.infer<typeof categoryPresetsSchema>;

/** What the customer chooses on a product. groups: one pick in each (flavour, bread ...); egg: made with egg, eggless, or the customer picks; messageMax: letters allowed on the cake (0 or empty = no message). */
export const productOptionsSchema = z.object({
  groups: choiceGroupsSchema.optional(),
  egg: z.enum(["egg", "eggless", "both"]).nullable().optional(),
  messageMax: z.number().int().min(0).max(30).nullable().optional(),
});
export type ProductOptionsInput = z.infer<typeof productOptionsSchema>;

export const catalogCategorySchema = z.object({
  verticalType: verticalSchema,
  parentId: z.string().uuid().nullable().optional(),
  name: z.string().trim().min(1).max(80),
  nameTa: z.string().trim().max(80).nullable().optional(),
  imagePath: z.string().max(500).nullable().optional(),
  sort: z.number().int().min(0).max(9999).optional(),
  isActive: z.boolean().optional(),
  /** Sizes and choice groups offered to this category's products. null = none of its own (a sub-category then uses its parent's). */
  presets: categoryPresetsSchema.nullable().optional(),
  /** Offer this category's items under "You might also need" (party caps, candles). */
  suggestAddons: z.boolean().optional(),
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
  // ── bakery ──
  /** Veg or non-veg mark (egg counts as non-veg). null = no mark. */
  foodType: foodTypeSchema.nullable().optional(),
  /** What the customer chooses: one pick in each group (flavour ...), egg or eggless, a message. */
  options: productOptionsSchema.nullable().optional(),
  /** The sizes this product is sold in (500 g, 1 kg, 250 ml, 6 pcs). Each size is its own product row, grouped on one product page. Empty = sold by the piece, one size. */
  sizes: z.array(productSizeSchema).max(12).optional(),
  /** Occasions this product shows under. */
  tagIds: z.array(z.string().uuid()).max(20).optional(),
  /** The shop whose own item this is; null or left out = any shop of the section may sell it. */
  ownerDealerId: z.string().uuid().nullable().optional(),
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

/** Pieces of a size on the shop's shelf: an order for the standard piece needs no time to make while some are left. Kept from day to day; with "limited per day" on it is all that can be ordered for today. null or 0 = none. */
export const readyQtySchema = z.number().int().min(0).max(999).nullable();
/** A time of day, "07:00" (Indian time). */
const hhmmSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Give the time as HH:MM");
/**
 * A size sold in a limited number per day (0078). mode: "manual" = the shop
 * enters the count, "daily" = it is set to the usual number (limitDaily) each
 * day at `time`. next: sold out, "tomorrow" = it can be ordered from the next
 * batch, "stop" = not until the count is set again.
 */
export const stockLimitFields = {
  limitOn: z.boolean().optional(),
  limitMode: z.enum(["manual", "daily"]).optional(),
  limitDaily: z.number().int().min(1).max(9999).nullable().optional(),
  limitTime: hhmmSchema.optional(),
  limitNext: z.enum(["tomorrow", "stop"]).optional(),
};
/** The same switch for a whole product in the shop app's form: it applies to every size; each size carries its own usual number. */
export const stockLimitSchema = z.object({
  on: z.boolean(),
  mode: z.enum(["manual", "daily"]).optional(),
  time: hhmmSchema.optional(),
  next: z.enum(["tomorrow", "stop"]).optional(),
});
export type StockLimitInput = z.infer<typeof stockLimitSchema>;
/** Bakery: the extra for eggless, and the price per piece from the bulk quantity up (customer price defaults to the shop's). null clears. */
const bakeryListingFields = {
  egglessExtra: z.number().min(0).max(10_000).nullable().optional(),
  readyQty: readyQtySchema.optional(),
  /** Change the count by this much (−1 sold at the shop, +1 added), on what it is at that moment: quick taps all count. */
  readyStep: z.number().int().min(-999).max(999).optional(),
  bulkShopPrice: money.nullable().optional(),
  bulkSellingPrice: money.nullable().optional(),
  ...stockLimitFields,
};
/** A shop listing a master product. selling defaults to shop (mode 'same'). */
export const storeListingSchema = z.object({
  masterProductId: z.string().uuid(),
  shopPrice: money,
  sellingPrice: money.optional(),
  priceMode: z.enum(["same", "custom"]).optional(),
  ...bakeryListingFields,
});
export const storeListingPatchSchema = z.object({
  shopPrice: money.optional(),
  sellingPrice: money.optional(),
  priceMode: z.enum(["same", "custom"]).optional(),
  ...bakeryListingFields,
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
export const riderBatchSchema = z.object({ max: z.number().int().min(1).max(30), /** Left out by older admin builds: grocery. */ vertical: verticalSchema.optional() });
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

/**
 * A bakery adding or changing a product of its own from the shop app: the
 * details, what the customer chooses (and what a choice adds in time and
 * money), the making time, and every size with its price. The price is what
 * the customer pays for one; the shop gets the same unless a lower shop price
 * was agreed with Thanjoz Mart, which is kept.
 */
/** Loose by weight: the least a customer can order and the step it goes up in, both in grams (200 and 50: 200 g, 250 g, 300 g ...). */
export const byWeightSchema = z
  .object({ minG: z.number().int().min(10).max(50_000), stepG: z.number().int().min(10).max(5_000) })
  .refine((w) => w.minG % w.stepG === 0, { path: ["minG"], message: "The smallest order must be a multiple of the step" });
export type ByWeight = z.infer<typeof byWeightSchema>;
/** The steps a shop picks from, in grams. */
export const WEIGHT_STEPS_G = [50, 100, 250, 500] as const;

export const shopBakerySizeSchema = z.object({
  /** null = sold by the piece, no size. */
  size: productSizeSchema.nullable(),
  price: money,
  /** Added for an eggless one, where the customer picks egg or eggless. */
  egglessExtra: z.number().min(0).max(10_000).nullable().optional(),
  /** How many are on the shelf now. */
  readyQty: readyQtySchema.optional(),
  /** With "limited per day" on and "same every day": the usual number of this size. */
  limitDaily: z.number().int().min(1).max(9999).nullable().optional(),
});
export const shopBakeryProductSchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    nameTa: z.string().trim().max(120).nullable().optional(),
    description: z.string().trim().max(600).nullable().optional(),
    descriptionTa: z.string().trim().max(600).nullable().optional(),
    categoryId: z.string().uuid(),
    foodType: foodTypeSchema.nullable().optional(),
    options: productOptionsSchema.nullable().optional(),
    /** Flavour and occasions. */
    tagIds: z.array(z.string().uuid()).max(20).optional(),
    /** Minutes to make this product; null = as its category says. */
    prepMinutes: z.number().int().min(0).max(20_160).nullable().optional(),
    sizes: z.array(shopBakerySizeSchema).min(1, "Add a price").max(12),
    /** Shown to customers or hidden. */
    isActive: z.boolean().optional(),
    /** Hiding it while orders wait for the shop's answer: yes, take it off those orders and tell the customers. */
    confirmOrders: z.boolean().optional(),
    /** Sold in a limited number per day (left out = as it is). */
    limit: stockLimitSchema.optional(),
    /**
     * Sold loose by weight: the one price is for 1 kg and the customer picks how much, from `minG` grams
     * up in steps of `stepG`. null = by the piece or in its sizes. Left out (an older shop app) = as it is.
     */
    byWeight: byWeightSchema.nullable().optional(),
    /** Sold by the packet, where the shop did not say what a packet holds (with a size, the size says it). Left out = as it is. */
    packet: z.boolean().optional(),
  })
  .refine((p) => p.sizes.length === 1 || p.sizes.every((s) => s.size), { path: ["sizes"], message: "Give every size its weight or count" })
  .refine((p) => !p.byWeight || (p.sizes.length === 1 && !p.sizes[0].size), { path: ["sizes"], message: "A product sold by weight has one price, for 1 kg" });
export type ShopBakeryProductInput = z.infer<typeof shopBakeryProductSchema>;

/** A bakery adding a flavour to a category that is browsed by flavour (Cakes: Chocolate, Red Velvet ...). */
export const shopFlavourSchema = z.object({
  categoryId: z.string().uuid(),
  name: z.string().trim().min(2).max(40),
  nameTa: z.string().trim().max(40).nullable().optional(),
});
export type ShopFlavourInput = z.infer<typeof shopFlavourSchema>;

/** A bakery changing what it may on a product that is not its own (or a combo): its prices, the eggless extra, the ready count, shown or hidden. */
export const shopBakeryPricesSchema = z.object({
  sizes: z
    .array(z.object({ id: z.string().uuid(), price: money.optional(), egglessExtra: z.number().min(0).max(10_000).nullable().optional(), readyQty: readyQtySchema.optional(), limitDaily: z.number().int().min(1).max(9999).nullable().optional() }))
    .max(12),
  isActive: z.boolean().optional(),
  /** Hiding it while orders wait for the shop's answer: yes, take it off those orders and tell the customers. */
  confirmOrders: z.boolean().optional(),
  /** Sold in a limited number per day (left out = as it is). */
  limit: stockLimitSchema.optional(),
});
export type ShopBakeryPricesInput = z.infer<typeof shopBakeryPricesSchema>;

/** The admin turning down photos a shop added to a Thanjozmart product. */
export const shopPhotosRejectSchema = z.object({ reason: z.string().trim().min(2).max(200) });
export type ShopPhotosRejectInput = z.infer<typeof shopPhotosRejectSchema>;

// ───────────────────────── bakery (phase 1) ─────────────────────────
// Timing rules live on a category, with an optional row on one product that
// overrides it value by value (null / left out = same as the category).
const days = z.number().int().min(1).max(30);
export const catalogTimingSchema = z
  .object({
    /** Made to order: minutes needed before delivery (cakes: 180). */
    prepMinutes: z.number().int().min(0).max(20160).nullable().optional(),
    /** Orders after this time of day are delivered from tomorrow. */
    sameDayUntil: hhmm.nullable().optional(),
    /** No delivery before this time of day. */
    firstDelivery: hhmm.nullable().optional(),
    /** Notice by cake weight: above 2 kg one day, above 5 kg two days. */
    weightNotice: z.array(z.object({ aboveKg: z.number().min(0).max(100), days })).max(6).nullable().optional(),
    /** Notice by quantity: from 25 pieces one day. */
    qtyNotice: z.array(z.object({ fromQty: z.number().int().min(2).max(10_000), days })).max(6).nullable().optional(),
    /** How many days ahead it can be ordered; and the same for large and bulk orders. */
    advanceDays: z.number().int().min(0).max(90).nullable().optional(),
    bulkAdvanceDays: z.number().int().min(0).max(90).nullable().optional(),
    /** Selling hours (hot snacks: 16:00 to 20:00). */
    sellFrom: hhmm.nullable().optional(),
    sellUntil: hhmm.nullable().optional(),
    /** Above this weight a cake is a large order; above maxKg it is a party order, not sold in the app. */
    largeAboveKg: z.number().positive().max(100).nullable().optional(),
    maxKg: z.number().positive().max(100).nullable().optional(),
    /** From this many pieces it is a bulk order; maxQty is the most in one order. */
    bulkFromQty: z.number().int().min(2).max(10_000).nullable().optional(),
    maxQty: z.number().int().min(1).max(10_000).nullable().optional(),
  })
  .refine((t) => !t.sellFrom || !t.sellUntil || t.sellUntil > t.sellFrom, { path: ["sellUntil"], message: "Selling must end after it starts" })
  .refine((t) => t.largeAboveKg == null || t.maxKg == null || t.maxKg >= t.largeAboveKg, { path: ["maxKg"], message: "The most sold in the app can't be below the large-order weight" })
  .refine((t) => t.bulkFromQty == null || t.maxQty == null || t.maxQty >= t.bulkFromQty, { path: ["maxQty"], message: "The most in one order can't be below the bulk quantity" });
export type CatalogTimingInput = z.infer<typeof catalogTimingSchema>;

/** The picture tiles a product can be ticked into: an occasion (Birthday), a flavour of its category (kind "taste": Red Velvet), a shelf on the section's home (Hot this season), or a festival card shown on the home while its day is near (Christmas). */
export const TAG_KINDS = ["occasion", "taste", "shelf", "festival"] as const;
/** The colours a festival card can wear. */
export const FESTIVAL_THEMES = ["green", "blue", "orange", "pink", "gold", "brown"] as const;
/**
 * The festivals that have a drawing of their own (0085): the card of one wears its picture
 * (Christmas trees and lights, the new year in big figures, the Pongal pot and kolam) besides its colour.
 */
export const FESTIVAL_DESIGNS = ["christmas", "newyear", "pongal", "diwali", "valentine", "ramzan"] as const;
export type FestivalDesign = (typeof FESTIVAL_DESIGNS)[number];
/** What picking a festival fills in on a new card: its names, colour, the words customers type, and its day when it is the same every year. */
export const FESTIVAL_LOOKUP: Record<FestivalDesign, { name: string; nameTa: string; theme: (typeof FESTIVAL_THEMES)[number]; searchWords: string; /** Month (1–12) and day, for a festival on the same date each year. */ fixed?: [number, number]; /** Words that name it, lower case. */ words: string[] }> = {
  christmas: { name: "Christmas", nameTa: "கிறிஸ்துமஸ்", theme: "green", searchWords: "xmas, x-mas, plum cake, கிறிஸ்மஸ்", fixed: [12, 25], words: ["christmas", "xmas", "x-mas", "கிறிஸ்துமஸ்", "கிறிஸ்மஸ்"] },
  newyear: { name: "New Year", nameTa: "புத்தாண்டு", theme: "blue", searchWords: "new year, newyear, happy new year", fixed: [1, 1], words: ["new year", "newyear", "புத்தாண்டு"] },
  pongal: { name: "Pongal", nameTa: "பொங்கல்", theme: "orange", searchWords: "thai pongal, sankranti, sweet pongal, தைப்பொங்கல்", words: ["pongal", "sankranti", "பொங்கல்"] },
  diwali: { name: "Diwali", nameTa: "தீபாவளி", theme: "pink", searchWords: "deepavali, diwali sweets, தீபாவளி", words: ["diwali", "deepavali", "dipavali", "தீபாவளி"] },
  valentine: { name: "Valentine's Day", nameTa: "காதலர் தினம்", theme: "pink", searchWords: "valentine, valentines, love, heart cake", fixed: [2, 14], words: ["valentine", "காதலர்"] },
  ramzan: { name: "Ramzan", nameTa: "ரம்ஜான்", theme: "green", searchWords: "ramadan, eid, ramzan, ரமலான்", words: ["ramzan", "ramadan", "ramalan", "eid", "ரம்ஜான்", "ரமலான்"] },
};
/** The festival a card's own words name, for a card made before festivals were picked from the list. */
export function guessFestivalDesign(...texts: (string | null | undefined)[]): FestivalDesign | null {
  const text = texts.filter(Boolean).join(" ").toLowerCase();
  // "Tamil New Year" is another day than 1 January.
  const tamil = text.includes("tamil") || text.includes("தமிழ்");
  return FESTIVAL_DESIGNS.find((d) => !(d === "newyear" && tamil) && FESTIVAL_LOOKUP[d].words.some((w) => text.includes(w))) ?? null;
}
const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date");
export type TagKind = (typeof TAG_KINDS)[number];
/** A tile (Birthday, Red Velvet, Hot this season): a tag on products, switched on and off by the admin. */
export const catalogTagSchema = z.object({
  verticalType: verticalSchema,
  /** Left out = occasion. Fixed once the tile is made. */
  kind: z.enum(TAG_KINDS).optional(),
  /** A flavour (kind "taste") belongs to one category; every product of that category must then be given a flavour. */
  categoryId: z.string().uuid().nullable().optional(),
  /** Other words customers type for it, separated by commas: "bday, b'day". Search matches them like the name. */
  searchWords: z.string().trim().max(300).nullable().optional(),
  name: z.string().trim().min(1).max(60),
  nameTa: z.string().trim().max(60).nullable().optional(),
  sort: z.number().int().min(0).max(9999).optional(),
  isActive: z.boolean().optional(),
  /** A festival card: the festival's day, the first day it shows (left out = 10 days before), and its colour. */
  festivalDay: isoDay.nullable().optional(),
  showFrom: isoDay.nullable().optional(),
  theme: z.enum(FESTIVAL_THEMES).nullable().optional(),
  /** A festival card: which festival's drawing it wears; null = none, only its colour. */
  design: z.enum(FESTIVAL_DESIGNS).nullable().optional(),
});
export type CatalogTagInput = z.infer<typeof catalogTagSchema>;

/** A shop puts one of its products on a festival card (on) or takes it off. */
export const shopFestivalPickSchema = z.object({ on: z.boolean() });
export type ShopFestivalPickInput = z.infer<typeof shopFestivalPickSchema>;

/** A combo: products of one shop sold together at one price. Sold only once the admin approves it. */
const comboParts = z
  .array(z.object({ masterProductId: z.string().uuid(), qty: z.number().int().min(1).max(100) }))
  .min(1)
  .max(12)
  .refine((p) => p.reduce((n, x) => n + x.qty, 0) >= 2, { message: "A combo holds two items or more" });
export const comboSchema = z.object({
  name: z.string().trim().min(2).max(120),
  nameTa: z.string().trim().max(120).nullable().optional(),
  description: z.string().trim().max(600).nullable().optional(),
  descriptionTa: z.string().trim().max(600).nullable().optional(),
  categoryId: z.string().uuid().nullable().optional(),
  foodType: foodTypeSchema.nullable().optional(),
  tagIds: z.array(z.string().uuid()).max(20).optional(),
  parts: comboParts,
  shopPrice: money,
  sellingPrice: money.optional(),
  egglessExtra: z.number().min(0).max(10_000).nullable().optional(),
});
export type ComboInput = z.infer<typeof comboSchema>;
export const comboPartsSchema = z.object({ parts: comboParts });
/** The admin changing a combo: its name, what it holds and its price. */
export const comboUpdateSchema = z.object({
  name: z.string().trim().min(2).max(120),
  nameTa: z.string().trim().max(120).nullable().optional(),
  categoryId: z.string().uuid().nullable().optional(),
  parts: comboParts,
  shopPrice: money,
  sellingPrice: money.optional(),
  egglessExtra: z.number().min(0).max(10_000).nullable().optional(),
});
export type ComboUpdateInput = z.infer<typeof comboUpdateSchema>;
/** A bakery building or changing a combo in the shop app: it types the price the customer pays. */
export const shopComboSchema = z.object({
  name: z.string().trim().min(2).max(120),
  nameTa: z.string().trim().max(120).nullable().optional(),
  parts: comboParts,
  price: money,
  egglessExtra: z.number().min(0).max(10_000).nullable().optional(),
  isActive: z.boolean().optional(),
});
export type ShopComboInput = z.infer<typeof shopComboSchema>;

/** Bakery line: a product (one weight of a cake, a piece item or a combo) with the customer's choices. */
export const bakeryOrderItemSchema = z.object({
  masterProductId: z.string().uuid(),
  qty: z.number().int().positive().max(10_000),
  notes: z.string().max(300).optional(),
  /** The pick in each choice group of the product: { "Flavour": "Chocolate", "Bread": "Brown" }. */
  choices: z.record(z.string().max(40), z.string().trim().max(60)).optional(),
  eggChoice: z.enum(["egg", "eggless"]).optional(),
  /** Written on the cake: up to 30 letters, Tamil or English. */
  cakeMessage: z.string().trim().max(30).optional(),
  /** The shop the customer buys this from. Left out (older apps): the server picks the shop. */
  dealerId: z.string().uuid().optional(),
});
const bakeryItems = z.array(bakeryOrderItemSchema).min(1).max(40);
/** POST /orders/bakery. No quick delivery: every bakery order is for a delivery time. */
export const placeBakeryOrderSchema = z.object({
  addressId: z.string().uuid(),
  slot: deliverySlotSchema,
  paymentMode: z.enum(["cod", "upi_on_delivery"]),
  items: bakeryItems,
  /** Ticked at checkout for a large or bulk order: it cannot be cancelled once the shop starts preparing it. */
  agreeNoCancel: z.boolean().optional(),
  requestId: z.string().uuid().optional(),
  /** Two shops in the basket: the shop whose part a coupon Thanjozmart pays for goes on. Left out: where it saves most. */
  appCouponDealerId: z.string().uuid().optional(),
});
export type PlaceBakeryOrderInput = z.infer<typeof placeBakeryOrderSchema>;
/** POST /orders/slots/basket: the delivery times this basket can pick. */
/** addressId: where it goes; with it, a line the shop has ready on its shelf is not made to wait. */
export const basketSlotsSchema = z.object({ vertical: verticalSchema, items: bakeryItems, addressId: z.string().uuid().optional() });

/** A delivery window in whole hours (Indian time). vertical left out = the windows meat and grocery share; "bakery" = bakery's own. */
export const adminSlotSchema = z.object({
  startHour: z.number().int().min(0).max(23),
  endHour: z.number().int().min(1).max(24),
  isActive: z.boolean(),
  meatLimit: z.number().int().min(0).max(500).nullable().optional(),
  groceryLimit: z.number().int().min(0).max(500).nullable().optional(),
  /** Minutes before the slot ends when the shop is reminded, and when the rider leaves. */
  remindMin: z.number().int().min(0).max(240).optional(),
  releaseMin: z.number().int().min(0).max(240).optional(),
  vertical: verticalSchema.nullable().optional(),
  /** Most orders in this window, for a section's own window. */
  orderLimit: z.number().int().min(0).max(500).nullable().optional(),
});
export type AdminSlotInput = z.infer<typeof adminSlotSchema>;

// ───────────────────────── custom cakes ─────────────────────────
/** The fixed row in master_products that every custom cake order line points to. Never listed for sale. */
export const CUSTOM_CAKE_PRODUCT_ID = "00000000-0000-4000-8000-0000000cace0";
/** The states of a custom cake request (see migration 0076). */
export const CAKE_REQUEST_STATES = ["sent", "quoted", "accepted", "paid", "confirmed", "declined", "cancelled", "expired"] as const;
export type CakeRequestState = (typeof CAKE_REQUEST_STATES)[number];
/** Still being worked on: neither an order yet nor closed. */
export const CAKE_REQUEST_OPEN: CakeRequestState[] = ["sent", "quoted", "accepted", "paid"];
/** The weights a customer can ask for, in kg. */
export const CAKE_WEIGHTS = [0.5, 1, 1.5, 2, 2.5, 3, 4, 5] as const;
/** The advance the bakery is offered when it writes its price: half, to the next ten rupees. */
export function defaultCakeAdvance(price: number): number {
  return Math.min(price, Math.ceil(price / 2 / 10) * 10);
}
/** How many times a customer can ask for a change before starting again. */
export const CAKE_MAX_ROUNDS = 5;

const photoBase64 = z.string().min(100).max(1_300_000); // a shrunk JPEG, under 1 MB
const cakeWish = {
  flavour: z.string().trim().min(2, "Say the flavour").max(60),
  weightKg: z.number().min(0.5).max(50),
  shape: z.string().trim().max(40).optional().nullable(),
  eggChoice: z.enum(["egg", "eggless"]),
  cakeMessage: z.string().trim().max(30).optional().nullable(),
  note: z.string().trim().max(500).optional().nullable(),
};
/** POST /cake/requests: the customer asks a bakery for a custom cake. */
export const cakeRequestSchema = z.object({
  addressId: z.string().uuid(),
  /** The bakery the customer picked. Left out: the request goes to the bakeries one at a time, in the admin's order. */
  dealerId: z.string().uuid().optional(),
  ...cakeWish,
  /** One or two pictures of the design. */
  photos: z.array(photoBase64).min(1, "Add a picture of the cake you want").max(2),
  /** When it is needed: one of the bakery's delivery windows. */
  slot: deliverySlotSchema,
});
export type CakeRequestInput = z.infer<typeof cakeRequestSchema>;
/** POST /cake/requests/:id/change: after the bakery's reply, the customer asks for something different. */
export const cakeChangeSchema = z.object({
  note: z.string().trim().min(3, "Say what should change").max(500),
  weightKg: z.number().min(0.5).max(50).optional(),
  slot: deliverySlotSchema.optional(),
});
export type CakeChangeInput = z.infer<typeof cakeChangeSchema>;
/** POST /cake/requests/:id/advance: the screenshot of the UPI payment. */
export const cakeAdvanceSchema = z.object({ photo: photoBase64 });
/** POST /dealer/cake/requests/:id/quote: the bakery's reply. */
export const cakeQuoteSchema = z
  .object({
    price: z.number().int().min(50).max(200000),
    /** To be paid now, to the bakery's UPI. 0 = no advance (the order is placed when the customer agrees). */
    advance: z.number().int().min(0).max(200000),
    /** Left out: at the time the customer asked for. */
    slot: deliverySlotSchema.optional().nullable(),
    note: z.string().trim().max(500).optional().nullable(),
  })
  .refine((v) => v.advance <= v.price, { message: "The advance cannot be more than the price", path: ["advance"] });
export type CakeQuoteInput = z.infer<typeof cakeQuoteSchema>;
export const cakeDeclineSchema = z.object({ note: z.string().trim().max(300).optional().nullable() });
/** POST /dealer/cake/requests/:id/advance: has the money arrived in the bakery's UPI? */
export const cakeAdvanceCheckSchema = z.object({ received: z.boolean(), note: z.string().trim().max(300).optional().nullable() });
/** The bakery's custom cake settings (shop app and admin). */
export const cakeSettingsSchema = z.object({
  customCakes: z.boolean(),
  upiId: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9._-]{2,}@[A-Za-z0-9.-]{2,}$/, "That does not look like a UPI ID (for example name@okaxis)")
    .optional()
    .nullable(),
  upiName: z.string().trim().max(60).optional().nullable(),
  noticeHours: z.number().int().min(2).max(240).optional(),
  replyHours: z.number().int().min(1).max(168).optional(),
});
export type CakeSettingsInput = z.infer<typeof cakeSettingsSchema>;
