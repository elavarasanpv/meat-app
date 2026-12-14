import type { BakeryCategory, BakeryProduct, BakeryTag } from "@/hooks/useBakery";
import { tokens, type SearchTarget } from "@/lib/search";

type Named = { name: string; name_ta?: string | null };
const wordsOf = (row: Named) => [...tokens(row.name), ...tokens(row.name_ta ?? "")];

/**
 * What a bakery search looks through, built once per catalogue. A product is
 * found by its own name (English or Tamil), by its category ("cake"), by the
 * choices it offers, and by every tile it is ticked into: its flavour, its
 * occasions and its Home shelves, each with the extra search words the admin
 * gave that tile. So "birthday cake" finds the cakes ticked for Birthday, and
 * "bday" does too once the admin adds it to that tile's words.
 */
export function bakeryTargets(products: BakeryProduct[], cats: BakeryCategory[], tags: BakeryTag[]): SearchTarget<BakeryProduct>[] {
  const catWords = new Map(cats.map((x) => [x.id, wordsOf(x)]));
  const tagWords = new Map(tags.map((x) => [x.id, [...wordsOf(x), ...tokens(x.search_words ?? "")]]));
  return products.map((p) => {
    const map = new Map<string, number>();
    const add = (w: string, weight: number) => map.set(w, Math.max(map.get(w) ?? 0, weight));
    for (const s of p.sizes) {
      for (const w of wordsOf(s)) add(w, 1);
      for (const id of s.tag_ids ?? []) for (const w of tagWords.get(id) ?? []) add(w, 0.95);
      for (const g of s.options?.groups ?? []) for (const ch of g.choices) for (const w of wordsOf(ch)) add(w, 0.8);
    }
    for (const w of (p.lead.category_id && catWords.get(p.lead.category_id)) || []) add(w, 0.9);
    return { product: p, words: [...map].map(([w, weight]) => ({ w, weight })) };
  });
}
