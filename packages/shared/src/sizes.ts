import { z } from "zod";

/**
 * The sizes a product is sold in: 500 g, 1 kg, 250 ml, 1 L, 6 pcs.
 *
 * Each size of a product is its own product row (so each has its own price at
 * the shop). The size is kept as its label in `pack_size` ("500 g"); these
 * helpers turn a number and a unit into that label and back, so the admin
 * form, the API and the apps all write and read it the same way.
 */
export const SIZE_UNITS = ["g", "kg", "ml", "L", "pcs"] as const;
export type SizeUnit = (typeof SIZE_UNITS)[number];

export const productSizeSchema = z.object({
  qty: z.number().positive().max(100_000),
  unit: z.enum(SIZE_UNITS),
});
export type ProductSize = z.infer<typeof productSizeSchema>;

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/** 1000 g → 1 kg, 0.5 kg → 500 g, 1500 ml → 1.5 L, 0.25 L → 250 ml. Pieces stay as they are. */
export function normaliseSize(s: ProductSize): ProductSize {
  const qty = round3(s.qty);
  if (s.unit === "g" && qty >= 1000) return { qty: round3(qty / 1000), unit: "kg" };
  if (s.unit === "kg" && qty < 1) return { qty: round3(qty * 1000), unit: "g" };
  if (s.unit === "ml" && qty >= 1000) return { qty: round3(qty / 1000), unit: "L" };
  if (s.unit === "L" && qty < 1) return { qty: round3(qty * 1000), unit: "ml" };
  return { qty, unit: s.unit };
}

/** "500 g", "1 kg", "1.5 kg", "250 ml", "1 L", "6 pcs": what is saved as the pack size and shown everywhere. */
export function sizeLabel(s: ProductSize): string {
  const n = normaliseSize(s);
  return `${n.qty} ${n.unit}`;
}

/** The weight in kg when the size is a weight (g or kg); null for ml, L and pieces. */
export function sizeKg(s: ProductSize): number | null {
  if (s.unit === "kg") return round3(s.qty);
  if (s.unit === "g") return round3(s.qty / 1000);
  return null;
}

/** A number to sort sizes by: weights first (lightest first), then volumes, then pieces. */
export function sizeOrder(s: ProductSize): number {
  if (s.unit === "g") return s.qty;
  if (s.unit === "kg") return s.qty * 1000;
  if (s.unit === "ml") return 1e9 + s.qty;
  if (s.unit === "L") return 1e9 + s.qty * 1000;
  return 2e9 + s.qty;
}

/** Reads a pack size label back: "500 g", "1.5kg", "250 ML", "6 pcs" → { qty, unit }. Anything else → null. */
export function parseSize(label: string | null | undefined): ProductSize | null {
  const m = /^\s*(\d+(?:\.\d+)?)\s*(g|gm|gms|kg|kgs|ml|l|ltr|litre|pcs|pc|piece|pieces)\s*$/i.exec(label ?? "");
  if (!m) return null;
  const qty = Number(m[1]);
  if (!(qty > 0)) return null;
  const u = m[2].toLowerCase();
  const unit: SizeUnit = u.startsWith("g") ? "g" : u.startsWith("k") ? "kg" : u === "ml" ? "ml" : u.startsWith("l") ? "L" : "pcs";
  return normaliseSize({ qty, unit });
}

/** A weight in kg as people say it: 0.2 → "200 g", 1 → "1 kg", 1.25 → "1.25 kg". */
export function weightLabel(kg: number): string {
  const g = Math.round(kg * 1000);
  return g < 1000 ? `${g} g` : `${round3(g / 1000)} kg`;
}

/** Sorts sizes and drops repeats (500 g and 0.5 kg are the same size). */
export function tidySizes(sizes: ProductSize[]): ProductSize[] {
  const seen = new Map<string, ProductSize>();
  for (const s of sizes) seen.set(sizeLabel(s), normaliseSize(s));
  return [...seen.values()].sort((a, b) => sizeOrder(a) - sizeOrder(b));
}
