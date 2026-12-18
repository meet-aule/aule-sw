// The bundled console, with synthetic data in both languages. The choice
// belongs to this page, not to an API call, a team member or a family.
import assert from "node:assert/strict";
import { test } from "node:test";

import { open } from "./dom.ts";

const familyId = "00000000-0000-4000-8000-000000000022";
const screens = [
  ["/", "", "Last 14 days"],
  ["/live", "Live", "Live"],
  ["/tutoring", "Tutoring", "Primary school session length"],
  ["/families", "Families", "Search by email or name"],
  ["/family", "Family", "This family does not exist."],
  ["/plans", "Plans", "New plan"],
  ["/orders", "Orders", "Device orders"],
  ["/passkeys", "Passkeys", "Your passkeys"],
  ["/signin", "Sign in", "Send code"],
];

// The React conversion (#540) left the original Spanish title alongside the one for each page.
test("all nine console pages offer English, including accessible labels and the way back to Spanish", async () => {
  for (const [address, title, words] of screens) {
    const page = await open(address, { search: "?lang=en" });
    const { document } = page.window;
    assert.equal(document.documentElement.lang, "en", address);
    assert.equal(document.head.querySelectorAll("title").length, 1, address);
    assert.equal(document.title, "Aule · Team console" + (title ? " · " + title : ""), address);
    assert.equal(document.querySelector("h1")!.textContent, "Team console");
    if (address === "/families") assert.equal(document.getElementById("q")!.getAttribute("aria-label"), words);
    else assert.ok(document.body.textContent.includes(words), words);
    const link = document.querySelector('header a[hreflang="es"]')!;
    assert.equal(link.textContent, "Español");
    assert.equal(link.getAttribute("href"), "?lang=es");
    assert.ok(page.asked.every(({ path }) => !path.includes("lang=")));
    const links = [...document.querySelectorAll("nav a")];
    if (address === "/signin") {
      assert.equal(links.length, 0);
      continue;
    }
    assert.equal(document.querySelector("nav")!.getAttribute("aria-label"), "Team navigation");
    assert.deepEqual(links.map((a) => a.textContent), ["Overview", "Live", "Tutoring", "Families", "Plans", "Orders", "Passkeys"]);
    assert.deepEqual(links.map((a) => a.getAttribute("href")), ["/", "/live", "/tutoring", "/families", "/plans", "/orders", "/passkeys"].map((path) => path + "?lang=en"));
    assert.equal(document.querySelector("nav [aria-current]")?.getAttribute("href"), address === "/family" ? undefined : address + "?lang=en");
    assert.equal(page.$("signout").textContent, "Sign out");
  }
});

test("the legacy pilot definitions separate each label from its explanation in both languages", async () => {
  for (const search of ["?lang=es", "?lang=en"]) {
    const { document } = (await open("/", { search })).window;
    const labels = [...document.querySelectorAll("#pilot li b")];
    assert.equal(labels.length, 7);
    const paying = labels.find(label => ["Con plan", "Plan access"].includes(label.textContent))!.parentElement!.textContent;
    assert.match(paying, /7 (días|days)/);
    assert.match(paying, /24 (horas|hours)/);
    assert.match(paying, search === "?lang=en" ? /paid plan or a complimentary plan/ : /plan pagado o recibió un plan de regalo/);
    for (const label of labels) {
      assert.ok(label.parentElement!.textContent.startsWith(label.textContent + " "), label.parentElement!.textContent);
    }
  }
});

test("Spanish stays the default and unsupported values never become a link", async () => {
  for (const search of ["", "?lang=es", "?lang=fr&next=//outside.invalid", "?lang=%3Cscript%3E"]) {
    const { document } = (await open("/signin", { search })).window;
    assert.equal(document.documentElement.lang, "es");
    assert.equal(document.querySelector("h1")!.textContent, "Panel del equipo");
    const link = document.querySelector('header a[hreflang="en"]')!;
    assert.equal(link.textContent, "English");
    assert.equal(link.getAttribute("href"), "?lang=en");
  }
});

test("only the applied filters or a validated family ID travel with the language", async () => {
  const family = { id: familyId, name: "Familia de prueba", standing: { plan: "trial" } };
  const page = await open("/families", {
    search: "?lang=en&status=trial&q=uno%26dos&next=//outside.invalid",
    answer: () => ({ status: 200, body: { families: [family], total: 1 } }),
  });
  const { document } = page.window;
  assert.equal(page.addresses.at(-1), "/families?q=uno%26dos&status=trial&lang=en");
  assert.equal(page.asked[0].path, "/api/families?q=uno%26dos&status=trial&limit=100");
  const switchTo = () => document.querySelector("header a[hreflang]")!.getAttribute("href");
  assert.equal(switchTo(), "?lang=es&q=uno%26dos&status=trial");
  const row = document.querySelector("tbody a")!;
  assert.equal(row.textContent, family.name);
  assert.equal(row.getAttribute("href"), `/family?id=${familyId}&lang=en`);
  assert.ok(document.querySelector("tbody")!.textContent.includes("Trial"));
  page.$("q").value = "tres";
  await page.$("filters").fire("submit");
  assert.equal(switchTo(), "?lang=es&q=tres&status=trial");
  const one = await open("/family", { search: `?lang=en&id=${familyId}&next=/orders` });
  assert.equal(one.window.document.querySelector("header a[hreflang]")!.getAttribute("href"), `?lang=es&id=${familyId}`);
  assert.ok(one.window.document.querySelector('main > p a[href="/families?lang=en"]'));
  const invalid = await open("/family", { search: "?id=../orders" });
  assert.equal(invalid.window.document.querySelector("header a[hreflang]")!.getAttribute("href"), "?lang=en");
});

test("sign-in, sign-out and session expiry use only their fixed English destinations", async () => {
  const search = "?lang=en&next=//outside.invalid";
  const entry = await open("/signin", {
    search,
    credentials: null,
    answer: (path) => path === "/api/signin/start" ? { status: 202, body: { sent: true } } : { status: 200, body: { signed_in: true } },
  });
  await entry.$("email-form").fire("submit");
  assert.equal(entry.$("message").textContent, "Enter a valid email address.");
  entry.$("email").value = "team@example.org";
  await entry.$("email-form").fire("submit");
  assert.equal(entry.$("code-form").hidden, false);
  assert.ok(entry.$("sent").textContent.includes("12-character code"));
  entry.$("code").value = "K7QF2MXP9RTA";
  await entry.$("code-form").fire("submit");
  assert.deepEqual(entry.moves, ["/?lang=en"]);
  assert.deepEqual(entry.asked.map(({ path }) => path), ["/api/signin/start", "/api/signin/verify"]);
  const page = await open("/orders", { search, answer: () => ({ status: 200, body: { orders: [] } }) });
  await page.$("signout").fire("click");
  assert.deepEqual(page.moves, ["/signin?lang=en"]);
  for (const status of [401, 403]) {
    const expired = await open("/orders", { search, answer: () => ({ status }) });
    assert.deepEqual(expired.moves, ["/signin?lang=en"]);
  }
});
