/**
 * The drawings of each festival, as SVG text: Christmas has its trees and lights, New Year its
 * year and fireworks, Pongal its pot, sugarcane, kolam and bull. Two sizes of each: the top of
 * the festival's own page (rich, on the festival's colour) and the Home banner (light, on a pale
 * wash). Plain text so the same drawing shows in the app and on the web.
 */
import type { FestivalDesign } from "@thanjozmart/shared";

export type ArtDesign = FestivalDesign;

const r1 = (v: number) => Math.round(v * 10) / 10;
const svg = (w: number, h: number, body: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="${r1(w)}" height="${r1(h)}" viewBox="0 0 ${r1(w)} ${r1(h)}">${body}</svg>`;
const op = (o: number) => (o < 1 ? ` opacity="${o}"` : "");

/** A four-point sparkle. */
const spark = (x: number, y: number, r: number, fill: string, o = 1) => `<path d="M${r1(x)} ${r1(y - r)}Q${r1(x)} ${r1(y)} ${r1(x + r)} ${r1(y)}Q${r1(x)} ${r1(y)} ${r1(x)} ${r1(y + r)}Q${r1(x)} ${r1(y)} ${r1(x - r)} ${r1(y)}Q${r1(x)} ${r1(y)} ${r1(x)} ${r1(y - r)}Z" fill="${fill}"${op(o)}/>`;
/** A five-point star. */
const star = (x: number, y: number, r: number, fill: string, o = 1) => {
  const pts = Array.from({ length: 10 }, (_, i) => {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rr = i % 2 ? r * 0.42 : r;
    return `${r1(x + rr * Math.cos(a))},${r1(y + rr * Math.sin(a))}`;
  });
  return `<polygon points="${pts.join(" ")}" fill="${fill}"${op(o)}/>`;
};
const dot = (x: number, y: number, r: number, fill: string, o = 1) => `<circle cx="${r1(x)}" cy="${r1(y)}" r="${r1(r)}" fill="${fill}"${op(o)}/>`;
const heart = (x: number, y: number, s: number, fill: string, o = 1) => `<path d="M${r1(x)} ${r1(y + s * 0.9)}C${r1(x - s * 1.35)} ${r1(y + s * 0.05)} ${r1(x - s * 0.85)} ${r1(y - s * 0.95)} ${r1(x)} ${r1(y - s * 0.3)}C${r1(x + s * 0.85)} ${r1(y - s * 0.95)} ${r1(x + s * 1.35)} ${r1(y + s * 0.05)} ${r1(x)} ${r1(y + s * 0.9)}Z" fill="${fill}"${op(o)}/>`;
/** A firework: short strokes flying out from a point. */
const burst = (x: number, y: number, r: number, stroke: string, n = 10, o = 1) => {
  let out = "";
  for (let i = 0; i < n; i++) {
    const a = (i * 2 * Math.PI) / n - Math.PI / 2;
    const c = Math.cos(a);
    const s = Math.sin(a);
    out += `<line x1="${r1(x + r * 0.42 * c)}" y1="${r1(y + r * 0.42 * s)}" x2="${r1(x + r * 0.86 * c)}" y2="${r1(y + r * 0.86 * s)}" stroke="${stroke}" stroke-width="${r1(Math.max(1.3, r / 11))}" stroke-linecap="round"/>${dot(x + r * c, y + r * s, Math.max(1, r / 14), stroke)}`;
  }
  return `<g${op(o)}>${out}</g>`;
};
/** A string hung in scallops from `x0` to `x1`, with something hanging at even steps along it. */
const garland = (x0: number, x1: number, y: number, sag: number, span: number, wire: string, each: (x: number, y: number, i: number) => string, perSpan = 4) => {
  const n = Math.max(1, Math.round((x1 - x0) / span));
  const step = (x1 - x0) / n;
  let d = `M${r1(x0)} ${r1(y)}`;
  let hang = "";
  let k = 0;
  for (let i = 0; i < n; i++) {
    const a = x0 + step * i;
    d += `Q${r1(a + step / 2)} ${r1(y + 2 * sag)} ${r1(a + step)} ${r1(y)}`;
    for (let j = 0; j < perSpan; j++) {
      const t = (j + 0.5) / perSpan;
      hang += each(a + step * t, y + 4 * sag * t * (1 - t), k++);
    }
  }
  return `<path d="${d}" stroke="${wire}" stroke-width="1.2" fill="none"/>${hang}`;
};

const BULBS = ["#FF5A5A", "#FFD166", "#7CE7AE", "#8CCBFF", "#FFFFFF"];
const bulb = (x: number, y: number, i: number, s = 1) => {
  const c = BULBS[i % BULBS.length];
  return `${dot(x, y + 5 * s, 7 * s, c, 0.22)}<rect x="${r1(x - 1.6 * s)}" y="${r1(y - 0.5)}" width="${r1(3.2 * s)}" height="${r1(2.6 * s)}" rx="0.8" fill="#2B2B2B" opacity="0.55"/><ellipse cx="${r1(x)}" cy="${r1(y + 5.6 * s)}" rx="${r1(3.1 * s)}" ry="${r1(4.3 * s)}" fill="${c}"/>`;
};

/** A pine tree: three tiers, snow on each, a star on top. */
const tree = (cx: number, base: number, h: number, tones: [string, string, string], snow: string, withStar = true) => {
  const w = h * 0.62;
  const tier = (top: number, bottom: number, half: number, fill: string) => `<path d="M${r1(cx)} ${r1(top)}L${r1(cx + half)} ${r1(bottom)}Q${r1(cx)} ${r1(bottom + half * 0.16)} ${r1(cx - half)} ${r1(bottom)}Z" fill="${fill}"/>`;
  const cap = (top: number, half: number) => `<path d="M${r1(cx)} ${r1(top)}L${r1(cx + half)} ${r1(top + half * 1.25)}Q${r1(cx + half * 0.45)} ${r1(top + half * 0.9)} ${r1(cx)} ${r1(top + half * 1.3)}Q${r1(cx - half * 0.45)} ${r1(top + half * 0.9)} ${r1(cx - half)} ${r1(top + half * 1.25)}Z" fill="${snow}"/>`;
  const trunk = h * 0.1;
  const top = base - h;
  return (
    `<rect x="${r1(cx - h * 0.045)}" y="${r1(base - trunk - 1)}" width="${r1(h * 0.09)}" height="${r1(trunk + 1)}" fill="#7A4526"/>` +
    tier(top + h * 0.42, base - trunk, w / 2, tones[2]) +
    tier(top + h * 0.2, base - trunk - h * 0.28, w * 0.39, tones[1]) +
    tier(top, base - trunk - h * 0.54, w * 0.28, tones[0]) +
    cap(top, w * 0.1) +
    (withStar ? star(cx, top - h * 0.03, h * 0.085, "#FFD166") : "")
  );
};

/** A Santa hat, sitting tilted on the corner at (x, y). */
const santaHat = (x: number, y: number, s: number) =>
  `<g transform="translate(${r1(x)} ${r1(y)}) rotate(-18) scale(${s})"><path d="M-13 0Q-10 -20 6 -24Q17 -25 22 -12Q14 -17 9 -8L11 0Z" fill="#E5383B"/><path d="M-13 0Q-10 -20 6 -24Q0 -16 -2 0Z" fill="#C81E2B" opacity="0.5"/><rect x="-16" y="-3" width="30" height="8" rx="4" fill="#FFFFFF"/><circle cx="22.5" cy="-11" r="4.6" fill="#FFFFFF"/></g>`;

/** A clay lamp with its flame. */
const diya = (x: number, y: number, s: number) =>
  `${dot(x, y - s * 0.9, s * 1.7, "#FFD166", 0.16)}<path d="M${r1(x)} ${r1(y - s * 1.75)}C${r1(x + s * 0.55)} ${r1(y - s * 1.05)} ${r1(x + s * 0.42)} ${r1(y - s * 0.4)} ${r1(x)} ${r1(y - s * 0.3)}C${r1(x - s * 0.42)} ${r1(y - s * 0.4)} ${r1(x - s * 0.55)} ${r1(y - s * 1.05)} ${r1(x)} ${r1(y - s * 1.75)}Z" fill="#FFB703"/><path d="M${r1(x)} ${r1(y - s * 1.2)}C${r1(x + s * 0.26)} ${r1(y - s * 0.85)} ${r1(x + s * 0.2)} ${r1(y - s * 0.48)} ${r1(x)} ${r1(y - s * 0.42)}C${r1(x - s * 0.2)} ${r1(y - s * 0.48)} ${r1(x - s * 0.26)} ${r1(y - s * 0.85)} ${r1(x)} ${r1(y - s * 1.2)}Z" fill="#FFF3C4"/><path d="M${r1(x - s)} ${r1(y - s * 0.28)}Q${r1(x)} ${r1(y + s * 1.05)} ${r1(x + s)} ${r1(y - s * 0.28)}L${r1(x + s * 1.28)} ${r1(y - s * 0.42)}L${r1(x + s)} ${r1(y - s * 0.28)}Z" fill="#D9541A"/><path d="M${r1(x - s)} ${r1(y - s * 0.28)}Q${r1(x)} ${r1(y + s * 0.08)} ${r1(x + s)} ${r1(y - s * 0.28)}" stroke="#FFD166" stroke-width="${r1(Math.max(1.2, s * 0.13))}" fill="none"/>${dot(x - s * 0.36, y + s * 0.2, s * 0.08, "#FFD166")}${dot(x, y + s * 0.34, s * 0.08, "#FFD166")}${dot(x + s * 0.36, y + s * 0.2, s * 0.08, "#FFD166")}`;

/** One kolam: a star of two squares, loops at its corners and a dot in the middle. */
const kolam = (x: number, y: number, s: number, stroke: string, o = 1) => {
  const sq = (turn: number) => `<rect x="${r1(-s * 0.62)}" y="${r1(-s * 0.62)}" width="${r1(s * 1.24)}" height="${r1(s * 1.24)}" rx="${r1(s * 0.12)}" transform="rotate(${turn})" fill="none" stroke="${stroke}" stroke-width="${r1(Math.max(1, s * 0.1))}"/>`;
  let loops = "";
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    loops += `<circle cx="${r1(Math.cos(a) * s * 0.98)}" cy="${r1(Math.sin(a) * s * 0.98)}" r="${r1(s * 0.2)}" fill="none" stroke="${stroke}" stroke-width="${r1(Math.max(0.9, s * 0.08))}"/>`;
  }
  return `<g transform="translate(${r1(x)} ${r1(y)})"${op(o)}>${sq(0)}${sq(45)}${loops}<circle r="${r1(s * 0.2)}" fill="${stroke}"/></g>`;
};

/** A sugarcane stalk from the ground up, leaning by `lean`, leaves at the top. */
const cane = (x: number, base: number, h: number, lean: number, stalk: string, leaf: string, o = 1) => {
  const tx = x + lean;
  const ty = base - h;
  let rings = "";
  for (let i = 1; i < 6; i++) {
    const t = i / 6;
    rings += `<line x1="${r1(x + lean * t - 3.4)}" y1="${r1(base - h * t)}" x2="${r1(x + lean * t + 3.4)}" y2="${r1(base - h * t)}" stroke="#00000033" stroke-width="1.1"/>`;
  }
  const blade = (dx: number, dy: number) => `<path d="M${r1(tx)} ${r1(ty + 4)}Q${r1(tx + dx * 0.4)} ${r1(ty - dy)} ${r1(tx + dx)} ${r1(ty - dy * 0.35)}Q${r1(tx + dx * 0.4)} ${r1(ty - dy * 0.55)} ${r1(tx)} ${r1(ty + 4)}Z" fill="${leaf}"/>`;
  return `<g${op(o)}><line x1="${r1(x)}" y1="${r1(base)}" x2="${r1(tx)}" y2="${r1(ty)}" stroke="${stalk}" stroke-width="6.4" stroke-linecap="round"/>${rings}${blade(-26, 30)}${blade(24, 34)}${blade(-8, 42)}${blade(12, 22)}</g>`;
};

/** The Pongal pot: milk boiling over, a turmeric plant tied at its neck, kolam dots on its belly. */
const pongalPot = (cx: number, base: number, s: number) => {
  const neck = base - s * 1.52;
  const k = (v: number) => r1(v * s);
  const body = `<path d="M${r1(cx - s * 0.5)} ${r1(neck)}C${r1(cx - s * 1.28)} ${r1(neck + s * 0.34)} ${r1(cx - s * 1.16)} ${r1(base)} ${r1(cx)} ${r1(base)}C${r1(cx + s * 1.16)} ${r1(base)} ${r1(cx + s * 1.28)} ${r1(neck + s * 0.34)} ${r1(cx + s * 0.5)} ${r1(neck)}Z" fill="#8A3410"/>`;
  const shine = `<path d="M${r1(cx - s * 0.74)} ${r1(neck + s * 0.5)}Q${r1(cx - s * 0.98)} ${r1(neck + s * 0.95)} ${r1(cx - s * 0.66)} ${r1(base - s * 0.3)}" stroke="#FFFFFF" stroke-opacity="0.28" stroke-width="${k(0.09)}" fill="none" stroke-linecap="round"/>`;
  let band = `<path d="M${r1(cx - s * 0.94)} ${r1(neck + s * 0.86)}Q${r1(cx)} ${r1(neck + s * 1.1)} ${r1(cx + s * 0.94)} ${r1(neck + s * 0.86)}" stroke="#FFFFFF" stroke-width="${k(0.055)}" fill="none"/>`;
  for (let i = -3; i <= 3; i++) band += dot(cx + i * s * 0.25, neck + s * 0.72 + (1 - Math.abs(i) / 3) * s * 0.1, s * 0.055, "#FFFFFF");
  for (let i = -2; i <= 2; i++) band += dot(cx + i * s * 0.27, neck + s * 1.22 - (Math.abs(i) / 2) * s * 0.08, s * 0.045, "#FFD166");
  const rim = `<ellipse cx="${r1(cx)}" cy="${r1(neck)}" rx="${k(0.62)}" ry="${k(0.15)}" fill="#A8461A"/><ellipse cx="${r1(cx)}" cy="${r1(neck - s * 0.02)}" rx="${k(0.5)}" ry="${k(0.1)}" fill="#FFFFFF"/>`;
  // milk boiling over: foam on the rim and two runs down the side
  const foam = [-0.36, -0.12, 0.14, 0.38].map((dx, i) => dot(cx + dx * s, neck - s * (0.16 + (i % 2) * 0.1), s * (0.2 + (i % 2) * 0.05), "#FFFFFF")).join("") + dot(cx + 0.02 * s, neck - s * 0.36, s * 0.2, "#FFFFFF");
  const run = (dx: number, len: number) => `<path d="M${r1(cx + dx * s)} ${r1(neck - s * 0.02)}v${k(len)}" stroke="#FFFFFF" stroke-width="${k(0.13)}" stroke-linecap="round"/>`;
  // the turmeric plant tied round the neck
  const leaf = (dx: number, dy: number) => `<path d="M${r1(cx + s * 0.5)} ${r1(neck + s * 0.1)}Q${r1(cx + s * (0.5 + dx * 0.5))} ${r1(neck - s * dy)} ${r1(cx + s * (0.5 + dx))} ${r1(neck - s * dy * 0.7)}Q${r1(cx + s * (0.5 + dx * 0.7))} ${r1(neck - s * dy * 0.2)} ${r1(cx + s * 0.5)} ${r1(neck + s * 0.1)}Z" fill="#3E9B4F"/>`;
  const tie = `<path d="M${r1(cx - s * 0.56)} ${r1(neck + s * 0.1)}Q${r1(cx)} ${r1(neck + s * 0.28)} ${r1(cx + s * 0.56)} ${r1(neck + s * 0.1)}" stroke="#FFD166" stroke-width="${k(0.07)}" fill="none"/>`;
  return body + shine + band + leaf(0.7, 0.9) + leaf(1.0, 0.5) + rim + run(-0.3, 0.5) + run(0.22, 0.34) + foam + tie;
};

/** A bull's head, its horns painted for Mattu Pongal, a bell at its neck. */
const bull = (x: number, y: number, s: number) => {
  const k = (v: number) => r1(v * s);
  const horn = (d: 1 | -1, tip: string) => `<path d="M${k(d * 0.5)} ${k(-0.62)}Q${k(d * 1.34)} ${k(-0.8)} ${k(d * 1.1)} ${k(-1.62)}" stroke="#FFE7A6" stroke-width="${k(0.26)}" fill="none" stroke-linecap="round"/><path d="M${k(d * 1.2)} ${k(-1.22)}Q${k(d * 1.2)} ${k(-1.44)} ${k(d * 1.1)} ${k(-1.62)}" stroke="${tip}" stroke-width="${k(0.26)}" fill="none" stroke-linecap="round"/>`;
  const ear = (d: 1 | -1) => `<ellipse cx="${k(d * 1.0)}" cy="${k(-0.28)}" rx="${k(0.44)}" ry="${k(0.2)}" transform="rotate(${d * 22} ${k(d * 1.0)} ${k(-0.28)})" fill="#EAD9B8"/>`;
  return (
    `<g transform="translate(${r1(x)} ${r1(y)})">` +
    horn(-1, "#E5383B") + horn(1, "#2D7DD2") + ear(-1) + ear(1) +
    `<path d="M${k(-0.72)} ${k(-0.6)}Q0 ${k(-0.95)} ${k(0.72)} ${k(-0.6)}Q${k(0.76)} ${k(0.4)} ${k(0.42)} ${k(0.92)}Q0 ${k(1.16)} ${k(-0.42)} ${k(0.92)}Q${k(-0.76)} ${k(0.4)} ${k(-0.72)} ${k(-0.6)}Z" fill="#FFF8EA"/>` +
    `<ellipse cx="0" cy="${k(0.72)}" rx="${k(0.46)}" ry="${k(0.32)}" fill="#F3C6A5"/>` +
    dot(-0.17 * s, 0.72 * s, 0.07 * s, "#7A4526") + dot(0.17 * s, 0.72 * s, 0.07 * s, "#7A4526") +
    dot(-0.34 * s, -0.08 * s, 0.09 * s, "#3A2414") + dot(0.34 * s, -0.08 * s, 0.09 * s, "#3A2414") +
    dot(0, -0.46 * s, 0.11 * s, "#E5383B") +
    `<path d="M${k(-0.5)} ${k(1.0)}Q0 ${k(1.42)} ${k(0.5)} ${k(1.0)}" stroke="#E5383B" stroke-width="${k(0.09)}" fill="none"/>` +
    dot(0, 1.34 * s, 0.15 * s, "#FFD166") +
    `</g>`
  );
};

/** A hanging lantern on its chain. */
const lantern = (x: number, top: number, len: number, s: number, o = 1) => {
  const y = top + len;
  return `<g${op(o)}><line x1="${r1(x)}" y1="${r1(top)}" x2="${r1(x)}" y2="${r1(y)}" stroke="#FFD98A" stroke-width="1"/><path d="M${r1(x - s * 0.5)} ${r1(y + s * 0.5)}L${r1(x)} ${r1(y)}L${r1(x + s * 0.5)} ${r1(y + s * 0.5)}Z" fill="#E0A21A"/><path d="M${r1(x - s * 0.62)} ${r1(y + s * 0.5)}h${r1(s * 1.24)}l${r1(s * 0.14)} ${r1(s * 1.5)}h${r1(-s * 1.52)}Z" fill="#E0A21A"/><path d="M${r1(x - s * 0.34)} ${r1(y + s * 1.8)}v${r1(-s * 0.72)}a${r1(s * 0.34)} ${r1(s * 0.4)} 0 0 1 ${r1(s * 0.68)} 0v${r1(s * 0.72)}Z" fill="#FFF3C4"/><path d="M${r1(x - s * 0.5)} ${r1(y + s * 2)}h${r1(s)}l${r1(-s * 0.5)} ${r1(s * 0.5)}Z" fill="#E0A21A"/>${dot(x, y + s * 2.7, s * 0.13, "#FFD98A")}${dot(x, y + s * 1.3, s * 1.5, "#FFD98A", 0.12)}</g>`;
};
const crescent = (x: number, y: number, r: number, fill: string, id: string, o = 1) =>
  `<defs><mask id="${id}"><rect x="${r1(x - r - 2)}" y="${r1(y - r - 2)}" width="${r1(2 * r + 4)}" height="${r1(2 * r + 4)}" fill="#fff"/><circle cx="${r1(x + r * 0.42)}" cy="${r1(y - r * 0.16)}" r="${r1(r * 0.84)}" fill="#000"/></mask></defs><circle cx="${r1(x)}" cy="${r1(y)}" r="${r1(r)}" fill="${fill}" mask="url(#${id})"${op(o)}/>`;

// The app's own heading font, by the name it is loaded under.
const FONT = `font-family="Outfit_800ExtraBold"`;

/**
 * The drawing on the top of a festival's own page, `w` wide and `h` tall (the part under the
 * status bar). `back` goes behind the words, `front` over the calendar leaf. The right 120 or so
 * are kept clear of words for it. Null for a festival with no drawing of its own.
 */
export function heroArt(design: ArtDesign | null, w: number, h: number, year: number): { back: string; front?: string } | null {
  if (!design) return null;
  const R = w;
  if (design === "christmas") {
    const snow = [[0.2, 50], [0.31, 76], [0.44, 40], [0.55, 68], [0.63, 34], [0.08, 70], [0.74, 62], [0.5, 150], [0.36, 168], [0.14, 160]] as const;
    return {
      back: svg(
        w,
        h,
        garland(62, R + 10, 8, 9, 92, "#FFFFFF66", (x, y, i) => bulb(x, y, i)) +
          snow.map(([fx, y], i) => dot(fx * w, y, 1.4 + (i % 3) * 0.6, "#FFFFFF", 0.5 + (i % 3) * 0.15)).join("") +
          spark(w * 0.38, 58, 6, "#FFD166", 0.9) + spark(w * 0.69, 44, 4.5, "#FFD166", 0.8) + spark(R - 150, 96, 4, "#FFFFFF", 0.7) +
          // the snow they stand on, then the trees and a gift
          `<path d="M${r1(R - 178)} ${h}Q${r1(R - 120)} ${h - 26} ${r1(R - 66)} ${h - 15}T${R} ${h - 24}V${h}Z" fill="#FFFFFF" opacity="0.95"/>` +
          tree(R - 112, h - 16, 64, ["#5BD49B", "#46BE86", "#35A772"], "#FFFFFF") +
          tree(R - 54, h - 12, 104, ["#6BE0A8", "#4DC98F", "#38B079"], "#FFFFFF") +
          dot(R - 68, h - 50, 2.6, "#FF5A5A") + dot(R - 42, h - 40, 2.6, "#FFD166") + dot(R - 58, h - 30, 2.4, "#8CCBFF") + dot(R - 48, h - 68, 2.2, "#FFD166") + dot(R - 62, h - 76, 2.2, "#FF5A5A") +
          `<rect x="${r1(R - 96)}" y="${h - 26}" width="20" height="16" rx="2" fill="#E5383B"/><rect x="${r1(R - 88)}" y="${h - 26}" width="4" height="16" fill="#FFD166"/><path d="M${r1(R - 86)} ${h - 26}q-8 -8 -2 -9t2 9q2 -10 8 -8t-8 8Z" fill="#FFD166"/>`,
      ),
      front: svg(w, h, santaHat(27, 78, 0.8)),
    };
  }
  if (design === "newyear") {
    const bits = [[0.1, 62, "#FF9FB2"], [0.22, 46, "#FFD166"], [0.34, 70, "#9BE7C4"], [0.5, 66, "#FFFFFF"], [0.16, 164, "#FFD166"], [0.42, 172, "#FF9FB2"], [0.58, 160, "#B8C7FF"]] as const;
    return {
      back: svg(
        w,
        h,
        burst(w * 0.3, 34, 22, "#FF9FB2", 10, 0.95) + burst(w * 0.49, 26, 15, "#B8C7FF", 8, 0.9) + burst(w * 0.6, 154, 11, "#FFFFFF", 8, 0.5) +
          bits.map(([fx, y, c], i) => (i % 2 ? `<rect x="${r1(fx * w)}" y="${y}" width="9" height="3.6" rx="1.8" fill="${c}" transform="rotate(${i * 37} ${r1(fx * w)} ${y})" opacity="0.85"/>` : dot(fx * w, y, 2.6, c, 0.85))).join("") +
          // the new year, big, with a soft double behind it
          `<text x="${r1(R - 13)}" y="83" text-anchor="end" font-size="66" ${FONT} fill="none" stroke="#FFFFFF" stroke-opacity="0.22" stroke-width="1.4" letter-spacing="1">${year}</text>` +
          `<text x="${r1(R - 16)}" y="80" text-anchor="end" font-size="66" ${FONT} fill="#FFD98A" letter-spacing="1">${year}</text>` +
          spark(R - 172, 30, 7, "#FFFFFF", 0.95) + spark(R - 12, 22, 5, "#FFFFFF", 0.9) + spark(R - 96, 96, 5, "#FFD98A", 0.9) +
          // a rocket's trail up to a burst, and two balloons
          burst(R - 44, 122, 24, "#FFD166", 12) +
          `<path d="M${r1(R - 70)} ${h}Q${r1(R - 62)} ${h - 30} ${r1(R - 46)} ${h - 48}" stroke="#FFD166" stroke-opacity="0.5" stroke-width="1.4" stroke-dasharray="2 4" fill="none" stroke-linecap="round"/>` +
          `<path d="M${r1(R - 108)} ${h - 40}q4 22 -4 40" stroke="#FFFFFF" stroke-opacity="0.6" stroke-width="1" fill="none"/><ellipse cx="${r1(R - 108)}" cy="${h - 56}" rx="12" ry="15" fill="#FF9FB2"/><ellipse cx="${r1(R - 112)}" cy="${h - 62}" rx="3" ry="5" fill="#FFFFFF" opacity="0.5"/>` +
          `<path d="M${r1(R - 88)} ${h - 26}q-3 14 3 26" stroke="#FFFFFF" stroke-opacity="0.6" stroke-width="1" fill="none"/><ellipse cx="${r1(R - 88)}" cy="${h - 39}" rx="10" ry="12.5" fill="#FFD166"/><ellipse cx="${r1(R - 91)}" cy="${h - 44}" rx="2.6" ry="4.2" fill="#FFFFFF" opacity="0.5"/>`,
      ),
    };
  }
  if (design === "pongal") {
    const sunX = R - 52;
    const sunY = 30;
    let rays = "";
    for (let i = 0; i < 14; i++) {
      const a = (i * 2 * Math.PI) / 14;
      const long = i % 2 ? 37 : 44;
      rays += `<line x1="${r1(sunX + 27 * Math.cos(a))}" y1="${r1(sunY + 27 * Math.sin(a))}" x2="${r1(sunX + long * Math.cos(a))}" y2="${r1(sunY + long * Math.sin(a))}" stroke="#FFF0B8" stroke-width="3" stroke-linecap="round"/>`;
    }
    const band = Math.max(1, Math.floor((R - 232) / 44));
    let kolams = "";
    for (let i = 0; i < band; i++) kolams += kolam(84 + i * 44, 30, 9.5, "#FFFFFF", 0.78) + (i < band - 1 ? dot(106 + i * 44, 30, 1.5, "#FFFFFF", 0.7) : "");
    return {
      back: svg(
        w,
        h,
        dot(sunX, sunY, 58, "#FFF0B8", 0.14) + rays + dot(sunX, sunY, 22, "#FFE694") + dot(sunX, sunY, 16, "#FFF3C4", 0.7) +
          kolams +
          bull(R - 122, 38, 13.5) +
          // a kolam on the floor under the pot, the canes either side, then the pot
          `<ellipse cx="${r1(R - 62)}" cy="${h - 7}" rx="62" ry="9" fill="#FFFFFF" opacity="0.18"/>` +
          [-44, -22, 0, 22, 44].map((dx) => dot(R - 62 + dx, h - 7, 1.8, "#FFFFFF", 0.85)).join("") +
          cane(R - 112, h - 6, 92, -12, "#7FB03C", "#4FA34A") + cane(R - 14, h - 6, 100, 8, "#6FA332", "#4FA34A") +
          pongalPot(R - 62, h - 9, 30),
      ),
    };
  }
  if (design === "diwali") {
    const marigold = (x: number, y: number, i: number) => dot(x, y + 5, 5.2, i % 2 ? "#FFD166" : "#FF9F1C") + dot(x, y + 5, 2.2, i % 2 ? "#FFB703" : "#FFD166");
    return {
      back: svg(
        w,
        h,
        garland(62, R + 10, 6, 9, 84, "#3E9B4F", marigold, 5) +
          burst(w * 0.34, 62, 18, "#FFD166", 10, 0.85) + burst(R - 150, 44, 22, "#FF9FB2", 12, 0.9) + burst(R - 36, 70, 26, "#FFD166", 12) +
          spark(w * 0.52, 60, 5, "#FFFFFF", 0.85) + spark(R - 104, 84, 4, "#FFD166", 0.9) + spark(w * 0.14, 68, 4, "#FFD166", 0.8) +
          // a rangoli on the floor, three lamps on it
          [58, 44, 30].map((rr, i) => `<ellipse cx="${r1(R - 60)}" cy="${h - 4}" rx="${rr + 14}" ry="${r1(rr * 0.34)}" fill="none" stroke="${["#FFD166", "#FF9FB2", "#FFFFFF"][i]}" stroke-opacity="0.55" stroke-width="1.4" stroke-dasharray="1 5" stroke-linecap="round"/>`).join("") +
          diya(R - 106, h - 22, 13) + diya(R - 22, h - 20, 12) + diya(R - 62, h - 22, 19),
      ),
    };
  }
  if (design === "valentine") {
    const tiny = [[0.12, 60, 5, "#FFFFFF", 0.7], [0.26, 44, 4, "#FFC2D4", 0.9], [0.4, 66, 6, "#FFFFFF", 0.55], [0.52, 40, 4, "#FFC2D4", 0.9], [0.62, 70, 5, "#FFFFFF", 0.6], [0.18, 166, 4, "#FFC2D4", 0.8], [0.45, 170, 5, "#FFFFFF", 0.5]] as const;
    return {
      back: svg(
        w,
        h,
        garland(62, R + 10, 8, 9, 88, "#FFFFFF77", (x, y, i) => heart(x, y + 7, 5.4, i % 2 ? "#FFFFFF" : "#FFC2D4")) +
          tiny.map(([fx, y, s, c, o]) => heart(fx * w, y, s, c, o)).join("") +
          spark(R - 140, 70, 5, "#FFFFFF", 0.9) + spark(R - 20, 60, 4, "#FFE1B8", 0.9) +
          // two hearts leaning on each other, a ribbon of small ones rising from them
          heart(R - 46, h - 44, 34, "#FF8FB1") + heart(R - 54, h - 52, 10, "#FFFFFF", 0.35) + heart(R - 96, h - 30, 22, "#FFFFFF", 0.95) + heart(R - 96, h - 30, 12, "#FF8FB1", 0.5) +
          heart(R - 118, h - 78, 6, "#FFC2D4") + heart(R - 78, h - 92, 4.5, "#FFFFFF", 0.9) + heart(R - 24, h - 98, 5, "#FFC2D4"),
      ),
    };
  }
  // ramzan
  const stars = [[0.14, 60, 1.6], [0.24, 40, 2.2], [0.47, 62, 1.8], [0.58, 36, 1.5], [0.66, 72, 2], [0.36, 74, 1.4]] as const;
  const mx = R - 70;
  const ground = h;
  return {
    back: svg(
      w,
      h,
      stars.map(([fx, y, s], i) => (i % 2 ? spark(fx * w, y, s * 2.6, "#FFD98A", 0.85) : dot(fx * w, y, s, "#FFFFFF", 0.8))).join("") +
        lantern(w * 0.28, 0, 12, 9) + lantern(w * 0.4, 0, 30, 7.5, 0.95) + lantern(w * 0.52, 0, 8, 6.5, 0.9) +
        crescent(R - 54, 44, 27, "#FFD98A", "fmoon") + star(R - 44, 40, 7.5, "#FFD98A") + dot(R - 54, 44, 44, "#FFD98A", 0.08) +
        // the mosque: a dome between two minarets, its windows lit
        `<g fill="#083A36">` +
        `<rect x="${r1(mx - 62)}" y="${ground - 62}" width="9" height="62"/><path d="M${r1(mx - 64)} ${ground - 62}h13l-6.5 -15Z"/>` +
        `<rect x="${r1(mx + 53)}" y="${ground - 70}" width="9" height="70"/><path d="M${r1(mx + 51)} ${ground - 70}h13l-6.5 -15Z"/>` +
        `<rect x="${r1(mx - 44)}" y="${ground - 32}" width="88" height="32"/>` +
        `<path d="M${r1(mx - 32)} ${ground - 32}C${r1(mx - 40)} ${ground - 62} ${r1(mx - 8)} ${ground - 74} ${r1(mx)} ${ground - 86}C${r1(mx + 8)} ${ground - 74} ${r1(mx + 40)} ${ground - 62} ${r1(mx + 32)} ${ground - 32}Z"/>` +
        `</g>` +
        [-26, 0, 26].map((dx) => `<path d="M${r1(mx + dx - 5)} ${ground - 6}v-11a5 6 0 0 1 10 0v11Z" fill="#FFD98A"/>`).join("") +
        dot(mx - 57.5, ground - 44, 1.8, "#FFD98A") + dot(mx + 57.5, ground - 50, 1.8, "#FFD98A") +
        `<line x1="${r1(mx)}" y1="${ground - 86}" x2="${r1(mx)}" y2="${ground - 96}" stroke="#FFD98A" stroke-width="1.4"/>` + dot(mx, ground - 98, 2.2, "#FFD98A"),
    ),
  };
}

/**
 * The drawing behind the Home banner, `w` by `h`: light, in the festival's own tones (`ink` its
 * deep colour, `accent` its gold), kept to the top edge and the right end so the words stay clear.
 */
export function bannerArt(design: ArtDesign | null, w: number, h: number, year: number, ink: string, accent: string): string | null {
  if (!design || w < 40 || h < 40) return null;
  const R = w;
  if (design === "christmas")
    return svg(
      w,
      h,
      garland(-6, R + 6, 0, 5, 64, `${ink}55`, (x, y, i) => bulb(x, y, i, 0.72)) +
        `<g opacity="0.34">${tree(R - 20, h + 4, 62, [ink, ink, ink], "#FFFFFF", false)}${tree(R - 58, h + 6, 40, [ink, ink, ink], "#FFFFFF", false)}</g>` +
        star(R - 20, h - 60, 5, accent, 0.9) +
        spark(R - 98, 30, 4.5, accent, 0.7) + spark(w * 0.52, h - 12, 3.5, accent, 0.55) +
        [[0.36, 22], [0.6, 30], [0.78, 20], [0.9, 40]].map(([fx, y]) => dot(fx * w, y, 1.6, "#FFFFFF", 0.95)).join(""),
    );
  if (design === "newyear")
    return svg(
      w,
      h,
      `<text x="${r1(R - 8)}" y="${r1(h - 10)}" text-anchor="end" font-size="${r1(Math.min(72, h * 0.8))}" ${FONT} fill="${ink}" opacity="0.07">${year}</text>` +
        burst(R - 26, 20, 13, accent, 10, 0.75) + burst(R - 96, 12, 8, "#E46A8C", 8, 0.55) + burst(w * 0.56, 14, 7, "#5B6BD6", 8, 0.45) +
        spark(R - 58, 30, 4.5, accent, 0.85) + spark(w * 0.44, 12, 3.5, accent, 0.6) + spark(w * 0.3, h - 9, 3, accent, 0.5) + spark(R - 12, h - 14, 4, accent, 0.7) +
        [[0.2, 9, "#E46A8C"], [0.66, h - 8, "#5B6BD6"], [0.5, h - 6, "#E0A21A"]].map(([fx, y, c], i) => `<rect x="${r1((fx as number) * w)}" y="${y}" width="7" height="2.8" rx="1.4" fill="${c}" opacity="0.5" transform="rotate(${28 + i * 50} ${r1((fx as number) * w)} ${y})"/>`).join(""),
    );
  if (design === "pongal") {
    let rays = "";
    for (let i = 0; i < 9; i++) {
      const a = Math.PI / 2 + (i * Math.PI) / 16 + Math.PI / 32;
      rays += `<line x1="${r1(R + 2 + 30 * Math.cos(a))}" y1="${r1(-4 + 30 * Math.sin(a))}" x2="${r1(R + 2 + (i % 2 ? 40 : 47) * Math.cos(a))}" y2="${r1(-4 + (i % 2 ? 40 : 47) * Math.sin(a))}" stroke="#F2B21B" stroke-width="2.6" stroke-linecap="round" opacity="0.75"/>`;
    }
    let dots = "";
    for (let x = 16; x < R - 12; x += 13) dots += dot(x, h - 5.5, 1.3, ink, 0.28);
    return svg(w, h, dot(R + 2, -4, 25, "#F7C948", 0.85) + rays + dots + kolam(R - 86, 16, 6.5, ink, 0.3) + kolam(w * 0.5, 13, 5, ink, 0.2) + `<g opacity="0.3">${cane(R - 10, h + 6, h * 0.72, 5, "#6FA332", "#4FA34A")}</g>`);
  }
  if (design === "diwali")
    return svg(
      w,
      h,
      garland(-6, R + 6, 0, 5, 60, "#3E9B4F88", (x, y, i) => dot(x, y + 3.4, 3.4, i % 2 ? "#FFD166" : "#FF9F1C", 0.9), 5) +
        burst(R - 28, 28, 12, accent, 10, 0.7) + burst(R - 100, 22, 8, "#D6457C", 8, 0.5) + spark(w * 0.5, h - 10, 3.5, accent, 0.6) +
        `<g opacity="0.5">${diya(R - 14, h - 5, 8)}</g>`,
    );
  if (design === "valentine")
    return svg(
      w,
      h,
      [[R - 22, 20, 9, 0.5], [R - 60, 12, 5, 0.4], [R - 100, 26, 4, 0.3], [w * 0.5, 11, 4, 0.28], [w * 0.34, h - 10, 3.5, 0.25], [R - 12, h - 14, 6, 0.4], [w * 0.64, h - 9, 3.5, 0.25]].map(([x, y, s, o]) => heart(x, y, s, "#E0457B", o)).join("") + spark(R - 40, 36, 4, accent, 0.7),
    );
  // ramzan
  return svg(
    w,
    h,
    crescent(R - 24, 22, 14, accent, "bmoon", 0.9) + star(R - 19, 20, 4, accent, 0.9) +
      `<g opacity="0.75">${lantern(R - 70, 0, 5, 5)}${lantern(R - 104, 0, 12, 4)}${lantern(w * 0.5, 0, 3, 3.6)}</g>` +
      [[0.34, 12], [0.44, h - 9], [0.62, 18], [0.72, h - 12]].map(([fx, y], i) => (i % 2 ? dot(fx * w, y, 1.5, accent, 0.6) : spark(fx * w, y, 3.4, accent, 0.6))).join(""),
  );
}
