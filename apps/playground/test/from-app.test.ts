// A page the family app opens (?app=android or ?app=ios) is kept as one for a
// day by a cookie, and shows nothing of paying on the web: the stores do not
// let an app lead people to pay another way (src/from-app.ts).
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";

import { readSettings } from "../src/config.ts";
import { appNamed, withoutWebPayments } from "../src/from-app.ts";
import { createPlayground } from "../src/server.ts";
import { COMPLETE } from "./fixtures.ts";

let base = "";
let server: ReturnType<typeof createPlayground>;

before(async () => {
  server = createPlayground(readSettings({ ...COMPLETE, AULE_FREE_ACCESS: "0" }));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/playground`;
});
after(() => server.close());

const words = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

test("only the two apps are named; anything else is the web", () => {
  assert.equal(appNamed("android"), "android");
  assert.equal(appNamed("ios"), "ios");
  for (const other of ["", "Android", "web", "android ", null, undefined]) assert.equal(appNamed(other), null);
});

test("what is marked as paying on the web goes, and nothing else", () => {
  const page = "<p>a</p>\n<!-- web-payments -->\n<p>S/59</p>\n<!-- /web-payments -->\n<p>b</p><!-- web-payments --><a>pay</a><!-- /web-payments -->";
  assert.equal(withoutWebPayments(page), "<p>a</p>\n\n<p>b</p>");
});

test("a page opened by the app is kept as the app's for a day, and an asset or another value keeps nothing", async () => {
  for (const app of ["android", "ios"]) {
    const response = await fetch(`${base}/?app=${app}`);
    assert.equal(response.status, 200);
    await response.text();
    const cookie = response.headers.getSetCookie().find((line) => line.startsWith("aule_app="));
    assert.equal(cookie, `aule_app=${app}; Max-Age=86400; Path=/playground/; Secure; SameSite=Lax`);
  }
  for (const address of [`${base}/?app=desktop`, `${base}/`, `${base}/main.js?app=android`]) {
    const response = await fetch(address);
    assert.equal(response.status, 200, address);
    await response.text();
    assert.ok(!response.headers.getSetCookie().some((line) => line.startsWith("aule_app=")), address);
  }
});

test("the family guides say nothing of paying on the web inside the app, and all of it on the web", async () => {
  for (const [path, webOnly, kept] of [
    ["/guia", ["El precio y lo que incluye el plan", "Continuar a Mercado Pago", "abre «Pagos»"], ["Una sesión que termina antes de los dos minutos no cuenta", "escríbenos"]],
    ["/guide", ["The price and what the plan includes", "Continue to Mercado Pago", "open “Billing”"], ["A session that ends in under two minutes doesn't count", "contact us"]],
  ] as const) {
    const web = words(await (await fetch(base + path)).text());
    for (const text of [...webOnly, ...kept]) assert.ok(web.includes(text), `${path} on the web shows ${text}`);

    // Opened by the app, or later with the app's cookie.
    for (const request of [fetch(`${base}${path}?app=android`), fetch(base + path, { headers: { Cookie: "aule_app=ios" } })]) {
      const response = await request;
      assert.equal(response.headers.get("cache-control"), "no-store");
      const inApp = words(await response.text());
      for (const text of webOnly) assert.ok(!inApp.includes(text), `${path} in the app omits ${text}`);
      for (const text of kept) assert.ok(inApp.includes(text), `${path} in the app keeps ${text}`);
    }
  }
});
