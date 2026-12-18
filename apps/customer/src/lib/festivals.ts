/**
 * The festivals bakery Home makes a show of when they are near. Each one is matched to the
 * admin's own occasion tile by its words (the tile "Christmas", or one whose search words say
 * "xmas"), so nothing shows for a festival the bakeries have no products for.
 */
export type Festival = {
  key: "christmas" | "newyear" | "pongal" | "valentine";
  /** Words that name it on a tile, lower case, in English and Tamil. */
  words: string[];
  /** Its day: month 1–12. */
  month: number;
  day: number;
  /** How many days before the day the show starts. */
  from: number;
  /** The card's own colours, kept soft: a pale wash of the festival's colour with its deep tone for the words. The same in light and dark. */
  look: { bg: [string, string]; border: string; glow: string; ink: string; accent: string; sub: string; leaf: string };
};

const FESTIVALS: Festival[] = [
  { key: "christmas", words: ["christmas", "xmas", "x-mas", "கிறிஸ்துமஸ்", "கிறிஸ்மஸ்"], month: 12, day: 25, from: 24, look: { bg: ["#F3F8F3", "#E4F0E7"], border: "#D2E4D7", glow: "#D5E9DB", ink: "#14573D", accent: "#A47A1E", sub: "#5C7366", leaf: "#C8372D" } },
  { key: "newyear", words: ["new year", "newyear", "புத்தாண்டு"], month: 1, day: 1, from: 14, look: { bg: ["#F4F3FB", "#E7E6F6"], border: "#D8D6EE", glow: "#DBD9F2", ink: "#232861", accent: "#A47A1E", sub: "#666A8F", leaf: "#232861" } },
  { key: "pongal", words: ["pongal", "பொங்கல்"], month: 1, day: 15, from: 10, look: { bg: ["#FFF7E8", "#FCEBCB"], border: "#F1DDB4", glow: "#F9E2B6", ink: "#7E3905", accent: "#B9570C", sub: "#8A6A45", leaf: "#2E7D32" } },
  { key: "valentine", words: ["valentine", "காதலர்"], month: 2, day: 14, from: 9, look: { bg: ["#FDF1F5", "#FAE1E9"], border: "#F3CEDA", glow: "#F7D5DF", ink: "#7A1238", accent: "#B02357", sub: "#8F5A6C", leaf: "#B02357" } },
];

const DAY = 86_400_000;
/** Today's date in India, as a UTC midnight (so days can be counted without the phone's own time zone). */
function todayInIndia(now: Date) {
  const ist = new Date(now.getTime() + 5.5 * 3_600_000);
  return Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate());
}

export type LiveFestival = { fest: Festival; daysLeft: number; /** "DEC" */ month: string; day: number };

/** The festivals that are near today, the nearest first. Each shows from `from` days before, through its day. */
export function liveFestivals(now = new Date()): LiveFestival[] {
  const today = todayInIndia(now);
  const year = new Date(today).getUTCFullYear();
  const out: LiveFestival[] = [];
  for (const fest of FESTIVALS) {
    // This year's day, or next year's once this year's has passed.
    let at = Date.UTC(year, fest.month - 1, fest.day);
    if (at < today) at = Date.UTC(year + 1, fest.month - 1, fest.day);
    const daysLeft = Math.round((at - today) / DAY);
    if (daysLeft <= fest.from) out.push({ fest, daysLeft, month: ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"][fest.month - 1], day: fest.day });
  }
  return out.sort((a, b) => a.daysLeft - b.daysLeft);
}

/** Does this tile name the festival? */
export function tagIsFestival(tag: { name: string; name_ta?: string | null; search_words?: string | null }, fest: Festival) {
  const text = `${tag.name} ${tag.name_ta ?? ""} ${tag.search_words ?? ""}`.toLowerCase();
  return fest.words.some((w) => text.includes(w));
}
