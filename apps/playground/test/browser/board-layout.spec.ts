// The board's drawings measured in a real browser. The renderer sizes text by an
// estimate of each character's width (textWidth in web/src/visuals/design.ts), and
// test/board-properties.test.ts checks layouts with that estimate; here every
// text of invented drawings of every kind is measured with getBBox instead, and
// must stay on the board and clear of the others all the same. Inter, which the
// page ships, is measured rather than the machine's system font, so the result
// is the same on every machine; of the fonts tried it set digits widest
// (Liberation Sans, with Arial's widths, is narrower). Measured once, in Chromium.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

import { expect, test } from "@playwright/test";

import { drawings, mustPart, random, readable } from "../support/board-cases.ts";
import { MAPS } from "../support/maps.ts";

const { renderVisual } = createRequire(import.meta.url)("../../web/src/visuals.ts") as {
  renderVisual(visual: unknown, board?: unknown, language?: string): string;
};
// The drawings' own instance of the maps, which is not the one an import gives here.
(createRequire(import.meta.url)("../../web/src/visuals/maps.ts") as { setMaps: (maps: unknown) => void }).setMaps(MAPS);
const { TYPE } = createRequire(import.meta.url)("../../web/src/board-svg.ts") as { TYPE: { min: number; floor: number } };
const inter = readFileSync(new URL("../../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2", import.meta.url));

test.skip(({ browserName, isMobile }) => browserName !== "chromium" || isMobile, "measured once, in Chromium");

test("every kind of drawing keeps its measured text on the board, apart and readable", async ({ page }) => {
  const r = random(801);
  // Anything inside the contract never goes under the floor size; a board with
  // no more text than it holds never under the smallest readable size.
  const corpus = [[drawings, TYPE.floor], [readable, TYPE.min]].flatMap(([makers, least]) =>
    Object.entries(makers as typeof drawings).flatMap(([kind, make]) =>
      Array.from({ length: 30 }, (_, i) => {
        const visual = make(r);
        return { kind, visual, least: least as number, svg: renderVisual(visual, undefined, i % 2 ? "en" : "es") };
      })));
  await page.setContent(
    `<style>@font-face { font-family: Inter; font-weight: 100 900; src: url(data:font/woff2;base64,${inter.toString("base64")}) format("woff2"); }` +
    "svg { display: block; width: 800px; height: 480px; } svg text { font-family: Inter; }</style>" +
    corpus.map((c) => c.svg).join(""),
  );
  await page.evaluate(() => document.fonts.ready);
  const drawn = await page.evaluate(() =>
    [...document.querySelectorAll("body > svg")].map((svg) =>
      [...svg.querySelectorAll("text")].map((t) => {
        const box = t.getBBox();
        return {
          value: t.textContent ?? "", left: box.x, right: box.x + box.width,
          y: Number(t.getAttribute("y")), size: Number(t.getAttribute("font-size")), weight: t.getAttribute("font-weight"),
          title: t.classList.contains("board-title"),
        };
      })));
  expect(drawn.length).toBe(corpus.length);
  // getBBox's height is the font's whole line, taller than any glyph, so the
  // height is a sans-serif's capitals above the baseline and descenders below,
  // as in the estimate; the width is the browser's.
  const problems: string[] = [];
  drawn.forEach((texts, i) => {
    const { kind, visual, least } = corpus[i];
    const apart = mustPart(visual);
    const boxes = texts.map((t) => ({ ...t, top: t.y - 0.72 * t.size, bottom: t.y + 0.2 * t.size }));
    for (const b of boxes) {
      if (b.left < -1 || b.right > 801 || b.top < -1 || b.bottom > 481) problems.push(`${kind} ${JSON.stringify(visual)}: "${b.value}" leaves the board`);
      if (!(b.size >= least)) problems.push(`${kind} ${JSON.stringify(visual)}: "${b.value}" is drawn at ${b.size}, under ${least}`);
    }
    boxes.forEach((a, j) => {
      for (const b of boxes.slice(j + 1)) {
        const wide = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const high = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (apart(a, b) && wide > 1 && high > 1) problems.push(`${kind} ${JSON.stringify(visual)}: "${a.value}" overlaps "${b.value}" by ${wide.toFixed(1)}`);
      }
    });
  });
  expect(problems).toEqual([]);
});
