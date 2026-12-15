// The entry opened from a campaign's link (?src=, web/src/campaign.ts): the
// Figma's D01 over the same ways in (FIGMA.md D60). Without a link's code the
// entry is the one it always was.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

import { sourceCode } from "../src/signin.ts";
import { campaignFrom } from "../web/src/campaign.ts";
import en from "../web/src/words/en.ts";
import es from "../web/src/words/es.ts";

const html = await readFile(new URL("../public/index.html", import.meta.url), "utf8");
const { campaignEntry }: { campaignEntry(language: string): string } =
  await import(new URL("../.prerender/prerender.js", import.meta.url).href);

const STEPS = ["step_1", "step_2", "step_3", "step_4"] as const;

test("a campaign is a link's code as the server keeps one, and nothing else", () => {
  const codes = ["fb01", "wa-07", "a", "a".repeat(24), "a".repeat(25), "FB01", "1fb", "fb_01", "fb 01", "fb01/x", "", "-fb"];
  for (const code of codes) {
    assert.equal(campaignFrom(`?src=${encodeURIComponent(code)}`), sourceCode(code) !== null, code);
  }
  for (const search of [undefined, null, "", "?lang=en", "?source=fb01", "?src"]) assert.equal(campaignFrom(search), false, String(search));
  assert.equal(campaignFrom("?lang=en&src=fb01"), true);
});

test("from a campaign's link the entry is D01: eyebrow, title, help, how it goes, the same ways in, and that it is free", () => {
  for (const [language, words] of [["es", es], ["en", en]] as const) {
    const entry = campaignEntry(language);
    const at = (text: string) => {
      const found = entry.indexOf(text);
      assert.ok(found !== -1, `${language}: ${text}`);
      return found;
    };
    const order = [
      at(`data-i18n="campaign.eyebrow">${words.campaign.eyebrow}<`),
      at(`<h2 class="question-title" id="p01-title" tabindex="-1" data-i18n="campaign.title">${words.campaign.title}</h2>`),
      at(`<p class="question-help" data-i18n="campaign.help">${words.campaign.help}</p>`),
      at(`<h3 id="campaign-how" data-i18n="campaign.how">${words.campaign.how}</h3>`),
      ...STEPS.map((step) => at(`<li data-i18n="campaign.${step}">${words.campaign[step]}</li>`)),
      // The ways in are the entry's own, unchanged: Google's row and the email's form.
      at('class="provider google-row"'),
      at('id="email-start"'),
      at(`data-i18n="campaign.free">${words.campaign.free}</p>`),
    ];
    assert.deepEqual(order, [...order].sort((a, b) => a - b), `${language}: in D01's order`);
    // The list is named by its label, and its eyebrow is not the splash line's.
    assert.match(entry, /<section class="campaign-how" aria-labelledby="campaign-how">/);
    assert.ok(!entry.includes('data-i18n="lines.welcome"'), language);
    assert.ok(!entry.includes('data-i18n="entry.title"'), language);
  }
});

test("without a link's code the entry is the one it always was", () => {
  const entry = html.slice(html.indexOf('data-screen="p01"'), html.indexOf('data-screen="p03"'));
  assert.match(entry, /<p class="question-step" id="entry-greeting" data-i18n="lines\.welcome">Te damos la bienvenida<\/p>/);
  assert.match(entry, /<h2 class="question-title" id="p01-title" tabindex="-1" data-i18n="entry\.title">Entra a Aule<\/h2>/);
  assert.ok(!entry.includes("campaign"));
  for (const text of Object.values(es.campaign)) assert.ok(!html.includes(text), text);
});

test("the steps promise what the product does", () => {
  // The first summary names the topics to work on, and not why; and only in Spanish, so the English promises the summary.
  assert.ok(!/por qué/.test(es.campaign.step_4));
  assert.ok(!/topic/i.test(en.campaign.step_4));
  // No places are counted yet: the entry says it is free, and nothing about how many are left.
  for (const words of [es, en]) assert.ok(!/cupo|quedan|place|left/i.test(Object.values(words.campaign).join(" ")));
});
