// The browser tests open their pages through test/browser/playwright.ts, which works around a fault of WebKit
// that leaves a page unopened now and then (https://bugs.webkit.org/show_bug.cgi?id=327297). It goes with it.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

const tests = new URL("browser/", import.meta.url);

/** The ways past playwright.ts: Playwright's own `test`, and a context or a page asked of the browser itself. */
const PAST = [
  /import\s*\{[^}]*\btest\b[^}]*\}\s*from\s*["'](?:@playwright\/test|playwright\/test)["']/,
  /\bbrowser\s*\.\s*new(?:Context|Page)\s*\(/,
];
const past = (source: string) => PAST.some((way) => way.test(source));

test("every browser test opens its pages through test/browser/playwright.ts", () => {
  const files = readdirSync(tests).filter((name) => name.endsWith(".ts") && name !== "playwright.ts");
  assert.ok(files.length > 30);
  assert.deepEqual(
    files.filter((name) => past(readFileSync(new URL(name, tests), "utf8"))),
    [],
    "take `test` from ./playwright.ts, and a context of the test's own from its newContext(browser, options)",
  );
});

test("a test that goes past it is found, and its types are not", () => {
  assert.ok(past('import { expect, test, type Page } from "@playwright/test";'));
  assert.ok(past('import {\n  expect,\n  test as base,\n} from "@playwright/test";'));
  assert.ok(past("const context = await browser.newContext({ hasTouch: true });"));
  assert.ok(past("const page = await browser.newPage();"));
  assert.ok(!past('import type { Page, TestInfo } from "@playwright/test";'));
  assert.ok(!past('import { expect, type Page } from "@playwright/test";'));
  assert.ok(!past("const page = await (await newContext(browser)).newPage();"));
});
