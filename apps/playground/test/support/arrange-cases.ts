// Invented cards to arrange, from the seeded generator of board-cases.ts:
// every one inside what the contract and the agent accept, so each label fits
// its card at the smallest readable size as both visuals/arrange.ts and
// apps/agent/src/aule_agent/arrange.py measure it. The words are made up.
import { createRequire } from "node:module";

import type { Legend, Visual } from "../../web/src/board-types.ts";
import type * as Arrange from "../../web/src/visuals/arrange.ts";
import type * as Design from "../../web/src/visuals/design.ts";

import type { Random } from "./board-cases.ts";

// Required, not imported: Playwright's loader cannot import the page's modules
// (board-layout.spec.ts, which uses these cases, requires them the same way).
const require = createRequire(import.meta.url);
const {
  BIN_CARD, fits, GAP, MOST, MOST_UPRIGHT, ordererWidth, rowWidth, TIMELINE_LABEL_ROOM, timelineWidth, UPRIGHT_LABEL, UPRIGHT_WIDTH,
} = require("../../web/src/visuals/arrange.ts") as typeof Arrange;
const { textWidth, TYPE } = require("../../web/src/visuals/design.ts") as typeof Design;

const WORDS = [
  "1/2", "3/4", "12", "0.5", "7", "100", "x", "+", "=", "×", "pares", "gato", "Lunes", "Ñandú", "agua",
  "suma", "resta", "primero", "luego", "fin", "2/10", "15 kg", "3 m", "Árbol", "sol", "uno", "dos",
];

/** A label of a few invented words, cut until it fits a card `width` wide. */
function label(r: Random, width: number) {
  let text = Array.from({ length: r.int(1, 4) }, () => r.pick(WORDS)).join(" ").slice(0, 24).trim() || "x";
  while (!fits(text, width)) text = text.split(" ").slice(0, -1).join(" ") || text.slice(0, Math.max(1, text.length - 1));
  return text;
}

/** A one-line label no wider than `room` at the size a legend or a heading is drawn. */
function short(r: Random, room: number) {
  let text = r.pick(WORDS);
  while (text.length > 1 && textWidth(text, TYPE.label) > room) text = text.slice(0, -1).trim();
  return text;
}

const titled = (r: Random) => (r.chance(0.5) ? { title: r.pick(["Ordena", "¿Qué va primero?", "Une cada par", "Clasifica los números"]) } : {});

export function sorterCase(r: Random): Visual<"sorter"> {
  const shape = r.pick(["row", "row", "vertical", "timeline"] as const);
  const count = shape === "vertical" ? r.int(2, MOST_UPRIGHT) : r.int(2, MOST);
  const legend: Legend = {};
  if (r.chance(0.6)) {
    const room = shape === "timeline" ? TIMELINE_LABEL_ROOM : shape === "vertical" ? UPRIGHT_LABEL : (count * rowWidth(count) + (count - 1) * GAP) / 2 - 8;
    if (r.chance(0.8)) legend.startLabel = short(r, room);
    if (r.chance(0.8)) legend.endLabel = short(r, room);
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

/**
 * One random drawing of each arrange kind, for board-cases.ts's `drawings` and
 * `readable`: the agent takes no label that does not fit at the smallest
 * readable size, so every case is a readable one.
 */
export const arrangeDrawings = {
  categorizer: categorizerCase,
  matcher: matcherCase,
  orderer: ordererCase,
  sorter: sorterCase,
} satisfies Record<string, (r: Random) => Visual>;
