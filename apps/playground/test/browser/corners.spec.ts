// Corners of continuous curvature (FIGMA.md D99) on the session's screen, the one with most shapes:
// a circle and a capsule stay what they are, and the board's sheet follows its frame. What a rule may
// write is page.test.ts's; whether its radius makes a capsule depends on the box, so it is seen here.
// Once, in Chromium, which draws them. The room, the account and the words are invented.
import { expect, test } from "@playwright/test";

import { capture } from "./captures.ts";
import { drawsCorners, radius } from "./corners.ts";
import { session } from "./live-session.ts";

test.skip(({ browserName, isMobile }) => browserName !== "chromium" || isMobile, "once, in Chromium");
test.describe.configure({ timeout: 90_000 });

for (const [width, height] of [[390, 844], [1440, 900]] as const) {
  test(`at ${width} × ${height} only a corner with a straight edge beside it is continuous`, async ({ page }, info) => {
    await session(page, { width, height });
    expect(await drawsCorners(page)).toBe(true);
    await page.evaluate(() => window.standIn.offers({ options: ["Rojo", "Azul", "Verde", "Rosa"] }));
    await expect(page.locator("#transcript .choice-option")).toHaveCount(4);

    const shapes = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("body *")].flatMap((element) => {
      const style = getComputedStyle(element);
      const { offsetWidth: w, offsetHeight: h } = element;
      const [a, b, c, d] = ["top-left", "top-right", "bottom-right", "bottom-left"].map((corner) => parseFloat(style.getPropertyValue(`border-${corner}-radius`)));
      if (!w || !h || a + b + c + d === 0) return [];
      // The round radii the design names: on every side they leave a straight stretch, or it is a capsule.
      const straight = Math.min(w - (a + b) / 1.6, h - (b + c) / 1.6, w - (c + d) / 1.6, h - (d + a) / 1.6);
      return [{ what: element.id || element.className, round: ["round", "superellipse(1)"].includes(style.getPropertyValue("corner-shape")), straight }];
    }));
    expect(shapes.filter(({ round, straight }) => !round && straight < 1)).toEqual([]);
    expect(shapes.filter(({ round }) => !round).length).toBeGreaterThan(8);

    for (const kept of ["#type", "#type-send"]) await expect(page.locator(kept)).toHaveCSS("corner-shape", /^(round|superellipse\(1\))$/);
    // The frame's corner is its thickness more than the drawing's, whatever the design makes that thickness.
    const frame = await page.locator("#whiteboard").evaluate((board) => parseFloat(getComputedStyle(board).getPropertyValue("--frame")));
    expect(frame).toBeGreaterThan(0);
    for (const [part, px] of [["#whiteboard", frame + 8], [".work", 9], ["#tools-tab", 12], ["#transcript .choice-option >> nth=0", 14]] as const) {
      await expect(page.locator(part)).toHaveCSS("corner-shape", "superellipse(1.78)");
      await expect(page.locator(part)).toHaveCSS("border-top-left-radius", await radius(page, px));
    }
    await capture(page, info, `corners-session-${width}`);
  });
}
