import { editDistance, tokens } from "./search";

/**
 * Grocery search. A product is a result only when every typed word is in its own
 * name or brand ("dal" finds Toor Dal, not the rice that shares its shelf). The shelf
 * (sub-category) is offered separately, spelling slips are corrected only when nothing
 * matches as typed, and the results come with their brands and common "toor dal"-style
 * phrases so the page can offer ways to narrow down.
 *
 * People also add words no pack carries ("cooking oil", "rice 1 kg", "bath soap"). When
 * the words together find nothing, the search runs again with only the words the packs
 * do carry, and the page says which words it used.
 */

/** Tamil-in-English and common spellings → the word on the pack. */
const SYNONYMS: Record<string, string[]> = {
  dal: ["dhal", "daal", "dhall", "paruppu", "parupu"],
  toor: ["tur", "thuvaram", "tuvaram", "thuvar", "arhar"],
  moong: ["mung", "pasi", "paasi"],
  urad: ["ulundu", "ulunthu", "uzhunthu"],
  chana: ["channa", "kadalai"],
  rice: ["arisi", "arishi"],
  oil: ["ennai", "yennai", "ennei"],
  sugar: ["sakkarai", "sarkarai", "seeni", "cheeni"],
  salt: ["uppu"],
  milk: ["paal", "pal"],
  flour: ["maavu", "mavu"],
  atta: ["godhumai", "gothumai", "wheat"],
  chilli: ["chili", "chilly", "milagai", "mirchi"],
  turmeric: ["manjal"],
  pepper: ["milagu"],
  mustard: ["kadugu"],
  tamarind: ["puli"],
  coconut: ["thengai", "thenga"],
  ghee: ["nei", "ney"],
  curd: ["thayir", "dahi"],
  biscuit: ["biscut", "biskut", "bikkat"],
  soap: ["sop"],
  tea: ["chai", "theyilai"],
  coffee: ["kaapi", "kapi", "cofee"],
  jaggery: ["vellam"],
  onion: ["vengayam"],
  garlic: ["poondu"],
  powder: ["podi", "thool"],
  shampoo: ["shampu", "sampu", "champu"],
};
const CANON = new Map<string, string[]>();
for (const [word, alts] of Object.entries(SYNONYMS)) for (const a of alts) CANON.set(a, [...(CANON.get(a) ?? []), word]);

/** Words that say nothing about what the product is; never offered as a phrase. */
const FILLER = new Set(["and", "&", "with", "of", "the", "for", "in", "pack", "packs", "packet", "packets", "kg", "kilo", "kilos", "g", "gm", "gms", "gram", "grams", "ml", "l", "ltr", "litre", "litres", "liter", "liters", "pcs", "pc", "piece", "pieces", "pouch", "bottle", "sachet", "jar", "tin", "refill", "loose", "new"]);

/** Rows in the list under the search bar while typing. */
const MAX_SUGGESTIONS = 6;

type Row = { name: string; name_ta: string | null; brand: string | null; category_id: string | null; in_stock: boolean };
type Cat = { id: string; parent_id: string | null; name: string; name_ta: string | null };

type Entry<T> = { item: T; raw: string[]; name: string[]; ta: string[]; brand: string[]; /** A plain name ("Sunflower Oil"), not a long pack title: its words can be trusted as a phrase. */ short: boolean };
export type GroceryIndex<T, C> = {
  entries: Entry<T>[];
  shelves: { cat: C; words: string[]; count: number }[];
  /** Words that name a kind of product: the shelf names ("soap", "biscuits") and the common words above. */
  kinds: string[];
};

/** The same word, give or take a plural ("biscuits" and "biscuit"). */
const same = (a: string, b: string) => a === b || (Math.min(a.length, b.length) >= 3 && Math.abs(a.length - b.length) <= 2 && (a.startsWith(b) || b.startsWith(a)));

/** A word that can carry a search by itself: not "kg", not a number, not a single letter. */
const telling = (q: string) => q.length >= 2 && !FILLER.has(q) && !/^\d/.test(q);

/** Split like `tokens`, but keep the capitals for showing ("Toor Dal"). */
const rawTokens = (s: string) => s.replace(/[()–—/.,-]+/g, " ").split(/\s+/).filter(Boolean);

export function buildGroceryIndex<T extends Row, C extends Cat>(items: T[], categories: C[] = []): GroceryIndex<T, C> {
  const count = new Map<string, number>();
  for (const r of items) if (r.category_id) count.set(r.category_id, (count.get(r.category_id) ?? 0) + 1);
  return {
    entries: items.map((item) => {
      const raw = rawTokens(item.name);
      const name = raw.map((w) => w.toLowerCase());
      const brand = item.brand ? tokens(item.brand) : [];
      // "Mr. Gold Groundnut Oil Pouch" is a plain name once the brand and the pouch are set aside.
      return { item, raw, name, ta: item.name_ta ? tokens(item.name_ta) : [], brand, short: name.filter((w) => telling(w) && !brand.includes(w)).length <= 2 };
    }),
    shelves: categories
      .filter((c) => !!c.parent_id && (count.get(c.id) ?? 0) > 0)
      .map((cat) => ({ cat, words: [...tokens(cat.name), ...(cat.name_ta ? tokens(cat.name_ta) : [])], count: count.get(cat.id) ?? 0 })),
    kinds: [...new Set([...Object.keys(SYNONYMS), ...categories.filter((c) => !!c.parent_id).flatMap((c) => tokens(c.name)).filter((w) => w.length >= 3 && telling(w))])],
  };
}

/** The typed word is this word: the same, its beginning, or its plural ("biscuits" → biscuit). */
function hit(q: string, w: string): number {
  if (q === w) return 1;
  if (w.startsWith(q)) return 0.93;
  if (q.length >= 4 && w.length >= 3 && q.startsWith(w) && q.length - w.length <= 2) return 0.9;
  return 0;
}

/** A spelling slip away ("coce" → coke). Short words are not guessed at. */
function near(q: string, w: string): number {
  if (q.length < 4 || w.length < 3) return 0;
  const max = q.length <= 5 ? 1 : 2;
  const d = editDistance(q, w, max);
  return d <= max ? 0.7 - 0.1 * d : 0;
}

export type Phrase<T> = { key: string; before?: string; word: string; after?: string; item: T; count: number };
export type BrandGroup<T> = { brand: string; count: number; item: T };
export type GroceryFound<T, C> = {
  /** Products that match what was typed, best first, in stock before out of stock. */
  results: T[];
  /** Set when nothing matched as typed and the results are for these words instead: a corrected spelling, or the typed words without the ones no pack carries. */
  corrected: string | null;
  /** True when the words name a brand ("tata"): the page groups by brand instead of filtering. */
  brandQuery: boolean;
  brands: BrandGroup<T>[];
  phrases: Phrase<T>[];
  /**
   * What the customer may be typing, for the list under the search bar: the words as
   * the packs spell them ("oi" → Oil), then the same with the word next to it
   * ("Sunflower Oil"), or the brands when a brand is being typed.
   */
  suggestions: Phrase<T>[];
  shelves: { cat: C; count: number }[];
};

export function searchGrocery<T extends Row, C extends Cat>(index: GroceryIndex<T, C>, query: string, retry = true): GroceryFound<T, C> {
  const qs = tokens(query).filter((q) => q !== "&");
  const none: GroceryFound<T, C> = { results: [], corrected: null, brandQuery: false, brands: [], phrases: [], suggestions: [], shelves: [] };
  if (qs.length === 0) return none;
  const alts = qs.map((q) => [q, ...(CANON.get(q) ?? [])]);
  const best = (list: string[], words: string[], fn: (q: string, w: string) => number) => {
    let score = 0;
    let at = -1;
    for (const q of list) words.forEach((w, i) => { const s = fn(q, w); if (s > score) { score = s; at = i; } });
    return { score, at };
  };

  const exact: { e: Entry<T>; score: number; viaBrand: boolean; at: number; lo: number; hi: number }[] = [];
  const slips = qs.map(() => new Map<string, number>());
  let anySlip = false;
  // Packs that carry only some of the words, grouped by which words those are.
  const partial = new Map<string, Part>();
  for (const e of index.entries) {
    let total = 0;
    let all = true;
    let viaBrand = true;
    let at = -1;
    // The stretch of the name the typed words cover: "sunflower o" covers "Sunflower Oil".
    let lo = Infinity;
    let hi = -1;
    const fix: (string | null)[] = [];
    for (const list of alts) {
      const n = best(list, e.name, hit);
      const ta = best(list, e.ta, hit);
      const b = best(list, e.brand, hit);
      const own = Math.max(n.score, ta.score);
      if (own > 0 || b.score > 0) {
        total += Math.max(own, b.score * 0.97);
        if (own > 0) viaBrand = false;
        if (n.score > 0) {
          at = n.at;
          lo = Math.min(lo, n.at);
          hi = Math.max(hi, n.at);
        }
        fix.push(null);
        continue;
      }
      all = false;
      const words = [...e.name, ...e.brand];
      const s = best(list, words, near);
      fix.push(s.score > 0 ? words[s.at] : "");
    }
    if (all) exact.push({ e, score: total / qs.length, viaBrand, at, lo, hi });
    else if (fix.every((f) => f !== "")) {
      anySlip = true;
      fix.forEach((f, i) => f && slips[i].set(f, (slips[i].get(f) ?? 0) + 1));
    }
    if (!all && retry && qs.length > 1) {
      // null = found as typed, a word = found under that spelling, "" = not on this pack
      const words = fix.map((f, i) => (f === null ? qs[i] : f));
      const key = words.join("|");
      const had = partial.get(key);
      if (had) had.count += 1;
      else {
        let weight = 0;
        let last = -1;
        fix.forEach((f, i) => {
          if (f === "" || !telling(qs[i])) return;
          weight += f === null ? 1 : 0.6;
          last = i;
        });
        if (weight > 0) partial.set(key, { words: words.filter(Boolean), weight, own: !viaBrand, last, count: 1 });
      }
    }
  }

  if (exact.length === 0) {
    // Nothing as typed: try once more with each slipped word replaced by the catalog word it is closest to.
    if (retry && anySlip) {
      const fixed = qs.map((q, i) => [...slips[i]].sort((a, b) => b[1] - a[1])[0]?.[0] ?? q).join(" ");
      if (fixed !== qs.join(" ")) {
        const again = searchGrocery(index, fixed, false);
        if (again.results.length > 0) return { ...again, corrected: fixed };
      }
    }
    // Still nothing: a typed word is on no pack ("cooking oil"). Keep the words that are.
    const kept = [...partial.values()].sort(byUse)[0];
    if (kept) {
      const again = searchGrocery(index, kept.words.join(" "), false);
      if (again.results.length > 0) return { ...again, corrected: kept.words.join(" ") };
    }
    return { ...none, shelves: shelvesFor(index, alts) };
  }

  exact.sort((a, b) => Number(b.e.item.in_stock) - Number(a.e.item.in_stock) || b.score - a.score);
  const brandQuery = exact.every((x) => x.viaBrand);

  const brandMap = new Map<string, BrandGroup<T>>();
  for (const { e } of exact) {
    const brand = e.item.brand?.trim();
    if (!brand) continue;
    const g = brandMap.get(brand.toLowerCase());
    if (g) g.count += 1;
    else brandMap.set(brand.toLowerCase(), { brand, count: 1, item: e.item });
  }

  // "Toor dal", "Rice flour": the word next to the typed one on the packs that matched.
  const phraseMap = new Map<string, Phrase<T>>();
  // The typed words as the packs spell them: "oi" → "Oil", "sunflower o" → "Sunflower Oil".
  const spanMap = new Map<string, Phrase<T>>();
  // How far a suggestion can be trusted: long pack titles put any word next to any other
  // ("Traditionally Made Soap"), so a word counts for more when it names a kind of product
  // or comes from a plain name.
  const trust = new Map<string, number>();
  const kind = (w: string | undefined) => !!w && index.kinds.some((k) => same(w.toLowerCase(), k));
  const count = (map: Map<string, Phrase<T>>, e: Entry<T>, p: Omit<Phrase<T>, "key" | "item" | "count">, known: boolean) => {
    const key = [p.before, p.word, p.after].filter(Boolean).join(" ").toLowerCase();
    trust.set(key, Math.max(trust.get(key) ?? 0, (known ? 2 : 0) + (e.short ? 1 : 0)));
    const had = map.get(key);
    if (had) had.count += 1;
    else map.set(key, { ...p, key, item: e.item, count: 1 });
  };
  const usable = (e: Entry<T>, i: number) => {
    const w = e.name[i];
    return w !== undefined && w.length >= 2 && !FILLER.has(w) && !/^\d/.test(w) && !e.brand.includes(w);
  };
  if (!brandQuery) {
    for (const { e, at, lo, hi } of exact) {
      if (at < 0) continue;
      const span = e.name.slice(lo, hi + 1);
      if (hi - lo <= 3 && span.some(telling)) count(spanMap, e, { word: e.raw.slice(lo, hi + 1).join(" ") }, span.some(kind));
      if (qs.length > 1 || !telling(e.name[at])) continue;
      if (usable(e, at - 1)) count(phraseMap, e, { before: e.raw[at - 1], word: e.raw[at] }, kind(e.name[at - 1]));
      if (usable(e, at + 1)) count(phraseMap, e, { word: e.raw[at], after: e.raw[at + 1] }, kind(e.name[at + 1]));
    }
  }
  const brands = [...brandMap.values()].sort((a, b) => b.count - a.count || a.brand.localeCompare(b.brand));
  const rank = (p: Phrase<T>) => trust.get(p.key) ?? 0;
  const byTrust = (a: Phrase<T>, b: Phrase<T>) => rank(b) - rank(a) || b.count - a.count;
  // A phrase needs something behind it: a plain name, a known word, or two packs saying it.
  const phrases = [...phraseMap.values()].filter((p) => rank(p) > 0 || p.count > 1).sort((a, b) => b.count - a.count || rank(b) - rank(a));
  const ranked = [...spanMap.values()].sort(byTrust);
  // Trusted words push the rest out; with none ("sham" → Shampoo) the commonest still show.
  const spans = ranked.some((p) => rank(p) > 0) ? ranked.filter((p) => rank(p) > 0) : ranked;
  // One word being typed ("s") can be many words: offer a few, then how each is usually said.
  const suggestions = brandQuery
    ? brands.slice(0, MAX_SUGGESTIONS).map((b) => ({ key: b.brand.toLowerCase(), word: b.brand, item: b.item, count: b.count }))
    : [...spans.slice(0, phrases.length > 0 ? 3 : MAX_SUGGESTIONS), ...phrases].slice(0, MAX_SUGGESTIONS);

  return {
    results: exact.map((x) => x.e.item),
    corrected: null,
    brandQuery,
    brands,
    // A phrase that would show the very same list again is no help.
    phrases: phrases.filter((p) => p.count < exact.length).slice(0, 8),
    suggestions,
    shelves: shelvesFor(index, alts),
  };
}

/** Some of the typed words, as one or more packs carry them. */
type Part = { words: string[]; weight: number; own: boolean; last: number; count: number };
/**
 * Which words to keep: the most of them, then words from the pack's name over a brand
 * alone, then the later word ("tata salt" with no Tata salt on the shelf means salt:
 * the thing is named last), then the most packs.
 */
const byUse = (a: Part, b: Part) => b.weight - a.weight || Number(b.own) - Number(a.own) || b.last - a.last || b.count - a.count;

function shelvesFor<T, C>(index: GroceryIndex<T, C>, alts: string[][]) {
  return index.shelves
    .filter((s) => alts.every((list) => list.some((q) => q.length >= 3 && s.words.some((w) => hit(q, w) > 0))))
    .map(({ cat, count }) => ({ cat, count }));
}
