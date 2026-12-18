// What a family meets before signing in, in each browser of playwright.config.ts:
// the entry draws with no error, every module loads, LiveKit is there, the
// language changes, Aule's face is either defined or cleanly left out, and the code
// step says what the emailed code is.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

import { expect, test, type ConsoleMessage, type Page } from "@playwright/test";

// Load the same language module as the other specs in Playwright's shared process.
const { LANGUAGES } = createRequire(import.meta.url)("../../web/src/i18n.ts") as typeof import("../../web/src/i18n.ts");
const { en, es } = LANGUAGES;
const pub = new URL("../../public/", import.meta.url);

/** Every module the page loads: index.html's own, and all they import, followed from the files. */
function pageModules(): Set<string> {
  const html = readFileSync(new URL("index.html", pub), "utf8");
  const found = new Set<string>();
  const follow = (name: string) => {
    if (found.has(name)) return;
    found.add(name);
    // The server generates this data-only module. The browser must still load it.
    if (name === "teaching-content.js") return;
    const source = readFileSync(new URL(name, pub), "utf8");
    for (const [, imported] of source.matchAll(/^(?:import|export)\s[^;]*?from\s+"\.\/([\w/.-]+\.js)";/gms)) {
      follow(new URL(imported, new URL(name, "file:///")).pathname.slice(1));
    }
  };
  for (const [, src] of html.matchAll(/<script type="module" src="([\w/.-]+\.js)"><\/script>/g)) {
    // wobnimo.js is the package's bundle, served under that name; it imports nothing.
    if (src === "wobnimo.js") found.add(src);
    else follow(src);
  }
  return found;
}

type Seen = { errors: string[]; scripts: Map<string, number> };

/** Opens the entry, keeping every page error, console error and script answer. */
async function openEntry(page: Page, address = "./"): Promise<Seen> {
  const seen: Seen = { errors: [], scripts: new Map() };
  page.on("pageerror", (error) => seen.errors.push(`page error: ${error.message}`));
  page.on("console", (message: ConsoleMessage) => {
    if (message.type() === "error") seen.errors.push(`console: ${message.text()} (${message.location().url})`);
  });
  page.on("response", (response) => {
    const url = new URL(response.url());
    if (url.pathname.endsWith(".js")) seen.scripts.set(url.pathname.replace(/^\/playground\//, ""), response.status());
  });
  // With no platform the server offers no way to sign in, and the page shows no
  // entry (landing() in public/screens.js). This is what it says with the
  // emailed code switched on there, signed out.
  await page.route("**/api/account", (route) =>
    route.fulfill({ json: { google_client_id: null, providers: ["email"], signed_in: false } }),
  );
  await page.goto(address);
  // As long as the test may take, not the five seconds an expectation waits: the first page a
  // browser opens on the runner can take longer than that to draw (warm-up.ts).
  await page.locator('section[data-screen="p01"]').waitFor();
  return seen;
}

// The browser's own languages would pick English; the page starts in Spanish, as most families see it.
test.use({ locale: "es-PE" });

test("under a finger, each of the footer's links is a target of 44 px", async ({ page }) => {
  const seen = await openEntry(page);
  test.skip(!(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)), "a pointer, not a finger, here");
  const links = page.locator(".site-footer a");
  await expect(links).toHaveCount(4);
  const small = await links.evaluateAll((all) =>
    all.flatMap((link) => {
      const { width, height } = link.getBoundingClientRect();
      return width < 44 || height < 44 ? [`${link.textContent} ${Math.round(width)}×${Math.round(height)}`] : [];
    }),
  );
  expect(small).toEqual([]);
  expect(seen.errors).toEqual([]);
});

test("the entry draws in Spanish with no page error and no console error", async ({ page }) => {
  const seen = await openEntry(page);
  await expect(page.locator("#p01-title")).toHaveText("Entra a Aule");
  await expect(page.locator("html")).toHaveAttribute("lang", "es");
  await page.waitForLoadState("networkidle");
  expect(seen.errors).toEqual([]);
});

test("every module loads, and LiveKit's client is there", async ({ page }) => {
  const seen = await openEntry(page);
  await page.waitForLoadState("networkidle");
  const expected = [...pageModules(), "session-client.js"].sort();
  const answers = Object.fromEntries(expected.map((name) => [name, seen.scripts.get(name)]));
  expect(answers).toEqual(Object.fromEntries(expected.map((name) => [name, 200])));
  expect(await page.evaluate(() => typeof (window as unknown as { LivekitClient?: { Room?: unknown } }).LivekitClient?.Room)).toBe("function");
  expect(seen.errors).toEqual([]);
});

// Regression from #542: the first greeting kept the prerendered language until someone used the picker.
test("an English link greets the family in English on first load and reload", async ({ page }) => {
  async function expectEnglishEntry() {
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.locator("#p01-title")).toHaveText(en.entry.title);
    expect(Object.values(en.lines)).toContain(await page.locator("#entry-greeting").innerText());
  }
  await openEntry(page, "./?lang=en");
  await expectEnglishEntry();
  await page.reload();
  await expectEnglishEntry();
});

test("the language picker changes the page to English and back", async ({ page }) => {
  const seen = await openEntry(page);
  const picker = page.locator('section[data-screen="p01"] [data-language] details');
  await picker.locator("summary").click();
  await picker.locator('button[data-code="en"]').click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.locator("#p01-title")).toHaveText("Sign in to Aule");
  expect(Object.values(en.lines)).toContain(await page.locator("#entry-greeting").innerText());
  await expect(picker).not.toHaveAttribute("open", "");
  await picker.locator("summary").click();
  await picker.locator('button[data-code="es"]').click();
  await expect(page.locator("#p01-title")).toHaveText("Entra a Aule");
  expect(Object.values(es.lines)).toContain(await page.locator("#entry-greeting").innerText());
  expect(seen.errors).toEqual([]);
});

test("Aule's face is defined where WebGL2 draws it, and left out where it cannot", async ({ page }) => {
  const seen = await openEntry(page);
  // The page's own question (canDrawFaces in public/pixels.js), asked again here.
  const webgl2 = await page.evaluate(() => Boolean(document.createElement("canvas").getContext("webgl2")));
  if (webgl2) {
    await page.evaluate(() => customElements.whenDefined("wobnimo-mascot").then(() => true));
    await expect(page.locator("#entry-face")).toHaveJSProperty("tagName", "WOBNIMO-MASCOT");
  } else {
    await page.waitForLoadState("networkidle");
    expect(await page.locator("wobnimo-mascot").count()).toBe(0);
    await expect(page.locator("#entry-face")).toBeHidden();
  }
  expect(seen.errors).toEqual([]);
});

test("after «Enviarme un código», the code step says the code comes every time and is not a password (AUL-10)", async ({ page }) => {
  const seen = await openEntry(page);
  await page.route("**/api/signin/email/start", (route) => route.fulfill({ json: {} }));
  await page.locator("#email-address").fill("familia@example.test");
  await page.locator("#email-address").press("Enter");
  await expect(page.locator('section[data-screen="p03"]')).toBeVisible();
  await expect(page.locator("#code-every-time")).toBeVisible();
  await expect(page.locator("#code-every-time")).toHaveText(
    "Te enviamos un código cada vez que entras. No es una contraseña: no tienes que recordarlo ni crear una.",
  );
  expect(seen.errors).toEqual([]);
});

test("a formatted code is verified immediately and the new guardian can finish sign-in", async ({ page }) => {
  await openEntry(page, "./?lang=en");
  await expect(page.locator("#p01-title")).toHaveText("Sign in to Aule");
  const email = "guardian@example.test";
  await page.route("**/api/signin/email/start", (route) => route.fulfill({ json: {} }));
  const attempts: unknown[] = [];
  await page.route("**/api/signin/email/verify", (route) => {
    const body = route.request().postDataJSON();
    attempts.push(body);
    return body.name
      ? route.fulfill({ json: { signed_in: true, students: [] } })
      : route.fulfill({ status: 400, json: { error: "name_needed" } });
  });

  await page.locator("#email-address").fill(email);
  await page.locator("#email-address").press("Enter");
  await page.locator("#email-code").fill("123-456");
  const name = page.locator("#email-name");
  await expect(name).toBeFocused();
  await expect(page.locator("#email-code")).toHaveValue("123456");
  await name.fill("Alex");
  await name.press("Enter");
  await expect(page.locator('section[data-screen="p04"]')).toBeVisible();
  expect(attempts).toEqual([
    { email, code: "123456", language: "en" },
    { email, code: "123456", language: "en", name: "Alex" },
  ]);
  await expect(name).toHaveValue("");
});
