/** The colours of a festival card, by the colour the admin picked for it. Soft, the same in light and dark. */
export type FestivalLook = { bg: [string, string]; border: string; ink: string; sub: string; leaf: string };

const LOOKS: Record<string, FestivalLook> = {
  green: { bg: ["#F3F8F3", "#E4F0E7"], border: "#D2E4D7", ink: "#14573D", sub: "#5C7366", leaf: "#C8372D" },
  blue: { bg: ["#F4F3FB", "#E7E6F6"], border: "#D8D6EE", ink: "#232861", sub: "#666A8F", leaf: "#232861" },
  orange: { bg: ["#FFF7E8", "#FCEBCB"], border: "#F1DDB4", ink: "#7E3905", sub: "#8A6A45", leaf: "#B9570C" },
  pink: { bg: ["#FDF1F5", "#FAE1E9"], border: "#F3CEDA", ink: "#7A1238", sub: "#8F5A6C", leaf: "#B02357" },
  gold: { bg: ["#FFF9E6", "#FBEFC4"], border: "#F0DFA8", ink: "#5A3A07", sub: "#8A6A2A", leaf: "#A47A1E" },
  brown: { bg: ["#FAF1E8", "#F1DFCD"], border: "#E6CFB8", ink: "#553018", sub: "#8A6A55", leaf: "#7A4526" },
};

export const festivalLook = (theme: string | null | undefined) => LOOKS[theme ?? ""] ?? LOOKS.gold;

const at = (iso: string) => new Date(`${iso}T00:00:00Z`);
/** "25 Dec", in the app's language. */
export const festivalDayText = (iso: string, lang: string) => at(iso).toLocaleDateString(lang === "ta" ? "ta-IN" : "en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
/** The parts of the calendar leaf: "DEC" and 25. */
export const festivalLeaf = (iso: string) => ({ month: ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"][at(iso).getUTCMonth()], day: at(iso).getUTCDate() });
/** The first day customers see the card: its own, or 10 days before the festival. */
export const festivalFrom = (f: { festival_day: string; show_from: string | null }) => f.show_from ?? new Date(at(f.festival_day).getTime() - 10 * 86_400_000).toISOString().slice(0, 10);
