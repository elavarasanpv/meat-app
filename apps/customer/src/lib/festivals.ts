import { FESTIVAL_DESIGNS, guessFestivalDesign, type FestivalDesign } from "@thanjozmart/shared";

/**
 * Festival cards on bakery Home. The admin makes each card (a tile of kind "festival": Christmas,
 * New Year, Pongal) with its day, the first day it shows and its colour; bakeries put their
 * specials on it from the shop app. Here: which cards are open today, and how each one looks.
 */
export type FestivalLook = {
  /** The Home card, kept soft: a pale wash of the colour with its deep tone for the words. The same in light and dark. */
  bg: [string, string];
  border: string;
  glow: string;
  ink: string;
  accent: string;
  sub: string;
  leaf: string;
  /** The top of the festival's own page: the colour at full strength, with white words on it. */
  hero: [string, string];
  /** The small line over the title on that page. */
  heroAccent: string;
};

const LOOKS: Record<string, FestivalLook> = {
  green: { bg: ["#F3F8F3", "#E4F0E7"], border: "#D2E4D7", glow: "#D5E9DB", ink: "#14573D", accent: "#A47A1E", sub: "#5C7366", leaf: "#C8372D", hero: ["#1F7A55", "#0F4A33"], heroAccent: "#FFE08A" },
  blue: { bg: ["#F4F3FB", "#E7E6F6"], border: "#D8D6EE", glow: "#DBD9F2", ink: "#232861", accent: "#A47A1E", sub: "#666A8F", leaf: "#232861", hero: ["#3A41A0", "#1B1F5C"], heroAccent: "#FFD98A" },
  orange: { bg: ["#FFF7E8", "#FCEBCB"], border: "#F1DDB4", glow: "#F9E2B6", ink: "#7E3905", accent: "#B9570C", sub: "#8A6A45", leaf: "#B9570C", hero: ["#F08A24", "#C2570A"], heroAccent: "#FFF1C2" },
  pink: { bg: ["#FDF1F5", "#FAE1E9"], border: "#F3CEDA", glow: "#F7D5DF", ink: "#7A1238", accent: "#B02357", sub: "#8F5A6C", leaf: "#B02357", hero: ["#D6457C", "#8E1A48"], heroAccent: "#FFE1B8" },
  gold: { bg: ["#FFF9E6", "#FBEFC4"], border: "#F0DFA8", glow: "#F8E7AE", ink: "#5A3A07", accent: "#A47A1E", sub: "#8A6A2A", leaf: "#A47A1E", hero: ["#E0A21A", "#A8700A"], heroAccent: "#FFF6D6" },
  brown: { bg: ["#FAF1E8", "#F1DFCD"], border: "#E6CFB8", glow: "#EFD9C2", ink: "#553018", accent: "#9A5A2C", sub: "#8A6A55", leaf: "#7A4526", hero: ["#8A5230", "#553018"], heroAccent: "#FFD9A8" },
};

export const festivalLook = (theme: string | null | undefined): FestivalLook => LOOKS[theme ?? ""] ?? LOOKS.gold;

/** The bright bits scattered over a festival page's top: the same warm set for every colour. */
export const CONFETTI = ["#FFD166", "#FF9FB2", "#FFFFFF", "#9BE7C4", "#FFB86B", "#B8C7FF"];

const DAY = 86_400_000;
const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
/** Today's date in India, as a UTC midnight (so days can be counted without the phone's own time zone). */
function todayInIndia(now: Date) {
  const ist = new Date(now.getTime() + 5.5 * 3_600_000);
  return Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate());
}
const dayOf = (iso: string) => Date.parse(`${iso}T00:00:00Z`);

/** What a festival tile carries (0084, its drawing 0085); a tile of another kind has none of it. */
type FestivalTile = { kind: string; name: string; name_ta?: string | null; search_words?: string | null; festival_day?: string | null; show_from?: string | null; theme?: string | null; design?: string | null };

export type FestivalDay = {
  daysLeft: number;
  /** "DEC" */
  month: string;
  day: number;
  /** The festival's year: the New Year drawing shows it. */
  year: number;
  look: FestivalLook;
  /** Which festival's drawing the card wears; null = only its colour. */
  design: FestivalDesign | null;
};

/**
 * A festival card that is open today: it shows from its first day (10 days before the
 * festival when the admin gave none) through the festival's day. Null on any other day.
 */
export function festivalToday(tile: FestivalTile, now = new Date()): FestivalDay | null {
  if (tile.kind !== "festival" || !tile.festival_day) return null;
  const at = dayOf(tile.festival_day);
  if (Number.isNaN(at)) return null;
  const from = tile.show_from ? dayOf(tile.show_from) : at - 10 * DAY;
  const today = todayInIndia(now);
  if (today < from || today > at) return null;
  const d = new Date(at);
  // The admin picks the festival (0085); a card from before that is told by its name.
  const design = tile.design && (FESTIVAL_DESIGNS as readonly string[]).includes(tile.design) ? (tile.design as FestivalDesign) : tile.design === undefined ? guessFestivalDesign(tile.name, tile.name_ta, tile.search_words) : null;
  return { daysLeft: Math.round((at - today) / DAY), month: MONTHS[d.getUTCMonth()], day: d.getUTCDate(), year: d.getUTCFullYear(), look: festivalLook(tile.theme), design };
}
