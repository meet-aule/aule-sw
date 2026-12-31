// Corners of continuous curvature (FIGMA.md D99), in the browsers that draw them.
import type { Page } from "@playwright/test";

export const drawsCorners = (page: Page) => page.evaluate(() => CSS.supports("corner-shape", "superellipse(1.78)"));

/** A radius of the page's as this browser computes it: 1.6 times as long where the corner is continuous. */
export const radius = async (page: Page, px: number) => `${Math.round(px * ((await drawsCorners(page)) ? 1.6 : 1) * 100) / 100}px`;
