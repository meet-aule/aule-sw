// Invented cards to arrange, from the seeded generator of board-cases.ts:
// every one inside what the contract and the agent accept, so each label fits
// its card as both visuals/arrange.ts and apps/agent/src/aule_agent/arrange.py
// measure it. The words are made up.
import type { Legend, Visual } from "../../web/src/board-types.ts";
import {
  BIN_CARD, fits, GAP, MOST, MOST_UPRIGHT, ordererWidth, rowWidth, SMALLEST, TIMELINE_LABEL_ROOM, timelineWidth, UPRIGHT_LABEL,
  UPRIGHT_WIDTH,
} from "../../web/src/visuals/arrange.ts";
import { GLYPH } from "../../web/src/board-svg.ts";

import type { Random } from "./board-cases.ts";

const WORDS = [
  "1/2", "3/4", "12", "0.5", "7", "100", "x", "+", "=", "×", "pares", "gato", "Lunes", "Ñandú", "agua",
  "suma", "resta", "primero", "luego", "fin", "2/10", "15 kg", "3 m", "Árbol", "sol", "uno", "dos",
];

function label(r: Random, width: number) {
  const words = Array.from({ length: r.int(1, 4) }, () => r.pick(WORDS));
  let text = words.join(" ").slice(0, 24).trim() || "x";
  while (!fits(text, width)) text = text.split(" ").slice(0, -1).join(" ") || text.slice(0, Math.max(1, text.length - 1));
  return text;
}

/** A one-line label no wider than `room` at the smallest size. */
function short(r: Random, room: number, most: number) {
  const longest = Math.min(most, Math.floor(room / (SMALLEST * GLYPH)));
  return r.pick(WORDS).slice(0, longest).trim() || "x";
}

const titled = (r: Random) => (r.chance(0.5) ? { title: r.pick(["Ordena", "¿Qué va primero?", "Une cada par", "Clasifica los números"]) } : {});

export function sorterCase(r: Random): Visual<"sorter"> {
  const shape = r.pick(["row", "row", "vertical", "timeline"] as const);
  const count = shape === "vertical" ? r.int(2, MOST_UPRIGHT) : r.int(2, MOST);
  const legend: Legend = {};
  if (r.chance(0.6)) {
    const room = shape === "timeline" ? TIMELINE_LABEL_ROOM : Math.min(UPRIGHT_LABEL, (count * rowWidth(count) + (count - 1) * GAP) / 2 - 8);
    if (r.chance(0.8)) legend.startLabel = short(r, room, 12);
    if (r.chance(0.8)) legend.endLabel = short(r, room, 12);
    if (r.chance(0.3)) legend.startCap = r.pick(["arrow", "bar", "none"] as const);
    if (r.chance(0.3)) legend.endCap = r.pick(["arrow", "bar", "none"] as const);
    if (r.chance(0.3)) legend.position = r.pick(["above", "below"] as const);
  }
  const width = shape === "timeline" ? timelineWidth(count, legend) : shape === "vertical" ? UPRIGHT_WIDTH : rowWidth(count);
  return {
    kind: "sorter", ...titled(r),
    cards: Array.from({ length: count }, () => label(r, width)),
    ...(shape === "vertical" ? { layout: "vertical" as const } : {}),
    ...(shape === "timeline" ? { variant: "timeline" as const } : {}),
    ...(Object.keys(legend).length ? { legend } : {}),
  };
}

export function ordererCase(r: Random): Visual<"orderer"> {
  const layout = r.chance(0.3) ? "vertical" as const : undefined;
  const count = r.int(2, layout ? MOST_UPRIGHT : MOST);
  const cards = new Set<string>();
  while (cards.size < count) cards.add(label(r, ordererWidth(layout)));
  return { kind: "orderer", ...titled(r), cards: [...cards], ...(layout ? { layout } : {}) };
}

export function categorizerCase(r: Random): Visual<"categorizer"> {
  // Names that fit a box of three; distinct, as the contract asks.
  const names = ["pares", "impares", "primos", "otros", "grandes", "chicos", "Lunes"];
  const bins: string[] = [];
  const k = r.int(2, 3);
  while (bins.length < k) {
    const name = r.pick(names);
    if (!bins.includes(name)) bins.push(name);
  }
  return {
    kind: "categorizer", ...titled(r),
    cards: Array.from({ length: r.int(2, MOST) }, () => label(r, BIN_CARD)),
    bins,
    ...(r.chance(0.4) ? { shuffle: r.chance(0.5) } : {}),
  };
}

export function matcherCase(r: Random): Visual<"matcher"> {
  const n = r.int(2, MOST);
  const width = rowWidth(n);
  return {
    kind: "matcher", ...titled(r),
    left: Array.from({ length: n }, () => label(r, width)),
    right: Array.from({ length: n }, () => label(r, width)),
    ...(r.chance(0.6) ? { headings: [r.pick(["Fracción", "Número", "Animal"]), r.pick(["Decimal", "Nombre", "Casa"])] as [string, string] } : {}),
    ...(r.chance(0.4) ? { orderMatters: r.chance(0.5) } : {}),
  };
}

/** One random drawing of each arrange kind, for board-cases.ts's `drawings`. */
export const arrangeDrawings: Record<string, (r: Random) => Visual> = {
  categorizer: categorizerCase,
  matcher: matcherCase,
  orderer: ordererCase,
  sorter: sorterCase,
};
