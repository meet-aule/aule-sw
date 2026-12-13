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

test("inside the app an ended trial says what happened, without the web's price or «Mi plan y mis pagos»", () => {
  const ended = { plan: "none", left: 0, tier: { price_cents: 5900, sessions_per_week: 3, minutes_per_month: null } };
  for (const [lang, web, app] of [
    ["es", /S\/59.*Mi plan y mis pagos/, "Tu prueba gratis terminó."],
    ["en", /S\/59.*My plan and payments/, "Your free trial has ended."],
  ] as const) {
    assert.match(planLine(ended, lang, Date.now(), null).text, web);
    assert.deepEqual(planLine(ended, lang, Date.now(), "android"), { text: app, open: false });
  }
  // What is not about buying reads the same in both.
  const free = { plan: "free", left: null, allowed: null, ends_at: null };
  assert.deepEqual(planLine(free, "es", Date.now(), "ios"), planLine(free, "es", Date.now(), null));
});

test("inside the app a refused session's words do not send the family to buy on the web", () => {
  assert.equal(limitKey("trial_used", null), "plan.limit_trial_used");
  assert.equal(limitKey("trial_used", "android"), "plan.limit_trial_used_app");
  assert.equal(limitKey("trial_over", "ios"), "plan.limit_trial_over_app");
  // The others say only how the plan's time works, in the app and on the web.
  for (const reason of ["week_used", "free_day_used", "month_hours_used", "beta_pending"]) {
    assert.equal(limitKey(reason, "android"), `plan.limit_${reason}`);
  }
});
