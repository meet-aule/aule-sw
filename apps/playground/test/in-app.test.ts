// Inside the family app the page offers no web checkout and says nothing that
// sends people to pay on the web (web/src/in-app.ts).
import assert from "node:assert/strict";
import { test } from "node:test";

import { appFrom, hideWebOnly, openedFromApp } from "../web/src/in-app.ts";
import { limitKey, planLine } from "../web/src/steps.ts";

test("the app is the address's, else the cookie's, and only android or ios", () => {
  assert.equal(appFrom("?app=android", ""), "android");
  assert.equal(appFrom("?lang=en&app=ios", "aule_app=android"), "ios");
  assert.equal(appFrom("", "other=1; aule_app=ios"), "ios");
  assert.equal(appFrom("?app=desktop", "aule_app=web"), null);
  assert.equal(appFrom("?src=cesar", "aule_guardian=x"), null);
  assert.equal(appFrom(undefined, undefined), null);
  // No page here, as on a server: never the app's.
  assert.equal(openedFromApp(), null);
});

test("what only the web shows is hidden inside the app, and left alone on the web", () => {
  const marked = [{ hidden: false }, { hidden: false }];
  const querySelectorAll = (selector: string) => (selector === "[data-web-only]" ? marked : []);
  const page = (search: string, cookie: string) => {
    Object.assign(globalThis, { location: { search }, document: { cookie, querySelectorAll } });
  };
  try {
    page("", "");
    hideWebOnly();
    assert.deepEqual(marked.map((element) => element.hidden), [false, false]);
    page("?app=android", "");
    hideWebOnly();
    assert.deepEqual(marked.map((element) => element.hidden), [true, true]);
  } finally {
    Reflect.deleteProperty(globalThis, "location");
    Reflect.deleteProperty(globalThis, "document");
  }
});

test("inside the app an ended trial says what happened, without the web's price or «Pagos»", () => {
  const ended = { plan: "none", left: 0, tier: { price_cents: 5900, sessions_per_week: 3, minutes_per_month: null } };
  for (const [lang, web, app] of [
    ["es", /S\/59.*Abre «Pagos»/, "Tu prueba gratis terminó."],
    ["en", /S\/59.*Open “Billing”/, "Your free trial has ended."],
  ] as const) {
    assert.match(planLine(ended, lang, Date.now(), null).text, web);
    assert.deepEqual(planLine(ended, lang, Date.now(), "android"), { text: app, open: false });
  }
  // The card's free days: neither the card, nor its price, nor where to leave it.
  const tier = { price_cents: 6900, sessions_per_week: null, minutes_per_month: null };
  const days = { ends_at: "2027-01-06T17:00:00Z", allowed: null, left: null, tier };
  const now = Date.parse("2026-12-30T12:00:00Z");
  for (const plan of [
    { plan: "diagnosis", free_diagnosis: true, card_trial_days: 7, allowed: 0, left: 0, tier },
    { plan: "none", free_diagnosis: true, card_trial_days: null, allowed: 0, left: 0, tier },
    { plan: "none", free_diagnosis: true, card_trial_days: null, allowed: 0, left: 0, tier, renews: true },
    { plan: "card_trial", renews: true, ...days }, { plan: "card_trial", renews: false, ...days },
  ]) {
    for (const lang of ["es", "en"]) {
      const said = planLine(plan, lang, now, "android");
      assert.doesNotMatch(said.text, /S\/|\b69\b|tarjeta|\bcard\b|Pagos|Billing/, `${lang} ${plan.plan}`);
      assert.equal(said.open, planLine(plan, lang, now, null).open);
    }
  }
  assert.equal(planLine({ plan: "card_trial", renews: true, ...days }, "es", now, "ios").text, "Tus días gratis duran hasta el 6 de enero. Ese día empieza tu plan mensual.");
  assert.equal(planLine({ plan: "none", renews: true, tier }, "es", now, "ios").text, "Tu plan mensual todavía no está al día. Las sesiones esperan hasta que lo esté.");
  // What is not about buying reads the same in both.
  const free = { plan: "free", left: null, allowed: null, ends_at: null };
  assert.deepEqual(planLine(free, "es", Date.now(), "ios"), planLine(free, "es", Date.now(), null));
});

test("inside the app a refused session's words do not send the family to buy on the web", () => {
  assert.equal(limitKey("trial_used", null), "plan.limit_trial_used");
  assert.equal(limitKey("trial_used", "android"), "plan.limit_trial_used_app");
  assert.equal(limitKey("trial_over", "ios"), "plan.limit_trial_over_app");
  assert.equal(limitKey("card_needed", "android"), "plan.limit_card_needed_app");
  // The others say only how the plan's time works, in the app and on the web.
  for (const reason of ["week_used", "day_used", "free_today_full", "month_hours_used", "beta_pending"]) {
    assert.equal(limitKey(reason, "android"), `plan.limit_${reason}`);
  }
});
