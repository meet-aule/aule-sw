// The page as files: what it looks like is checked in a browser, but what it
// must never do again (an Andean layer, a font from elsewhere, a log line, a
// module cycle, motion for those who asked for less) is checked here.
import assert from "node:assert/strict";
import { functionsSource, pageScript } from "./support/page-code.ts";
import { readdir, readFile } from "node:fs/promises";
import { posix, sep } from "node:path";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

import { testWindow } from "./support/dom.ts";

import { SPEECH_URL } from "../web/src/contracts/family-words.ts";
import es from "../web/src/words/es.ts";
import en from "../web/src/words/en.ts";
import { createSignIn } from "../web/src/signin.ts";
import { SCREENS } from "../web/src/steps.ts";

const pub = new URL("../public/", import.meta.url);
const files = await readdir(pub);
const read = (name: string) => readFile(new URL(name, pub), "utf8");
const html = await read("index.html");
const css = await read("style.css");
const guides = { es: await read("guia.html"), en: await read("guide.html") };
// The page's own scripts as written, in web/src/, its TypeScript and Preact among them: the build bundles them into public/.
const src = new URL("../web/src/", import.meta.url);
const ownScripts = (await readdir(src, { recursive: true }))
  .filter((name) => /\.(js|ts|tsx)$/.test(name) && !name.endsWith(".d.ts"))
  .map((name) => name.split(sep).join("/"));
const scripts = Object.fromEntries(await Promise.all(ownScripts.map(async (name) => [name, await pageScript(name)] as const)));

/** The body of every block that starts with `opening`, braces and all. */
function blocks(text: string, opening: string) {
  const found = [];
  for (let at = text.indexOf(opening); at !== -1; at = text.indexOf(opening, at + 1)) {
    const start = text.indexOf("{", at);
    let depth = 0;
    for (let i = start; i < text.length; i++) {
      if (text[i] === "{") depth += 1;
      if (text[i] === "}" && --depth === 0) {
        found.push(text.slice(start + 1, i));
        break;
      }
    }
  }
  return found;
}

test("the Andean layer is gone, and the favicon and touch icons stay", () => {
  for (const gone of ["wall.png", "motifs.png", "dancers.png", "manta.png", "frame.png"]) {
    assert.ok(!files.includes(gone), `${gone} is deleted`);
    assert.ok(!html.includes(gone) && !css.includes(gone), `${gone} is named nowhere`);
  }
  for (const trace of ["border-image", "--iron", "--parchment", ".dancers", "@keyframes jig", "signin-mascot"]) {
    assert.ok(!css.includes(trace), trace);
  }
  // The pixel art stays on the mascot, the family's sketches and Goya. Keep a second mascot out of the lobby (AUL-59).
  assert.equal(css.split("pixelated").length - 1, 3);
  assert.match(css, /\.farewell-painting \{[^}]*image-rendering: pixelated;[^}]*goya-gallina-ciega\.webp/);
  assert.match(css, /\.student-sketch,\s*\.student-add canvas \{[^}]*image-rendering: pixelated;[^}]*filter: url\(#flat\);/);
  assert.doesNotMatch(css, /#a05-title::after|cuy-read\.png/);
  assert.match(css, /\.face-box\.pixels > wobnimo-mascot \{[^}]*image-rendering: pixelated;/);
  assert.ok(!/class="dancers"|signin-tabs|signin-mascot/.test(html));
  assert.match(html, /<link rel="icon" href="icon\.svg"/);
  assert.match(html, /<link rel="apple-touch-icon" href="apple-touch-icon\.png"/);
  assert.match(html, /<link rel="manifest" href="manifest\.webmanifest"/);
  for (const icon of ["icon.svg", "apple-touch-icon.png", "icon-192.png", "icon-512.png", "icon-maskable-512.png"]) {
    assert.ok(files.includes(icon), icon);
  }
});

test("a shared link to the page shows a short card with the site's image", () => {
  const card = (property: string) => html.match(new RegExp(`<meta property="og:${property}" content="([^"]*)"[^>]*/>`))?.[1];
  // Crawlers run no script: they read the page's own language, and language.js rewrites the card as it does the description.
  assert.equal(card("title"), es.page.title);
  assert.equal(card("description"), es.page.card);
  assert.equal(card("image"), es.page.card_image);
  for (const [property, key] of [["title", "title"], ["description", "card"], ["image", "card_image"], ["image:alt", "card_image_alt"]]) {
    assert.match(html, new RegExp(`<meta property="og:${property}" content="[^"]*" data-i18n-attr="content:page\\.${key}" />`), property);
  }
  assert.match(en.page.card_image, /-en-v\d+\.png$/);
  // Few words: a card in a group's feed is read at a glance.
  assert.ok((card("description") ?? "").split(" ").length <= 8, card("description"));
  // Crawlers need an absolute address, and the image is 1200 by 630, as the card draws it.
  assert.match(card("image") ?? "", /^https:\/\/meetaule\.com\/img\/og-brand-es-v\d+\.png$/);
  assert.equal(card("image:width"), "1200");
  assert.equal(card("image:height"), "630");
  assert.ok(card("image:alt"));
  assert.match(html, /<meta name="twitter:card" content="summary_large_image" \/>/);
});

test("the page's fonts are its own: Source Serif 4 from fonts/, nothing from elsewhere", async () => {
  const urls = [...css.matchAll(/url\(\s*["']?([^"')]+)/g)].map(([, url]) => url);
  assert.ok(urls.length > 0);
  for (const url of urls) assert.ok(url.startsWith("data:") || url.startsWith("#") || /^[\w./-]+$/.test(url), url);
  const faces = blocks(css, "@font-face");
  const face = (family: string, file: string) => faces.some((body) => body.includes(`font-family: "${family}"`) && body.includes(`url("fonts/${file}")`));
  assert.ok(face("Source Serif 4", "serif.woff2"));
  assert.ok(face("Source Serif 4", "serif-italic.woff2"));
  // The digits of the session's clock on one column, drawn for this page (D90, scripts/pixel-font.py).
  assert.ok(face("Aule Pixel", "aule-pixel.woff2"));
  // The brand site's handwriting, for the sign-in's eyebrow: the file and its licence are the page's own.
  assert.ok(face("Caveat", "caveat-semibold-latin.woff2"));
  assert.ok((await readdir(new URL("fonts/", pub))).includes("OFL-caveat.txt"));
  assert.doesNotMatch(html + css, /fonts\.googleapis|fonts\.gstatic|fonts\.bunny/);
  // One typeface for titles, text and the board (D81).
  assert.match(css, /--serif: "Source Serif 4"/);
  assert.doesNotMatch(css, /"Inter"|--sans/);
});

test("every radius says its corner's shape with it: continuous and 1.6 times as long, or round (D99)", async () => {
  // Source check kept: a browser draws the shape without the longer radius, or the reverse, with no error, and
  // only the newest draw either. The page an email opens has its own styles and none of the theme (Unsubscribe).
  const sheets = (await readdir(src, { recursive: true })).filter((name) => name.endsWith(".css") && !name.endsWith("Unsubscribe.module.css"));
  const scaled = /calc\((?:[\d.]+px|\(var\(--[\w-]+\) \+ [\d.]+px\)) \* var\(--corner\)\)|var\(--[\w-]*radius[\w-]*\)/g;
  const zero = (value: string) => /^[\s0]*$/.test(value);
  let read = 0;
  for (const sheet of sheets) {
    const text = (await readFile(new URL(sheet, src), "utf8")).replace(/\/\*[\s\S]*?\*\//g, "");
    for (const [, value] of text.matchAll(/--[\w-]*radius[\w-]*:\s*([^;}]+)/g)) assert.ok(zero(value.replace(scaled, "")), `${sheet}: a token of ${value}`);
    for (const [, body] of text.matchAll(/\{([^{}]*)\}/g)) {
      const said = (property: string) => [...body.matchAll(new RegExp(`(?:^|[;\\s])${property}:\\s*([^;]+)`, "g"))].map(([, value]) => value.trim());
      for (const radius of said("border-(?:[a-z-]+-)?radius")) {
        read += 1;
        if (zero(radius)) continue;
        const where = `${sheet}: border-radius: ${radius}`;
        const [shape] = said("corner-shape");
        if (radius === "inherit") assert.equal(shape, "inherit", where);
        // A circle, a capsule or a thin bar keeps its shape, and its radius as it is.
        else if (shape === "round") assert.doesNotMatch(radius, /var\(--(?:corner|[\w-]*radius)/, where);
        else {
          assert.equal(shape, "var(--corner-shape)", `${where} goes with corner-shape: var(--corner-shape), or round`);
          assert.ok(zero(radius.replace(scaled, "")), `${where} is a token, or calc(…px * var(--corner))`);
        }
      }
    }
  }
  assert.ok(read > 100, `${read} radii read`);
  // Without corner-shape nothing changes: the radius is itself and the corner round.
  assert.match(css, /--corner: 1;\s*--corner-shape: round;/);
  const [supported] = blocks(css, "@supports (corner-shape: superellipse(1.78))");
  const [, reach, bend] = supported.match(/--corner: ([\d.]+);\s*--corner-shape: superellipse\(([\d.]+)\);/) ?? [];
  // Its middle is where the round corner's is: the curve is longer, and the corner no sharper.
  const middle = (length: number, k: number) => length * (1 - 0.5 ** (1 / 2 ** k));
  assert.ok(Math.abs(middle(Number(reach), Number(bend)) - middle(1, 1)) < 0.001);
});

test("motion stops for those who ask for less: the screens change without moving", () => {
  const reduced = blocks(css, "@media (prefers-reduced-motion: reduce)").join("\n");
  assert.match(reduced, /\.screen\.arrive/);
  assert.match(reduced, /\.screen\.return/);
  assert.match(reduced, /animation: none/);
  assert.match(reduced, /\.orb/, "the tutor's dot stays still too, as before");
  // A05's bar and the talk button's change without easing.
  for (const [selector, what] of [
    [/\.level span/, "transition: none"],
    [/\.talk-level span/, "transition: none"],
  ] as const) {
    const rule = [...reduced.matchAll(/([^{}]+)\{([^{}]*)\}/g)].find(([, found]) => selector.test(found));
    assert.ok(rule, String(selector));
    assert.match(rule[2], new RegExp(what), String(selector));
  }
});

test("the page's scripts log nothing", () => {
  // Source check kept: a child's words and name are never logged (AGENTS.md), and a log line could come from any branch of any script.
  for (const [name, text] of Object.entries(scripts)) assert.doesNotMatch(text, /\bconsole\./, name);
});

test("no inline script and no style attribute in the page, so the policy stays strict", () => {
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/);
  assert.doesNotMatch(html, /\sstyle="/);
  assert.doesNotMatch(html, /\son[a-z]+="/, "no inline handlers");
  const loaded = [...html.matchAll(/<script[^>]*\bsrc="([^"]+)"/g)].map(([, src]) => src);
  // The page's own script (web/src/main.tsx), then LiveKit's client, which the session's script reads when
  // main.tsx loads it. The language comes first there, and the face's engine after the session's script
  // (face.test.ts).
  assert.deepEqual(loaded, ["main.js", "session-client.js"]);
});

test("the page's own modules import each other without a cycle, and only i18n.js reads the words", () => {
  // Source check kept: the import graph is parsed from the import lines, not the code's wording. A cycle or a
  // missing module stops the page loading in the browser with no build step to catch it; which module imports
  // which otherwise is the code's own business.
  const graph = Object.fromEntries(
    Object.entries(scripts).map(([name, source]) => {
      const imports = [...source.matchAll(/\b(?:from|import)\s+["'](\.\.?\/[^"'\s]+\.(?:js|ts|tsx))["']/g)];
      return [name, imports.map(([, path]) => posix.join(posix.dirname(name), path))];
    }),
  );
  // The server's fingerprinted teaching module exports only the package data.
  // The HTTP asset test checks that the module is served with the page.
  graph["teaching-content.js"] = [];
  // The page's words: one file a language, which i18n.js alone reads; whoever says a word asks it.
  assert.deepEqual(graph["words/es.ts"], []);
  assert.deepEqual(graph["words/en.ts"], []);
  assert.deepEqual(graph["i18n.ts"], ["words/es.ts", "words/en.ts"]);
  for (const [name, deps] of Object.entries(graph)) {
    if (name !== "i18n.ts") assert.ok(!deps.some((dep) => dep.startsWith("words/")), `${name} asks i18n.js for its words`);
  }
  // Which language shows is settled by the page's first script, before any other loads: it leans on the words
  // alone, and on the list of the screens Preact draws, whose words it leaves to Preact.
  assert.deepEqual(graph["language.ts"], ["i18n.ts", "preact-roots.ts"]);
  assert.deepEqual(graph["preact-roots.ts"], []);
  // And none, followed through, comes back to itself.
  const visiting = new Set<string>();
  const done = new Set<string>();
  const walk = (name: string, path: string[]) => {
    assert.ok(!visiting.has(name), `a cycle: ${[...path, name].join(" → ")}`);
    if (done.has(name)) return;
    visiting.add(name);
    assert.ok(Object.hasOwn(graph, name), `missing module: ${[...path, name].join(" → ")}`);
    for (const dep of graph[name]) walk(dep, [...path, name]);
    visiting.delete(name);
    done.add(name);
  };
  for (const name of Object.keys(graph)) walk(name, []);
});

test("storage is limited to sign-in, language, a public activity, a signed-out registration in this tab and the signature a student drew", () => {
  // The only draft allowed in storage is a registration before sign-in (FIGMA.md D34).
  // Storage can be reached from any script and
  // any branch, so where it is reached, and how many writes there are, is bounded here.
  for (const [name, text] of Object.entries(scripts)) {
    if (!["signin-page.ts", "language.ts", "practice-intent.ts", "child-draft.ts", "signature.ts"].includes(name)) assert.doesNotMatch(text, /localStorage|sessionStorage/, name);
  }
  // A public activity, for this tab only (practice-intent.test.ts runs what it keeps).
  const practice = scripts["practice-intent.ts"];
  assert.doesNotMatch(practice, /localStorage|document\.cookie/);
  assert.equal((practice.match(/\.setItem\(/g) ?? []).length, 1);
  // Signed-out registration: this tab's storage, one key read, written and erased in one place each, and sent
  // nowhere (child-draft.test.ts runs what it keeps).
  const draft = scripts["child-draft.ts"];
  assert.doesNotMatch(draft, /localStorage|document\.cookie|fetch\(|sendBeacon/);
  for (const use of [/\.getItem\(/g, /\.setItem\(/g, /\.removeItem\(/g]) assert.equal(draft.match(use)?.length, 1, String(use));
  for (const use of [".getItem(KEY)", ".setItem(KEY, ", ".removeItem(KEY)"]) assert.ok(draft.includes(use), use);
  // A student's signature (D95): this browser's alone, one key read, written and erased in one place each, and
  // sent nowhere (signature.test.ts runs what it keeps and when it goes).
  const signature = scripts["signature.ts"];
  assert.doesNotMatch(signature, /sessionStorage|document\.cookie|fetch\(|sendBeacon|call\(/);
  for (const use of [/\.getItem\(/g, /\.setItem\(/g, /\.removeItem\(/g]) assert.equal(signature.match(use)?.length, 1, String(use));
  for (const use of [".getItem(KEY)", ".setItem(KEY, ", ".removeItem(KEY)"]) assert.ok(signature.includes(use), use);
  // The language a person chose is the one other thing kept, under a key of its own, and never removed
  // or sent. Nothing about who they are goes with it.
  const picker = scripts["language.ts"];
  assert.equal(picker.match(/\.getItem\(/g)?.length, 1);
  assert.equal(picker.match(/\.setItem\(/g)?.length, 1);
  assert.ok(picker.includes('"aule.language"'));
  assert.doesNotMatch(picker, /sessionStorage|fetch\(|sendBeacon|document\.cookie|removeItem/);
  // Sign-in keeps one thing through one helper of each kind; no identity is persisted (signin-page.ts, where the
  // sign-in meets the page).
  const signin = scripts["signin-page.ts"];
  assert.doesNotMatch(signin, /sessionStorage|document\.cookie/);
  for (const use of [/\.getItem\(/g, /\.setItem\(/g, /\.removeItem\(/g]) assert.equal(signin.match(use)?.length, 1, String(use));
});

test("Google's sign-in script is fetched only where a guardian signs in, never on signed-in family or student screens", () => {
  // Source check kept: no request to a third party from a child's screens. Which screen fetches a script
  // cannot be seen without a browser signed in as a family, so the one place that fetches it is bounded here.
  // Not preloaded and not loaded by the page: a student's session never asks Google for anything.
  assert.doesNotMatch(html, /accounts\.google\.com|gsi\/client/);
  for (const [name, text] of Object.entries(scripts)) {
    if (name !== "screens/Entry/google.ts") assert.doesNotMatch(text, /accounts\.google\.com/, name);
  }
  const google = scripts["screens/Entry/google.ts"];
  // One function fetches it, and nothing at the top of the module does.
  assert.equal(google.match(/\bloadGoogleScript\(\)/g)?.length, 2, "its definition and one call");
  assert.match(blocks(google, "export function needGoogle()")[0], /\bloadGoogleScript\(\)/);
  // The shared entry is now the sign-in screen (Entry.tsx), which asks for it as it shows, and nothing else does (D42).
  const asked = (text: string) => (text.match(/\bneedGoogle\(\)/g) ?? []).length;
  const entry = scripts["screens/Entry/Entry.tsx"];
  assert.equal(asked(blocks(entry, 'useOnShow("p01"')[0]), 1);
  for (const [name, text] of Object.entries(scripts)) {
    if (name !== "screens/Entry/google.ts") assert.equal(asked(text), name === "screens/Entry/Entry.tsx" ? 1 : 0, name);
  }
  // And it does nothing for a family that is already signed in.
  assert.match(blocks(google, "export function needGoogle()")[0], /\.signed_in\b/);
});

/** Every innermost rule of a stylesheet: [what comes before its brace, its body]. */
const rules = (text: string) => [...text.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => [selector.trim(), body]);

test("what is kept about a child is the parent's to choose: asked on a screen of its own after «Autorizo», nothing chosen for them (D5, D61)", () => {
  const box = (id: string) => html.match(new RegExp(`<input[^>]*id="${id}"[^>]*>`))?.[0] ?? "";
  // Remembering between sessions and the written conversation start unticked in the editor: consent
  // is the parent's own act (Ley 29733, DS 016-2024-JUS), never one made for them.
  for (const id of ["student-remembers", "student-transcripts", "student-improve", "keep-improve"]) {
    assert.match(box(id), /type="checkbox"/, id);
    assert.doesNotMatch(box(id), /\bchecked\b/, `${id} is not ticked by default`);
  }
  // P04 holds the parent's own consent alone, never ticked for them.
  const p04 = html.slice(html.indexOf('id="consent-form"'), html.indexOf('id="consent-ok"'));
  assert.equal(p04.match(/type="checkbox"/g)?.length, 1);
  assert.match(p04, /id="consent-providers"[\s\S]*Estados Unidos[\s\S]*href="https:\/\/meetaule\.com\/legal\/privacy"/);
  assert.match(box("consent"), /type="checkbox"/, "P04's box");
  assert.doesNotMatch(box("consent"), /\bchecked\b/, "P04's box is not ticked by default");
  // The optional step from #622 has one primary action, without choosing either answer for the parent.
  const keep = html.slice(html.indexOf('data-screen="p04-keep"'), html.indexOf('data-screen="family-about"'));
  assert.ok(html.indexOf('data-screen="p04"') < html.indexOf('data-screen="p04-keep"'));
  assert.equal(keep.match(/type="checkbox"/g)?.length, 1, "only the one on improving Aule");
  assert.doesNotMatch(keep, /aria-pressed|aria-checked/);
  const answers = [...keep.matchAll(/<button type="button" class="([^"]+)" id="(keep-yes|keep-no)"/g)].map(([, kind, id]) => [id, kind]);
  assert.deepEqual(answers, [["keep-yes", "primary"], ["keep-no", "secondary"]]);
  assert.match(keep, /href="https:\/\/meetaule\.com\/legal\/privacy"/);
  // The editor shows the existing choice. The onboarding is exercised in browser/consent.spec.ts.
  assert.match(scripts["students.ts"], /\$\("student-remembers"\)\.checked = student\.remembers === true/);
});

test("a field's error is announced as it shows, also when the form is sent from the field itself", () => {
  const errors = [...html.matchAll(/<p class="field-error"[^>]*>/g)].map(([tag]) => tag);
  assert.ok(errors.length >= 3);
  for (const tag of errors) assert.match(tag, /role="alert"/, tag);
});

test("focus on paper is a solid copper outline, which forced colours keep", () => {
  assert.match(css, /--focus: #9a5b2e;/, "solid: at 40 % the ring is 1.73:1 on the paper");
  for (const [selector, body] of rules(css)) {
    if (selector.includes(":focus-visible")) assert.doesNotMatch(body, /outline: none/, selector);
  }
  assert.doesNotMatch(css, /box-shadow: 0 0 0 3px/, "no ring drawn as a shadow");
});

test("A04 · Detalles' day keeps the notebook focus ring on its calendar button, where the field is only :focus-within", () => {
  const ring = rules(css).find(([selector]) => selector.includes('.activity-fields input[type="date"]:focus-within'));
  assert.ok(ring, "the date field has a :focus-within ring");
  assert.match(ring[1], /outline: 3px solid var\(--focus\)/);
});

test("a toggle that is off is drawn as a control, not as a disabled button", () => {
  for (const [selector, body] of rules(css)) {
    if (selector.includes('[aria-pressed="false"]')) assert.doesNotMatch(body, /dashed/, selector);
  }
  assert.match(css, /\.compact:disabled \{\s*border-style: dashed;/);
});

test("A05 ignores taps for longer than the other student screens, so a late tap cannot start a session", () => {
  // Source check kept: a child's session must not start from a tap meant for the screen before. The wait
  // is applied inside the document's pointer handling, so its value is read rather than its wording.
  const settle = runInNewContext(`(${scripts["screens.ts"].match(/\nconst SETTLE_MS = ([^;]*);/)?.[1]})`)?.a05;
  assert.ok(settle >= 1000, `A05 waits ${settle} ms`);
});

test("a control reached by Tab is scrolled clear of the cookie notice", () => {
  const [, root] = rules(css).find(([selector]) => selector.endsWith("html")) ?? [];
  assert.match(root ?? "", /scroll-padding-bottom: var\(--notice-room\)/);
});

/** The body of `function name(…)` in a script, past its parameters, which may hold braces of their own. */
function bodyOf(text: string, name: string) {
  const start = text.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `function ${name}`);
  let i = text.indexOf("(", start);
  for (let depth = 0; i < text.length; i++) {
    if (text[i] === "(") depth += 1;
    else if (text[i] === ")" && --depth === 0) break;
  }
  return blocks(text.slice(i), "{")[0];
}

// A session started from an A05 reached past A04 is asked its purpose first, and a resumed one is not:
// page-behaviour.test.ts runs startSession, resumeSession and home.js purposeAsked.

test("a session's words go with it when it ends and on signing out", () => {
  // Source check kept: a child's words never outlive the session in the page. What forgetWords empties,
  // and signing out calling it, are run in page-behaviour.test.ts; teardown(), which every ending passes
  // through, holds the whole room and is read here for the one call that matters.
  const app = scripts["app.ts"];
  assert.match(bodyOf(app, "teardown"), /\bforgetWords\(\)/);
  // Signing out forgets what A04 · Detalles held too (its subject is the child's default one).
  const [reset] = blocks(scripts["screens/ActivityDetails/ActivityDetails.tsx"], "useFamilyReset(() =>");
  for (const field of ['select("")', 'type("")', 'setDue("")', "setChosen(null)"]) assert.ok(reset.includes(field), field);
  // An answer or a message still on its way when the session ends is not written back after it.
  const [answer] = blocks(app, '$("answer").addEventListener("submit"');
  const answerGuard = answer.search(/if \(id !== sessionId\) return/);
  assert.ok(answerGuard !== -1 && answerGuard < answer.indexOf('$("transcript").append('));
  const typed = bodyOf(app, "sendTyped");
  const typedGuard = typed.search(/if \(sending !== room\) return/);
  assert.ok(typedGuard !== -1 && typedGuard < typed.indexOf('$("transcript").append('));
});

test("A05's web-only state names itself to a screen reader: its status line is in the tree before its words, and its title takes the focus again", () => {
  const note = html.match(/<p[^>]*\bid="recovery-note"[^>]*>/)?.[0] ?? "";
  assert.match(note, /role="status"/);
  assert.doesNotMatch(note, /\bhidden\b/, "never hidden, only empty");
  const [, empty] = rules(css).find(([selector]) => selector.endsWith("#recovery-note:empty")) ?? [];
  assert.match(empty ?? "", /position: absolute;/, "empty, it takes no room");
  assert.doesNotMatch(empty ?? "", /display: none|visibility: hidden/, "and stays in the tree");
  // The title taking the focus again once the state is drawn is run in page-behaviour.test.ts (offerRecovery).
});

test("the family guide is a page of its own, in Spanish and in English, with the same parts and links", () => {
  const ids = (page: string) => [...page.matchAll(/<section id="([^"]+)"/g)].map(([, id]) => id);
  assert.deepEqual(ids(guides.es), ["entrar", "prueba", "sesion", "plan", "seguir", "privacidad"]);
  assert.equal(ids(guides.en).length, ids(guides.es).length);
  // The site's Spanish pages are at its root and the English ones under /en.
  const root: Record<string, string> = { es: "https://meetaule.com/", en: "https://meetaule.com/en/" };
  const links = (page: string, lang: string) => [...page.matchAll(/href="([^"]+)"/g)]
    .map(([, href]) => href.replace(`?lang=${lang}`, ""))
    .map((href) => href.replace(root.en, root.es))
    .filter((href) => !/^(guia|guide)$/.test(href));
  assert.deepEqual(links(guides.en, "en"), links(guides.es, "es"), "the same links, in the same order");
  for (const [lang, page] of Object.entries(guides)) {
    assert.match(page, new RegExp(`<html lang="${lang}"`), lang);
    assert.ok(page.includes(`href="resources?lang=${lang}"`), "the activity library opens in this guide's language");
    assert.match(page, /<link rel="stylesheet" href="style\.css" \/>/, lang);
    // Nothing the policy would refuse: no script at all, no style attribute, no handler.
    assert.doesNotMatch(page, /<script\b/, lang);
    assert.doesNotMatch(page, /\sstyle="|\son[a-z]+="/, lang);
    assert.match(page, /href="https:\/\/meetaule\.com\/legal\/privacy"/, `${lang} links the privacy policy`);
    for (const path of ["pricing", "legal/terms"]) assert.ok(page.includes(`href="${root[lang]}${path}"`), `${lang} leads to ${path} in its own language`);
    assert.ok(!page.includes(`href="${root[lang === "es" ? "en" : "es"]}pricing"`), `${lang} never leads to the other language's prices`);
    const afterTrial = page.match(/<section id="(?:seguir|continue)"[\s\S]*?<\/section>/)?.[0] ?? "";
    assert.match(afterTrial, /href="mailto:support@meetaule\.com"/, lang);
    assert.ok(page.includes(`class="primary" href="./?lang=${lang}"`), `${lang} leads into Aule`);
    assert.equal(page.split(`href="./?lang=${lang}"`).length - 1, 2, "both ways into Aule keep the guide's language");
  }
  assert.match(guides.es, /href="guide" hreflang="en"/);
  assert.match(guides.en, /href="guia" hreflang="es"/);
});

test("every «…» a guide quotes is the page's own words, and the English guide marks them as Spanish", () => {
  // A guide that sends parents to a button the page no longer has (C00's «Soy padre de familia»,
  // retired on 24 Nov) fails here.
  const page = [html, ...Object.values(scripts)].join("\n");
  for (const [lang, guide] of Object.entries(guides)) {
    const visible = guide.replace(/<!--[\s\S]*?-->/g, "");
    const quoted = [...visible.matchAll(/«([^«»]+)»/g)].map(([, words]) => words);
    assert.ok(quoted.length >= 5, lang);
    for (const words of quoted) assert.ok(page.includes(words), `${lang}: «${words}» is on the page`);
  }
  assert.ok(guides.es.includes("«Ver resúmenes»") && guides.en.includes('<span lang="es">«Ver resúmenes»</span>'));
  const english = guides.en.replace(/<!--[\s\S]*?-->/g, "").replace(/<span lang="es">«[^«»]+»<\/span>/g, "");
  assert.doesNotMatch(english, /«/, "each Spanish quote of the English guide is marked lang=es");
  // The browser asks for the camera only when it is turned on (D12).
  assert.doesNotMatch(guides.es, /permiso para usar el micrófono y la cámara/);
  assert.doesNotMatch(guides.en, /asks to use the microphone and the camera/);
});

test("the guides and the documentation name the session's controls as the screen has them", () => {
  // They sent a family to «ese botón rojo», to «Terminar» alone, to «Tómale foto a tu cuaderno o
  // libro» and to arrows under the board: controls the session's screen has not shown since D58.
  // Their words were still among the page's, so the test above could not tell.
  for (const guide of Object.values(guides)) assert.doesNotMatch(guide, /botón rojo|red button/);
  for (const [guide, words] of [[guides.es, es], [guides.en, es]] as const) {
    for (const key of ["talk_hold", "tools", "tool_exit", "end_session"] as const) assert.ok(guide.includes(`«${words.first[key]}»`), key);
  }
  const quoted = { es: (label: string) => `«${label}»`, en: (label: string) => `“${label}”` };
  for (const [lang, words] of [["es", es], ["en", en]] as const) {
    const says = (sentence: string, keys: readonly (keyof typeof es.first)[]) => {
      for (const key of keys) assert.ok(sentence.includes(quoted[lang](words.first[key])), `${lang} ${key}: ${sentence}`);
    };
    says(words.docs.talk, ["talk_hold"]);
    says(words.docs.board_review, ["tools", "tool_replay", "tool_expand", "tool_print"]);
    says(words.docs.photo, ["tools", "cam_label", "camera_send", "camera_cancel"]);
    assert.ok(!words.docs.photo.includes(words.first.show_work), `${lang}: the photo is taken from the tools`);
    // The lobby's steps since D61, the box to type in and its link, and the family's own steps.
    says(words.docs.start, ["a05_title", "mic_title", "mic_activate"]);
    says(words.docs.type, ["type_placeholder", "chat_latest"]);
    assert.ok(words.docs.sign_in.includes(quoted[lang](words.consent.ok)), `${lang} consent.ok: ${words.docs.sign_in}`);
    for (const label of [words.nav.home, words.summary.see_summaries]) assert.ok(words.docs.read_summary.includes(quoted[lang](label)), `${lang} ${label}`);
  }
  // A family's screens say «alumno»; the help says it too.
  assert.doesNotMatch(JSON.stringify(es.docs), /estudiante/);
});

test("the guide sends to the pricing page for the plan, and says the child's needs", () => {
  const text = (page: string) => page.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  const es = text(guides.es);
  for (const words of [
    "El plan Aule",
    "El precio y lo que incluye el plan están en meetaule.com/pricing",
    "Puede haber un máximo de sesiones al día por familia",
    "En «Cuenta», abre «Pagos» para ver tus opciones",
    "Si aparece «Continuar a Mercado Pago»",
    "un lugar tranquilo",
    "Los audífonos son opcionales",
  ]) {
    assert.ok(es.includes(words), words);
  }
  const en = text(guides.en);
  for (const words of [
    "The Aule plan",
    "The price and what the plan includes are at meetaule.com/en/pricing",
    "There may be a daily limit on the number of sessions your family can start",
    "Under “Account”, open “Billing” to see your options",
    "If you see “Continue to Mercado Pago”",
    "a quiet place",
    "Headphones are optional",
  ]) {
    assert.ok(en.includes(words), words);
  }
  // Privacy says what Aule itself does with the audio and the video; the
  // services it uses are the policy's to describe, so nothing absolute.
  assert.ok(es.includes("y no guarda el audio ni el video de la sesión"));
  assert.ok(en.includes("and doesn't store the session's audio or video"));
  assert.doesNotMatch(es + en, /nunca se guarda|never stored|are never/);
  // Privacy in two sentences, with the policy linked from the second.
  for (const [lang, page] of Object.entries(guides)) {
    const privacy = page.match(/<section id="(?:privacidad|privacy)"[\s\S]*?<p>([\s\S]*?)<\/p>/)?.[1] ?? "";
    assert.equal(text(privacy).trim().split(/[.;:]\s+(?=[A-ZÁÉÍÓÚ])/).length, 2, lang);
    assert.match(privacy, /legal\/privacy/, lang);
  }
});

// The price and the quotas are data: the tiers' and the team's (the platform's plan_tiers and family_limits).
// A number written in a text is one more place to change, and the one that gets forgotten.
test("no guide and no word of the page writes a price or a number of sessions", () => {
  const literal = /S\/\s?\d|\b(?:\d+|dos|tres|cuatro|cinco|two|three|four|five)[ -](?:free )?(?:sesi[oó]n|session)/i;
  for (const wrong of ["S/69 al mes", "S/ 59.00", "4 sesiones gratis", "the four-session limit", "3 free sessions"]) assert.match(wrong, literal);
  for (const [language, page] of Object.entries(guides)) assert.doesNotMatch(page.replace(/<[^>]+>/g, " "), literal, language);
  const lines = (value: unknown): string[] => (typeof value === "string" ? [value] : value && typeof value === "object" ? Object.values(value).flatMap(lines) : []);
  for (const words of [es, en]) for (const line of lines(words)) assert.doesNotMatch(line, literal);
});

test("a full service is said in calm words; a used day is said as the plan's limits are, with no charge implied", () => {
  // That a full service stays on the lobby, and that a plan's reason is said in the plan's words, is run in
  // page-behaviour.test.ts (startSession, startError); lobby-entry.test.ts frees the buttons for a retry.
  // Its words: what is so, and when to try again, in one calm sentence a language (session-messages.test.ts holds every such line to that).
  assert.equal(es.recovery.service_full, "Aule está lleno en este momento; prueba otra vez en unos minutos.");
  assert.equal(en.recovery.service_full, "Aule is full right now; try again in a few minutes.");
  for (const words of [es, en]) assert.notEqual(words.recovery.service_full, words.recovery.failed);

  // A family's day used up, on its trial or with a plan: one of the plan's reasons, said by the same rule as the others.
  assert.equal(es.plan.limit_day_used, "Hoy tu familia ya usó todas sus sesiones. Aule los espera mañana.");
  assert.equal(en.plan.limit_day_used, "Your family has used all of today's sessions. Aule will be here tomorrow.");
  for (const [language, words] of [["es", es], ["en", en]] as const) {
    const line = words.plan.limit_day_used;
    // Kind, for a parent, and nothing that reads as a bill: no price, plan, trial or payment, and no number of sessions.
    assert.doesNotMatch(line, /S\/|\d|plan|prueba|trial|pag|pay|cobr|charg|suscri|subscri|[!¡]/i, language);
    assert.match(line, language === "es" ? /mañana/ : /tomorrow/, language);
    // The home's own line for free access promises what stays true with a cap a day: that it costs nothing.
    assert.doesNotMatch(words.plan.free, /sin límite|unlimited|ilimitad|\d/i, language);
    assert.match(words.plan.free, language === "es" ? /no tienen costo/ : /cost nothing/, language);
  }
});

test("Aule's free minutes of the day used up is said as the plan's limits are: what happened and when to come back", () => {
  // The platform's AULE_UNPAID_MINUTES_PER_DAY, every family's without a plan together, so it is not said as the family's own day.
  assert.equal(es.plan.limit_free_today_full, "Por hoy ya no quedan sesiones gratis. Aule los espera mañana.");
  assert.equal(en.plan.limit_free_today_full, "There are no free sessions left today. Aule will be here tomorrow.");
  for (const [language, words] of [["es", es], ["en", en]] as const) {
    const line = words.plan.limit_free_today_full;
    // Calm, and nothing that reads as a bill: no price, plan or payment, and no number.
    assert.doesNotMatch(line, /S\/|\d|plan|pag|pay|cobr|charg|suscri|subscri|[!¡]/i, language);
    assert.match(line, language === "es" ? /mañana/ : /tomorrow/, language);
    assert.notEqual(line, words.plan.limit_day_used, language);
  }
});

test("the page's words for an ended trial and a used week are the plan's, and the cookie notice names the link's cookie", () => {
  for (const words of [es, en]) {
    // Name both steps so a family can find billing after the payment link leaves the sidebar.
    const plan = words.plan;
    for (const line of [plan.over, plan.over_diagnosis, plan.charge_waiting, plan.limit_trial_used, plan.limit_trial_over, plan.limit_card_needed]) {
      assert.ok(line.includes(words.nav.account) && line.includes(words.nav.billing), line);
    }
    assert.ok(words.billing.unavailable.includes(words.docs.families));
    assert.ok(words.billing.unavailable.includes(words.home.docs));
  }
  assert.match(es.plan.limit_week_used, /^Ya usaste las sesiones del plan Aule de estos 7 días\./);
  for (const words of [es, en]) assert.doesNotMatch(Object.values(words.plan).join(" "), /Suscríbete|suscribirte|por semana|[Ss]ubscri|per week/);
  const notice = html.match(/<div id="cookies"[\s\S]*?<\/div>/)?.[0] ?? "";
  const said = notice.replace(/<!--[\s\S]*?-->/g, "").replace(/\s+/g, " ");
  // Only the necessary ones, which is why «Entendido» is the one answer (the policy rests storage
  // without consent on «estrictamente necesario»). What each one is for is in the policy's own section.
  assert.match(said, /Solo usamos cookies necesarias\./);
  assert.match(notice, /<a href="https:\/\/meetaule\.com\/legal\/privacy#cookies" data-i18n="cookies\.policy">Política de cookies<\/a>/);
  // In English it promises the same, no more and no less.
  assert.equal(en.cookies.text, "We only use necessary cookies.");
  // The notice never named the sign-in providers, and since D46 the entry does not either.
  assert.doesNotMatch(said, /Google|GitHub|Facebook|Apple/);
  assert.doesNotMatch(html, /usan sus propias cookies|ways-note/);
});

test("the cookie notice is a slim bar along the bottom edge on a phone and a short screen, and a card from 481 px", () => {
  // A short screen (a phone on its side, 800 × 480) gets the bar too: under the card's inset the
  // footer's first line showed, cut by the bottom of the screen.
  const phone = blocks(css, "@media (max-width: 480px), (max-height: 600px)").join("\n");
  const [, bar] = rules(phone).find(([selector]) => selector === ".cookie-notice") ?? [];
  assert.ok(bar, "a phone's rule for the notice");
  for (const declaration of ["bottom: 0;", "left: 0;", "right: 0;", "border-radius: 0;", "flex-wrap: nowrap;", "border-width: 1.5px 0 0;"]) {
    assert.ok(bar.includes(declaration), declaration);
  }
  assert.match(bar, /padding: 8px 10px calc\(8px \+ env\(safe-area-inset-bottom\)\);/);
  // «Entendido» keeps its 44 px (D21); the words take what is left beside it.
  const [, words] = rules(phone).find(([selector]) => selector === ".cookie-notice p") ?? [];
  assert.match(words ?? "", /min-width: 0;/);
  assert.doesNotMatch(phone, /min-height/);
  // From 481 px, the card: the rule at the top level of the sheet.
  const card = css.match(/(?:^|}|\*\/)\s*\.cookie-notice \{([^}]*)\}/)?.[1] ?? "";
  assert.match(card, /max-width: 880px;/);
  assert.match(card, /border-radius: var\(--radius\);/);
  // Not drawn on a student's screen, and the room it takes is measured: from just above its top
  // edge down, the card's inset included, so the footer after a paper screen starts behind it
  // instead of across its edge (the old card's fixed 32 px left the phone's bar cutting a line).
  assert.match(css, /html\[data-surface="ink"\] \.cookie-notice \{\s*display: none;/);
  // How the room is measured is run in page-behaviour.test.ts (signin.js noticeRoom).
});

test("A05 asks for the microphone alone and has no camera; a session never turns the camera on as it joins (D12, D61)", () => {
  // Source check kept: a child's camera is never turned on or sent without the child's own press (D12, D31).
  // camera-aim.test.ts runs «Mostrar mi tarea» and «Listo»; that nothing else anywhere in app.js turns the
  // camera on or publishes it can only be bounded over the whole file.
  const app = scripts["app.ts"];
  const asks = [...app.matchAll(/getUserMedia\(\{([\s\S]*?)\}\)/g)].map(([, constraints]) => constraints);
  assert.equal(asks.length, 2, "A05's microphone and a session's own where A05 left none; the session's camera goes through LiveKit");
  const microphone = bodyOf(app, "askMicrophone");
  assert.match(microphone, /getUserMedia\(\{\s*audio:/);
  assert.doesNotMatch(microphone, /video/);
  // A session asks for a microphone of its own only where A05 left it none, and never for a camera.
  const sessions = bodyOf(app, "ensureMicrophone");
  assert.match(sessions, /getUserMedia\(\{ audio: MICROPHONE \}\)/);
  assert.doesNotMatch(sessions, /video|Camera/);
  // A fresh session asks from the activation click. lobby-steps.spec.ts counts requests in each browser.
  assert.doesNotMatch(bodyOf(app, "openLobby"), /getUserMedia|askMicrophone/);
  assert.match(app, /\$\("mic-activate"\)\.addEventListener\("click", askForMicrophone\)/);
  assert.match(bodyOf(app, "enterLobbyStep"), /if \(step === "ready"\) askForMicrophone\(\);/);
  // The microphone starts on, and A05 has no camera of its own: no button, no preview.
  const wanted = app.match(/\nconst wanted = ([^;]*);/)?.[1];
  assert.ok(wanted, "what A05 starts with");
  assert.deepEqual({ ...runInNewContext(`(${wanted})`) }, { mic: true });
  const a05 = html.slice(html.indexOf('data-screen="a05"'), html.indexOf('<section class="screen" data-screen="session"'));
  assert.doesNotMatch(a05, /lobby-cam|<video|videocam/);
  // The camera goes on only where the child asks for it: «Mostrar mi tarea» (aimCamera) and,
  // with a tutor that takes no pictures, the session's «Cámara». Nothing else turns it on:
  // not join(), nor the tutor coming in or saying how it works, since the tutor says it takes
  // pictures only at the end of its start-up (apps/agent worker.py), and until then every
  // tutor looks like one that takes none (the review of 24 Nov saw the camera sent then).
  // «Mostrar mi tarea» asks for a camera of this device only; «Listo» (showWork) publishes
  // that same one and asks for no other (D31).
  const turnsOn = (text: string) =>
    [...text.matchAll(/setCameraEnabled\(([^)]*)\)/g)].filter(([, on]) => on.trim() !== "false").length +
    (text.match(/\bcreateLocalVideoTrack\(/g) ?? []).length;
  const [toggle] = blocks(app, '$("cam").addEventListener("click"');
  assert.equal(turnsOn(bodyOf(app, "aimCamera")), 1, "«Mostrar mi tarea»");
  assert.equal(turnsOn(toggle), 1, "the session's «Cámara»");
  assert.equal(turnsOn(app), 2, "and nowhere else");
  for (const name of ["join", "watchTutor", "usePhotos", "tutorArrived", "showCamera", "showWork", "stopAiming"]) {
    assert.equal(turnsOn(bodyOf(app, name)), 0, name);
  }
  // Only «Listo» publishes a picture, and what it publishes is the camera the child pointed. The
  // one other publication is the session's microphone, closed until the talk button is held.
  assert.equal((app.match(/\.publishTrack\(/g) ?? []).length, 2);
  assert.match(bodyOf(app, "showWork"), /\.publishTrack\(/);
  assert.match(sessions, /\.publishTrack\(track, \{ source: Track\.Source\.Microphone \}\);\s*await publication\.mute\(\);/);
  assert.match(sessions, /track\.enabled = false;[\s\S]*\.publishTrack\(/, "closed before it is published");
  assert.doesNotMatch(bodyOf(app, "aimCamera"), /publishTrack|setCameraEnabled/);
  // A press turns it on, and only a press: «Cámara» (the session's button, which the tools press)
  // and, with a tutor that reads homework, the camera among the ways to take its photo (D59),
  // which homework-photo.ts calls only from that button's own click.
  assert.equal((app.match(/\baimCamera\(\)/g) ?? []).length, 3, "its definition, the click and the photo's «Cámara»");
  assert.match(app, /aim: \(\) => \{\s*aimCamera\(\);\s*\}/);
  const photo = scripts["homework-photo.ts"];
  assert.equal((photo.match(/\bpage\.aim\(\)/g) ?? []).length, 1);
  assert.match(photo, /\$\("photo-here"\)\.addEventListener\("click", \(\) => \{[^}]*page\.aim\(\);/);
  // While this device's camera starts, «Cámara» does not open the ways again over it.
  assert.match(app, /if \(photos\) return homeworkReady && !aiming \? homework\.open\(\) : aimCamera\(\);/);
});

test("a family's voice is never recorded and goes only to the speech provider, and what a family answers is never kept on the device", () => {
  // Source check kept: a capture or speech API on a hidden path could leak private answers.
  for (const [name, source] of Object.entries(scripts)) {
    assert.doesNotMatch(source, /SpeechRecognition|speechSynthesis|SpeechSynthesisUtterance|api\/student\/interview/, name);
    assert.doesNotMatch(source, /MediaRecorder/, name);
    if (/^(interview|question-voice|family-recorder)\.|^screens\/FamilyQuestions\//.test(name)) {
      assert.doesNotMatch(source, /localStorage|sessionStorage|indexedDB|sendBeacon|publishData/, name);
      if (name !== "family-recorder.ts") assert.doesNotMatch(source, /WebSocket/, name);
    }
  }
  // The one connection of the family's voice goes to the students' speech provider, and nowhere else.
  assert.deepEqual(scripts["family-recorder.ts"].match(/new WebSocket\([^)]*\)/g), ["new WebSocket(`${SPEECH_URL}/v3/ws?${query}`)"]);
  assert.equal(SPEECH_URL, "wss://streaming.assemblyai.com");
});

test("the child's microphone check stays on the device, without recording, recognition or playback", () => {
  // Source check kept: the child's voice never reaches the speakers and never leaves A05. Web Audio's graph
  // and the absence of a request cannot be observed in Node, and a stray connection could be written anywhere.
  const app = scripts["app.ts"];
  assert.doesNotMatch(app, /speechSynthesis|SpeechSynthesisUtterance|SpeechRecognition|MediaRecorder|interview-audio|VoiceQuestion/);
  const meter = bodyOf(app, "startMeter");
  assert.match(meter, /\.connect\(analyser\)/);
  assert.doesNotMatch(meter, /destination|connect\(context/, "the analyser goes nowhere");
  // Only the join chime's synth reaches the speakers.
  assert.equal(app.match(/\.destination\b/g)?.length, 1);
  assert.match(bodyOf(app, "readySounds"), /sounds\.destination/);
  // What runs on A05 sends nothing: no request, no message, no data.
  for (const name of ["askMicrophone", "onLobbyLevel", "showCheck", "startMeter", "showPreview", "openLobby"]) {
    assert.doesNotMatch(bodyOf(app, name), /fetch\(|sendText|performRpc|publishData|sendBeacon|WebSocket/, name);
  }
});

test("a microphone A05 cannot use is said in a status line, and its talk button cannot be pressed (Pendiente 260:716, D66)", () => {
  // The status line is in the tree before its words: never hidden, only empty.
  const status = html.match(/<p[^>]*\bid="check-status"[^>]*>/)?.[0] ?? "";
  assert.match(status, /role="status"/);
  assert.doesNotMatch(status, /\bhidden\b/);
  assert.match(html, /<wobnimo-mascot id="check-face"[^>]*aria-hidden="true"/);
  // The practice's button is the session's talk bar, its level along its foot, held by the space bar too; it
  // starts unpressable, until the microphone answers. page-behaviour.test.ts runs showPreview and the check;
  // lobby-entry.test.ts runs a denied microphone through to typing; first-steps.test.ts holds the words.
  const talk = html.match(/<button[^>]*id="lobby-talk"[\s\S]*?<\/button>/)?.[0] ?? "";
  assert.match(talk, /class="talk"/);
  assert.match(talk, /aria-pressed="false"/);
  assert.match(talk, /aria-keyshortcuts="Space"/);
  assert.match(talk, /\bdisabled\b/);
  assert.match(talk, /<span class="talk-level" aria-hidden="true"><span id="lobby-level"><\/span><\/span>/);
  assert.match(css, /\.talk:disabled \{\s*background: var\(--line\);/);
  // The check's line takes the teaching line's place, right above the bar, while it has one (D66).
  assert.match(html, /<div class="lobby-say"><p class="check-status" id="check-status" role="status"><\/p><p class="ink-text lobby-teach" id="lobby-teach"><\/p><\/div>/);
  assert.ok(html.indexOf('id="check-status"') < html.indexOf('id="lobby-talk"'), "above the bar");
  assert.match(css, /\.check-status:not\(:empty\) \+ \.lobby-teach \{\s*visibility: hidden;/);
  assert.match(html, /id="join-status"[^>]*role="status"/);
});

test("the talk bar keeps its label next to its level and its coach is a status in the board's notice", () => {
  const talk = html.match(/<button[^>]*id="talk"[\s\S]*?<\/button>/)?.[0] ?? "";
  // The microphone, then the words (AUL-9, D58).
  assert.match(talk, /<span class="icon" data-icon="mic" aria-hidden="true"><\/span><span id="talk-label">Mantén pulsado para hablar<\/span>/);
  assert.match(talk, /<span class="talk-level" aria-hidden="true"><span id="talk-bar"><\/span><\/span>/);
  const coach = html.match(/<p[^>]*\bid="talk-coach"[^>]*>/)?.[0] ?? "";
  assert.match(coach, /role="status"/);
  assert.doesNotMatch(coach, /\bhidden\b/, "never hidden, only empty");
  // One wide bar under the board, in a row of the screen's own that nothing scrolls, at every
  // width (D58): a growing conversation or a tall exercise never pushes it out of reach (#152),
  // so nothing needs to be fixed over the page. With an open microphone its switch is in its place.
  const actions = html.slice(html.indexOf('<div class="session-actions">'), html.indexOf('<div class="talking">'));
  assert.doesNotMatch(actions, /id="talk-coach"/);
  assert.match(actions, /id="talk"[\s\S]+id="mic"/);
  assert.ok(html.indexOf('id="talk"') < html.indexOf('class="session-chat"'));
  const media = [...css.matchAll(/@media ([^{]+)\{((?:[^{}]*\{[^{}]*\})+)\s*\}/g)].map(([, query, body]) => [query.trim(), body]);
  assert.deepEqual(media.filter(([, body]) => /\.talk(-coach)?\b[^{]*\{[^}]*position: fixed/.test(body)).map(([query]) => query), []);
  const [, bar] = rules(css).find(([found]) => found === ".talk") ?? [];
  assert.match(bar ?? "", /width: 100%;/);
  // Its height is the screen's own measure: 64 px on a phone, 56 px on two columns and on a short phone.
  assert.match(bar ?? "", /min-height: var\(--bar\);/);
  const [, screen] = rules(css).find(([found]) => found === '.screen[data-screen="session"]') ?? [];
  assert.match(screen ?? "", /--bar: 64px;/);
  // In ink with the paper's cream for its words; held, copper; when it cannot be pressed, the line's
  // grey with quiet words. No red, which is for what went wrong, and nothing bursts from it (D58).
  assert.match(bar ?? "", /background: var\(--ink\);\s*color: var\(--bg\);/);
  const look = (selector: string) => rules(css).find(([found]) => found === selector)?.[1] ?? "";
  assert.match(look('.talk[aria-pressed="true"]'), /^\s*background: var\(--copper\);\s*$/);
  assert.match(look(".talk:disabled"), /^\s*background: var\(--line\);\s*color: var\(--muted\);\s*$/);
  assert.doesNotMatch(css, /talk-sparks|talk-rainbow|--talk-red/);
  // From 901 px, and from 560 px on a short screen, the bar is under the board in the first of two
  // columns, the second as wide as the owner's sketch has it. It stands the cards' padding and edge
  // above the screen's foot, so the box to type in, at the foot of the conversation's card, is on
  // its row; test/browser/session-layout.spec.ts measures the two.
  const two = media.filter(([query]) => query === "(min-width: 901px), (min-width: 560px) and (max-width: 900px) and (max-height: 639px)");
  assert.equal(two.length, 1);
  assert.match(two[0][1], /--bar: 56px;\s*grid-template-columns: minmax\(0, 1fr\) clamp\(280px, 26vw, 360px\);/);
  assert.match(two[0][1], /\.session-actions \{\s*grid-column: 1;\s*grid-row: 3;\s*padding-bottom: calc\(var\(--card\) \+ 1px\);/);
  // When the coach speaks is run in page-behaviour.test.ts (showCoach).
});

test("the session's screen is drawn flat, in the page's own colours: no gradient, no relief, one faint shadow under the board (D58)", async () => {
  // Styles checked as data: what the owner asked of this screen is what its sheet does not draw.
  const sheet = (await readFile(new URL("screens/LiveSession/Whiteboard.module.css", src), "utf8")).replace(/\/\*[\s\S]*?\*\//g, "");
  assert.doesNotMatch(sheet, /gradient\(|text-shadow|filter:|@keyframes|animation/);
  // The faint shadow under the board, the same with the fine edge the board has while the camera
  // shows, the same under each board of the photo of the homework (D59), and the ink line round
  // the box to type in while it is written in.
  const shadows = [...sheet.matchAll(/box-shadow:([^;]+);/g)].map(([, value]) => value.replace(/\s+/g, " ").trim());
  assert.deepEqual(shadows, [
    "0 1px 2px rgb(0 0 0 / 0.06)",
    "inset 0 0 0 1px var(--board-fillet), 0 1px 2px rgb(0 0 0 / 0.06)",
    "0 1px 2px rgb(0 0 0 / 0.06)",
    "0 0 0 1px var(--ink)",
  ]);
  // The board, the ink of the tutor's card, and «Enviar» under a pointer. The scene the card is on one
  // column has a sheet of its own (TutorScene.module.css, D90): its squares, its walk and the bar's glow.
  const raw = [...new Set(sheet.match(/#[0-9a-f]{3,8}\b/gi))].sort();
  assert.deepEqual(raw, ["#147461", "#163a42", "#29465b", "#33312d", "#b7b0a0", "#cfc8b8", "#fff"]);
  assert.deepEqual([...sheet.matchAll(/var\(--danger\)/g)].length, 1);
  assert.match(sheet, /\.session-notice \.message:not\(\[data-tone="info"\]\) \{\s*border-left: 3px solid var\(--danger\);/);
});

test("when Aule does not arrive the page says so in a status line that is never hidden", () => {
  // What the title, the lines and «Intentar otra vez» do when Aule does not arrive and when it comes, the
  // retry closing the attempt quietly, and a new session waiting for that close, are run in
  // page-behaviour.test.ts (tutorMissing, showIntro, tutorArrived, finishSession, startSession, offerRecovery).
  const line = html.match(/<p[^>]*\bid="session-intro"[^>]*>/)?.[0] ?? "";
  assert.match(line, /role="status"/);
  assert.doesNotMatch(line, /\bhidden\b/, "never hidden, only empty");
  const [, empty] = rules(css).find(([selector]) => selector === ".session-intro:empty") ?? [];
  assert.match(empty ?? "", /position: absolute;/);
  // The clock shows once the tutor is in.
  assert.match(html, /<span id="clock" class="clock" role="timer" aria-label="Reloj de la sesión" hidden><\/span>/);
});

test("the family's pages share one sidebar of links, written once outside the screens, with activities reached through documentation", async () => {
  const sidebars = [...html.matchAll(/<aside [^>]*id="family-sidebar"[^>]*>([\s\S]*?)<\/aside>/g)];
  assert.equal(sidebars.length, 1);
  const [[aside, nav]] = sidebars;
  // Hidden as written: no screen is the family's until a script says who is signed in.
  assert.match(aside, /^<aside [^>]*\shidden>/);
  assert.ok(html.indexOf(aside) < html.indexOf("<main>"), "before the screens, so it comes first for a keyboard");
  assert.match(nav, /<nav id="family-links" aria-label="Familia" data-i18n-attr="aria-label:nav.label">/);
  // Each page is a link with an address of its own: it opens in a new tab, and works as a link before any script runs.
  for (const [page, href, words] of [["home", "./", es.nav.home], ["account", "?page=account", es.nav.account]]) {
    assert.match(nav, new RegExp(`<a data-family-page="${page}" href="${href.replace("?", "\\?")}">\\s*<svg[^>]+aria-hidden="true"[^>]*>[\\s\\S]*?</svg>\\s*<span class="sr-only" data-i18n="nav.${page}">${words}</span>\\s*</a>`), page);
  }
  // Hidden as written: family-navigation.ts shows it where the platform keeps class days (D95).
  assert.match(nav, new RegExp(`<a id="family-schedule" data-family-page="schedule" href="\\?page=schedule" hidden>\\s*<svg[\\s\\S]*?</svg>\\s*<span class="sr-only" data-i18n="nav.schedule">${es.nav.schedule}</span>\\s*</a>`));
  assert.doesNotMatch(nav, /data-family-page="billing"/);
  assert.deepEqual([es.nav.home, es.nav.billing, es.nav.account], ["Inicio", "Pagos", "Cuenta"]);
  assert.deepEqual([en.nav.home, en.nav.billing, en.nav.account], ["Home", "Billing", "Account"]);
  assert.doesNotMatch(nav, /href="resources["?#]/);
  assert.match(await read("docs.html"), /href="resources"[^>]*data-i18n="docs.resources"/);
  assert.match(nav, /id="home-docs" href="docs" target="_blank" rel="noopener noreferrer"/);
  assert.match(nav, /data-i18n="home.new_tab"/);
  // The shared sign-out action sits outside the account's erase form, once for every family page.
  assert.match(nav, /<button [^>]*id="sign-out"/);
  assert.equal(html.split('id="sign-out"').length - 1, 1);
  const screen = (id: string) => html.match(new RegExp(`<section [^>]*data-screen="${id}"[^>]*>[\\s\\S]*?</section>`))?.[0] ?? "";
  for (const [id, items] of [["billing", ['id="billing-panel"', 'id="billing-cancel"']], ["account", ['id="account"', 'data-family-page="billing" href="?page=billing"', 'id="erase"', "data-language"]]] as const) {
    for (const item of items) {
      assert.ok(screen(id).includes(item), `${id}: ${item}`);
      assert.equal(html.split(item).length - 1, item === "data-language" ? 2 : 1, `${item}: the entry's picker apart, once`);
    }
  }
  assert.doesNotMatch(html + css, /home-menu/);
  for (const words of [es, en]) assert.ok(!("menu" in words.home));
});

test("the home reads the family's account again each time it shows", () => {
  // What readAgain does with each answer is run in page-behaviour.test.ts; a closed sign-in is said on the
  // entry in the page's language, in these words.
  assert.deepEqual([en.common.session_closed, es.common.session_closed], ["Your session has ended. Sign in again.", "Tu sesión se cerró. Vuelve a entrar."]);
});

test("every signed-out visit uses the shared entry, with the email field beside providers (D42)", () => {
  for (const retired of ["c00", "c01", "p02", "p03-name", "p13"]) {
    assert.ok(!html.includes(`data-screen="${retired}"`), retired);
  }
  // A signed-out visit opening on the entry is checked in a real browser (test/browser/entry.spec.ts).
  const entry = html.slice(html.indexOf('data-screen="p01"'), html.indexOf('data-screen="p03"'));
  assert.doesNotMatch(entry, /data-back/);
  assert.ok(entry.includes('id="email-start"') && entry.includes('data-google'));
});

test("signed out, the consent and the name may show and what is kept may not, and a visit still lands on the entry (AUL-59)", () => {
  // screens.js's own rules, run against stand-ins: which side of signing in a screen shows on, where a
  // visit lands, and what shows in place of a screen that cannot.
  const router = (signed_in: boolean, consented = true) => runInNewContext(
    `${functionsSource(scripts["screens.ts"], ["allowed", "landing", "settle"])}\n({ allowed, landing, settle })`,
    {
      SCREENS, account: { signed_in, providers: ["email"] }, signedIn: () => signed_in,
      sections: new Set(Object.keys(SCREENS)), needs: new Map([["consent", () => consented]]),
    },
  );
  const adding = ["p04", "p04-keep", "p10-name"];
  const visitor = router(false);
  assert.deepEqual(adding.map((id) => visitor.allowed(id)), [true, false, true]);
  // What is kept, asked for signed out, gives way to the consent; so does the name until the consent is given.
  assert.equal(visitor.settle("p04-keep"), "p04");
  assert.equal(router(false, false).settle("p10-name"), "p04");
  // Nobody signed out is sent to the consent yet: a visit lands on the entry, as before.
  assert.equal(visitor.landing(), "p01");
  // Signed in, a family adding a child has the three in a row, and a visit lands on its students.
  const family = router(true);
  assert.deepEqual(adding.map((id) => family.allowed(id)), [true, true, true]);
  assert.equal(family.landing(), "home");
});

// Aule's logo as every wordmark holds it: named once, and sized in the markup so nothing moves as it loads.
const LOGO = '<img src="aule-logo.svg" alt="Aule" width="81" height="40" />';

test("the wordmark is Aule's logo: one image named «Aule» at the head of every paper screen and of the guide (D49)", async () => {
  // A paragraph that holds the logo and nothing else: no name in type beside it, not a heading, not a link.
  const wordmarks = (page: string) => [...page.matchAll(/<(\w+) class="wordmark">([\s\S]*?)<\/\1>/g)].map(([, tag, inside]) => [tag, inside]);
  for (const [name, page] of [["index.html", html], ["guia.html", guides.es], ["guide.html", guides.en]]) {
    assert.equal(page.split('class="wordmark"').length - 1, wordmarks(page).length, name);
    for (const mark of wordmarks(page)) assert.deepEqual(mark, ["p", LOGO], name);
    // The logo is the page's only image, so a screen says the name once.
    assert.deepEqual(page.match(/<img\b[^>]*>/g), wordmarks(page).map(() => LOGO), name);
    assert.doesNotMatch(page, /wordmark-mark|<img[^>]*src="icon\.svg"/, name);
  }
  // The paper screens and the purpose picker carry a wordmark. The family's screens leave it to
  // the sidebar beside them, which has it at its head (D56); an exam's question is alone, as on a sheet (D86).
  assert.match(html, /<aside [^>]*id="family-sidebar"[^>]*>\s*<header class="family-bar">\s*<p class="wordmark">/);
  const starts = [...html.matchAll(/<section class="[^"]*" data-screen="([\w-]+)" data-surface="(\w+)"/g)];
  assert.deepEqual(starts.map(([, id]) => id), Object.keys(SCREENS));
  starts.forEach(({ 1: id, 2: surface, index }, at) => {
    const screen = html.slice(index, starts[at + 1]?.index ?? html.indexOf("</main>"));
    if (["home", "billing", "account", "editor", "summaries", "exam", "plan", "schedule", "days", "days-sign"].includes(id)) return assert.equal(wordmarks(screen).length, 0, id);
    assert.equal(wordmarks(screen).length, surface === "paper" || ["a04", "a04-details", "a05"].includes(id) ? 1 : 0, id);
    if (surface === "paper") assert.match(screen, /<header class="screen-head">\s*<div class="head-row">\s*<p class="wordmark">/, `${id}: first in its header's row`);
  });
  for (const guide of Object.values(guides)) {
    assert.equal(wordmarks(guide).length, 1);
    assert.match(guide, /<header class="guide-head">\s*<p class="wordmark">/);
  }
  // The markup's size is the logo's own proportion (1502 by 745), to the pixel.
  const viewBox = (await read("aule-logo.svg")).match(/<svg [^>]*viewBox="0 0 (\d+ \d+)"/)?.[1];
  assert.ok(viewBox);
  const [wide, tall] = viewBox.split(" ").map(Number);
  assert.equal(Math.round((40 * wide) / tall), 81);
  // Drawn by its height, the width following: 40 px, and on the entry 52 px from 960 px.
  const rule = (text: string, selector: string) => rules(text).find(([found]) => found.split("\n").at(-1)?.trim() === selector)?.[1] ?? "";
  assert.match(rule(css, ".wordmark img"), /display: block;\s*width: auto;\s*height: 40px;/);
  assert.match(rule(css, ".entry .wordmark img"), /height: 40px;/);
  const wide960 = blocks(css, "@media (min-width: 960px) {").join("\n");
  assert.match(rule(wide960, ".entry .wordmark img"), /height: 52px;/);
  // No row grew for it: past the 25 px row of a paper screen by 15 px in all, and on the entry in the 28 px row its mark
  // had, more above the row than below, so it ends no nearer the eyebrow than it did when it was smaller.
  assert.match(rule(css, ".head-row"), /min-height: 25px;/);
  assert.match(rule(css, ".head-row .wordmark"), /margin-block: -8px -7px;/);
  assert.match(rule(css, ".entry .wordmark"), /margin-block: -8px -4px;/);
  assert.match(rule(wide960, ".entry .wordmark"), /margin-block: -16px -8px;/);
  // The guide's row is its link's height: the logo sits higher in it, clear of the line under the row.
  assert.match(rule(css, ".guide-head"), /min-height: 25px;/);
  assert.match(rule(css, ".guide-head .wordmark"), /margin-block: -6px 6px;/);
  // The name is not translated: no words of the page's are the logo's, in either language.
  assert.doesNotMatch(html, /<p class="wordmark"[^>]*data-i18n|<img[^>]*data-i18n/);
});

test("the logo's letters are cream on the entry's near-dark and nowhere else: the palette's switch says which (D49)", () => {
  const scope = 'html[data-screen="p01"], html[data-screen="p03"]';
  // The dark logo is named once in the sheet: a token of the entry's two screens, inside the one dark block.
  assert.equal(css.split("aule-logo-dark.svg").length - 1, 1);
  const dark = blocks(css, "@media (prefers-color-scheme: dark)");
  assert.equal(dark.length, 1);
  const [[selector, tokens]] = rules(dark[0]);
  assert.equal(selector.replace(/\s+/g, " "), scope);
  assert.match(tokens, /--entry-logo: url\("aule-logo-dark\.svg"\);/);
  // On paper the same two screens name the logo with brown letters.
  const named = rules(css.replace(dark[0], "")).filter(([, body]) => body.includes("--entry-logo:"));
  assert.equal(named.length, 1);
  assert.ok(named[0][0].replace(/\s+/g, " ").endsWith(scope), named[0][0]);
  assert.match(named[0][1], /--entry-logo: url\("aule-logo\.svg"\);/);
  // Only the entry's wordmark is drawn from the token; every other screen shows the image its markup names.
  const users = rules(css).filter(([, body]) => body.includes("var(--entry-logo)"));
  assert.equal(users.length, 1);
  assert.equal(users[0][0].split("\n").at(-1)?.trim(), ".entry .wordmark img");
  assert.match(users[0][1], /content: var\(--entry-logo\);/);
  assert.equal(css.split("content: var(").length - 1, 1);
  const entries = [...html.matchAll(/<section class="screen entry" data-screen="([\w-]+)"/g)].map(([, id]) => id);
  assert.deepEqual(entries, ["p01", "p03"], "the screens the token is set for are the ones that draw from it");
  // Neither the page nor a script picks a logo, and the logo does not switch by itself.
  assert.doesNotMatch(html + Object.values(guides).join("") + Object.values(scripts).join(""), /aule-logo-dark/);
});

// The one rule inside the tab's icon: its bolder drawing at 40 px or less, the whole mark above.
const ICON_SIZES = "<style>@media (max-width:40px){.full{display:none}.small{display:inline}}</style>";

test("the logo and the icon are drawings and nothing else: no script, no address, no picture inside, no palette of their own", async () => {
  for (const name of ["aule-logo.svg", "aule-logo-dark.svg", "icon.svg"]) {
    const svg = await read(name);
    assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 \d+ \d+"/, name);
    // Only shapes: a title, groups and paths; the icon also has the one rule that says which of its two drawings shows.
    assert.deepEqual([...new Set([...svg.matchAll(/<([a-zA-Z][\w:-]*)/g)].map(([, tag]) => tag))].sort(), name === "icon.svg" ? ["g", "path", "style", "svg", "title"] : ["g", "path", "svg", "title"], name);
    assert.doesNotMatch(svg, /<script|\son[a-z]+\s*=|javascript:/i, `${name}: script`);
    assert.doesNotMatch(svg.replace('xmlns="http://www.w3.org/2000/svg"', ""), /https?:|\/\/|href|url\(|@import|<use|<foreignObject/i, `${name}: a reference`);
    assert.doesNotMatch(svg, /<image|data:|base64/i, `${name}: an embedded picture`);
    // A logo that changed with the system's palette would change on the paper screens too.
    assert.doesNotMatch(name === "icon.svg" ? svg.replace(ICON_SIZES, "") : svg, /<style|@media|prefers-color-scheme|currentColor/i, `${name}: a palette of its own`);
    assert.match(svg, /<title>Aule<\/title>/, name);
  }
  // The icon is two drawings of the cuy in one file, and its own size says which shows: the whole mark, or, drawn
  // 40 px wide or less (a tab), a bolder one of its outline, its patch and its eye. One rule, about size alone.
  const icon = await read("icon.svg");
  assert.equal(icon.split("<style").length - 1, 1);
  assert.ok(icon.includes(`<title>Aule</title>\n${ICON_SIZES}\n<g class="full" `), "the rule, then the whole mark");
  assert.deepEqual([...icon.matchAll(/<g class="(\w+)"/g)].map(([, drawing]) => drawing), ["full", "small"]);
  assert.equal(icon.split(" class=").length - 1, 2, "nothing else is named for a rule");
  assert.doesNotMatch(icon, /\sstyle=/);
  // The two logos are one drawing: only the letters' colour differs, cream on the near-dark.
  const [light, dark] = [await read("aule-logo.svg"), await read("aule-logo-dark.svg")];
  assert.equal(dark.replace('<g id="letters" fill="#fdf3e6">', '<g id="letters">'), light);
  // The installed app's icons are the logo's cuy, in the sizes the manifest and the page say.
  const size = async (name: string) => { const png = await readFile(new URL(name, pub)); return [png.subarray(1, 4).toString("latin1"), png.readUInt32BE(16), png.readUInt32BE(20)]; };
  assert.deepEqual(await size("apple-touch-icon.png"), ["PNG", 180, 180]);
  assert.deepEqual(await size("icon-192.png"), ["PNG", 192, 192]);
  assert.deepEqual(await size("icon-512.png"), ["PNG", 512, 512]);
  assert.deepEqual(await size("icon-maskable-512.png"), ["PNG", 512, 512]);
});

test("the entry is one card of ways in beside Aule's face, and its code step is laid out the same (D45)", () => {
  const entry = html.slice(html.indexOf('data-screen="p01"'), html.indexOf('data-screen="p03"'));
  const code = html.slice(html.indexOf('data-screen="p03"'), html.indexOf('data-screen="p04"'));
  for (const id of ["p01", "p03"]) assert.match(html, new RegExp(`<section class="screen entry" data-screen="${id}" data-surface="paper"`), id);
  // The ways in, top to bottom (D46): Google, GitHub, Apple, Facebook, «o», the email field and its action, the
  // message line and the small print.
  const order = ['id="google-p01"', 'id="ways-or"', 'id="email-start"', "data-message", "entry-legal"];
  const at = order.map((mark) => entry.indexOf(mark));
  assert.ok(at.every((place) => place > entry.indexOf('class="controls ways entry-card"')), "all inside the card");
  assert.deepEqual(at, [...at].sort((a, b) => a - b), "in the owner's order");
  assert.doesNotMatch(html + css, /other-ways|<details class="providers"|Otras formas de entrar/);
  // The field keeps its label for a screen reader; the placeholder is what shows.
  assert.match(entry, /<label class="sr-only" id="email-label" for="email-address" data-i18n="entry.email">Tu correo<\/label>/);
  // The code step: its fields and «Continuar» in the card, and «← Atrás» the one action under it.
  assert.ok(code.indexOf('id="code-continue"') > code.indexOf('class="controls entry-card"'));
  assert.ok(code.indexOf("data-back") > code.indexOf('id="code-missing"'), "under the card");
  assert.match(code, /<button type="button" class="entry-pill" data-back>/);
  // The head is Aule's logo, as on every paper screen (D49): each has no other image, and nothing from elsewhere.
  for (const screen of [entry, code]) assert.deepEqual(screen.match(/<img\b[^>]*>/g), [LOGO]);
  // One picture for both screens, after them in the page, so it stays as they change: the session's cuy, dancing.
  assert.equal(html.match(/class="entry-picture face-box"/g)?.length, 1);
  assert.ok(html.indexOf('class="entry-picture face-box"') > html.lastIndexOf("<section"));
  assert.ok(html.indexOf('class="entry-picture face-box"') < html.indexOf("</main>"));
  assert.match(html, /<wobnimo-mascot id="entry-face" character="mochi" state="celebrating" floor="0" aria-hidden="true">/);
  assert.match(css, /(?:^|}|\*\/)\s*\.entry-picture \{\s*display: none;\s*\}/, "not drawn on any other screen");
  assert.match(css, /html\[data-screen="p01"\] \.entry-picture\.ready,\s*html\[data-screen="p03"\] \.entry-picture\.ready \{\s*display: grid;/);
  // Two columns from 960 px, 54 to 46; under it one column, and never wider than the screen.
  const wide = blocks(css, "@media (min-width: 960px) {").join("\n");
  assert.match(wide, /html\[data-screen="p01"\] main,\s*html\[data-screen="p03"\] main \{\s*display: grid;\s*grid-template-columns: 54fr 46fr;/);
  const [, card] = rules(css).find(([selector]) => selector.endsWith("\n.entry-card") || selector === ".entry-card") ?? [];
  assert.match(card ?? "", /width: 100%;\s*max-width: 600px;/);
});

test("every way in is a row of one size, and Google's is ours with Google's own button unseen over it (D46)", () => {
  const entry = html.slice(html.indexOf('data-screen="p01"'), html.indexOf('data-screen="p03"'));
  const rule = (selector: string) => rules(css).find(([found]) => found.split("\n").at(-1)?.trim() === selector)?.[1] ?? "";
  // One rule gives every row its box: Google's row carries the same class as GitHub's, Apple's and Facebook's.
  assert.match(rule(".provider"), /width: 100%;\s*min-height: 54px;/);
  assert.match(rule(".provider"), /border-radius: calc\(12px \* var\(--corner\)\);/);
  assert.match(rule(".entry-card .field input"), /height: 54px;[^}]*border-radius: calc\(12px \* var\(--corner\)\);/);
  assert.match(rule(".entry-card .primary"), /min-height: 54px;\s*border-radius: calc\(12px \* var\(--corner\)\);/);
  assert.equal(entry.match(/class="provider(?: google-row)?"/g)?.length, 1, "the others wait for the server");
  // Google's row: the mark in Google's four colours and the words, hidden from a screen reader, which is left
  // with the one button Google's script draws in the slot.
  const row = entry.match(/<div class="provider google-row" data-google hidden>([\s\S]*?)<\/div>\s*<\/div>/)?.[1] ?? "";
  assert.match(row, /<span class="provider-face" aria-hidden="true">\s*<svg viewBox="0 0 48 48">/);
  for (const colour of ["#EA4335", "#4285F4", "#FBBC05", "#34A853"]) assert.ok(row.includes(`fill="${colour}"`), colour);
  assert.match(row, /<span data-i18n="entry.google">Continuar con Google<\/span>/);
  assert.match(row, /<\/span>\s*<div class="google-slot" id="google-p01">$/);
  assert.doesNotMatch(row, /tabindex|role="button"|<button/, "nothing of ours to press: the press is Google's");
  // The slot lies over the row from its corner, unseen, cut to the row; the frame's focus shows as the row's ring.
  assert.match(rule(".google-slot"), /position: absolute;\s*top: 0;\s*left: 0;\s*width: max-content;\s*opacity: 0\.001;\s*transform-origin: 0 0;/);
  assert.match(rule(".provider"), /position: relative;/);
  assert.match(rule(".google-row"), /overflow: hidden;/);
  assert.match(rule(".google-row:focus-within"), /outline: 3px solid var\(--focus\);\s*outline-offset: 2px;/);
  // With no client id, or when Google's script does not load, the row is not there: family-flow.test.ts runs showWays.
});

test("no way in is a link before the server says so (D46)", () => {
  const entry = html.slice(html.indexOf('data-screen="p01"'), html.indexOf('data-screen="p03"'));
  assert.doesNotMatch(entry, /data-provider=|href="api\/signin\//);
  assert.doesNotMatch(html, /Pronto</);
  // Which rows show, and «o» before the email field, is run in family-flow.test.ts.
});

test("the small print says that continuing is with Aule's privacy policy known, and links it (D46)", () => {
  const entry = html.slice(html.indexOf('data-screen="p01"'), html.indexOf('data-screen="p03"'));
  const line = entry.match(/<p class="small-help entry-legal">([\s\S]*?)<\/p>/)?.[1] ?? "";
  assert.equal(line, '<span data-i18n="entry.privacy_lead">Al continuar, confirmas que conoces la</span> <a href="https://meetaule.com/legal/privacy" target="_blank" rel="noopener" data-i18n="entry.privacy_link">Política de privacidad de Aule</a>.');
  assert.equal(line.replace(/<[^>]+>/g, ""), "Al continuar, confirmas que conoces la Política de privacidad de Aule.");
  assert.deepEqual([en.entry.privacy_lead, en.entry.privacy_link], ["By continuing, you confirm that you are familiar with", "Aule’s Privacy Policy"]);
  // Source check kept: the privacy notice shows with any way in (legal); the entry draws it with nothing that
  // could hide it, and no other script touches it, which only the code's text can show without a browser
  // for every way in.
  assert.match(scripts["screens/Entry/Entry.tsx"], /<p className="small-help entry-legal">/);
  for (const [name, text] of Object.entries(scripts)) {
    if (!name.endsWith(".tsx")) assert.doesNotMatch(text, /entry-legal/, name);
  }
  assert.doesNotMatch(entry, /class="small-help entry-legal"[^>]*hidden/);
  // The policy is the one P04 links.
  assert.match(html, /<a class="link" href="https:\/\/meetaule\.com\/legal\/privacy" target="_blank" rel="noopener" data-i18n="consent\.privacy">Política de privacidad<\/a>/);
});

test("the code step says the code comes every time and is not a password (AUL-10, D51)", () => {
  const code = html.slice(html.indexOf('data-screen="p03"'), html.indexOf('data-screen="p04"'));
  const line = /<p class="small-help entry-legal" id="code-every-time" data-i18n="entry\.code_every_time">([^<]*)<\/p>/;
  assert.equal(code.match(line)?.[1], "Te enviamos un código cada vez que entras. No es una contraseña: no tienes que recordarlo ni crear una.");
  assert.equal(es.entry.code_every_time, code.match(line)?.[1]);
  assert.equal(en.entry.code_every_time, "We send you a code every time you sign in. It is not a password: you do not need to remember it or create one.");
  // In the card, right under the six digits, before the name a new account is asked, and always shown.
  assert.ok(code.indexOf('id="code-every-time"') > code.indexOf('class="digit-boxes"'));
  assert.ok(code.indexOf('id="code-every-time"') < code.indexOf('id="email-name-field"'));
  // Always shown: the code step draws it with nothing that could hide it, and the sign-in's code never names it.
  assert.match(scripts["screens/Code/Code.tsx"], /<p className="small-help entry-legal" id="code-every-time" data-i18n="entry\.code_every_time">/);
  for (const name of ["signin.ts", "signin-page.ts", "screens/Entry/google.ts"]) {
    assert.doesNotMatch(scripts[name], /code-every-time|code_every_time/, name);
  }
});

test("family and student greetings use the landing's handwriting and the footer contains only navigation", async () => {
  assert.match(html, /class="question-step greeting" id="hello"/);
  assert.match(html, /class="ink-text greeting" id="a04-hello"/);
  assert.match(css, /\.question \.greeting,\s*\.purpose-heading \.greeting,\s*\.entry \.question-step \{\s*font: 600 22px\/1\.3 var\(--hand\)/);
  // Every page has it, the documentation and the activities too: the way to the Libro de Reclamaciones.
  for (const page of [html, ...Object.values(guides), await read("docs.html"), await read("resources.html")]) {
    const footer = page.match(/<footer class="site-footer">([\s\S]*?)<\/footer>/)?.[1];
    assert.ok(footer);
    assert.doesNotMatch(footer, /mailto:|@meetaule\.com/);
    assert.match(footer, /libro-de-reclamaciones/);
  }
});

test("the student's screens before and after the session are the session's flat page (D63)", () => {
  // They were a notebook's sheet with ruled lines, a copper band and a doubled edge, a second ruled
  // paper for the lobby, and three browns for words and buttons: three looks in five screens.
  const last = (found: string) => found.split("\n").at(-1)?.trim() ?? "";
  const body = (selector: RegExp) => rules(css).filter(([found]) => selector.test(last(found))).map(([, rule]) => rule).join("\n");
  const page = body(/^html:is\(\[data-screen="a04"\], \[data-screen="a04-details"\], \[data-screen="a05"\], \[data-screen="session-end"\]\) body$/);
  assert.match(page, /--device-ink: var\(--ink\);\s*--device-paper: var\(--surface\);[\s\S]*background: var\(--bg\);/);
  // The canvas behind them is the same paper: a white one was a band around the page in Safari.
  assert.match(css, /html\[data-surface="ink"\],\s*html\[data-surface="ink"\] body \{\s*background: var\(--bg\);/);
  // No page is ruled: the family's fibres are the only pattern left on a paper. The sheet a student signs is, and
  // the rings of the family's planner are drawn as one (D95).
  assert.equal([...css.matchAll(/repeating-linear-gradient\([^;]*;/g)].filter(([found]) => !found.includes("--fibre")).length, 2);
  for (const ruled of [/promiseSheet[\w-]*$/, /planner[\w-]*:{1,2}before$/]) assert.match(body(ruled), /repeating-linear-gradient\(/);
  // One card, the session's: no band over it and no relief under it.
  for (const card of [/purposeSheet[\w-]*$/, /^\.screen\[data-screen="a05"\] \.ink-frame$/, /^\.screen \.farewell$/]) {
    assert.match(body(card), /border: 1px solid var\(--line\);\s*border-radius: var\(--radius-card\);/, String(card));
    assert.match(body(card), /background: var\(--surface\);/, String(card));
    assert.doesNotMatch(body(card), /box-shadow|border-top/, String(card));
  }
  assert.match(css, /--radius-card: calc\(16px \* var\(--corner\)\);/);
  // The choices are the family's Opción/Grande, and the main action its Botón/Principal.
  assert.match(body(/purposePage[\w-]* \.choice$/), /border: 1\.5px solid var\(--ink\);\s*border-radius: var\(--radius\);\s*corner-shape: var\(--corner-shape\);\s*background: transparent;\s*color: var\(--ink\);/);
  for (const id of ["lobby-next", "join", "resume", "ended-resume", "ended-home"]) {
    assert.match(html, new RegExp(`<button type="button" class="primary" id="${id}"`), id);
  }
  // The session's board keeps its own ink (its palette is a decision of its own).
  assert.match(body(/^html\[data-screen="session"\] body$/), /--device-ink: #482e25;/);
});

test("a choice, a box to tick, a link and a field are drawn as the record's components wherever they are", async () => {
  // A blue link on the entry and copper ones in the documentation; billing's plans with the browser's copper
  // radio and a copper ring, its renewal the browser's box; the mascots' tiles on a faint edge beside a04's ink
  // ones; and a focus that hid what was picked.
  const docs = await read("docs.css");
  const last = (found: string) => found.split("\n").at(-1)?.trim() ?? "";
  const body = (sheet: string, selector: RegExp) => rules(sheet).filter(([found]) => selector.test(last(found))).map(([, rule]) => rule).join("\n");
  // Enlace/Base: in ink.
  assert.doesNotMatch(css, /--entry-link/);
  assert.match(body(css, /^\.entry-legal a$/), /color: var\(--ink\);/);
  assert.match(body(css, /^#billing-terms a$/), /color: var\(--ink\);/);
  assert.doesNotMatch(body(docs, /^\.docs-article a$/), /color/);
  assert.doesNotMatch(body(docs, /contents[\w-]* a\[aria-current\]$/), /--copper/);
  // Opción/Grande: the radio over the whole card, an ink edge on no fill, the picked tone and «✓» when chosen.
  assert.match(body(css, /^\.billing-card input$/), /position: absolute; inset: 0;[^}]*opacity: 0;/);
  assert.match(body(css, /billingCardBody[\w-]*$/), /border: 1\.5px solid var\(--ink\);[\s\S]*background: transparent;/);
  assert.match(body(css, /^\.billing-card input:checked \+ \.billingCardBody[\w-]*$/), /background: var\(--picked\);/);
  assert.match(body(css, /^\.pet-tile$/), /border: 1\.5px solid var\(--ink\);[\s\S]*background: transparent;/);
  // The focus ring goes round the picked tone, not over it.
  assert.doesNotMatch(body(css, /^\.pick input:focus-visible \+ \.option$/), /background/);
  assert.match(body(css, /^#consent-providers a$/), /color: var\(--ink\);/);
  // Casilla/Base for billing's renewal.
  assert.match(html, /<label id="billing-renewal" class="check" hidden><input type="checkbox" id="billing-consent" aria-describedby="billing-consent-error" \/><span class="box" aria-hidden="true"><\/span>/);
});

test("a screen's or a page's title is set once, from the scale's step (D62)", async () => {
  // Ten rules set it before: 28 px fixed, three clamps, 30, 32 and 38 to 64 px, in four weights.
  const type = /\bfont(?:-size|-weight|-family)?:|line-height:|letter-spacing:/;
  // The documentation has a sheet of its own, beside the page's.
  const titles = rules(css + (await read("docs.css")))
    .map(([found, body]) => [found.split("\n").at(-1)?.trim() ?? "", body])
    .filter(([selector, body]) => /(?:\.question-title|\.ink-title|\bh1)$/.test(selector) && type.test(body));
  const entry = '.screen[data-screen="p01"] .question:not(.campaign) > .question-title';
  assert.deepEqual(titles.map(([selector]) => selector).sort(), [".docs-article h1", ".guide h1", ".ink-title", ".question-title", entry].sort());
  for (const [selector, body] of titles) {
    if (selector !== entry) assert.match(body, /font: 500 var\(--text-title\)\/1\.12 var\(--serif\);\s*letter-spacing: -0\.01em;/, selector);
  }
  assert.match(css, /--text-title: 28px;[\s\S]*@media \(min-width: 1024px\) \{\s*:root \{\s*--text-title: 40px;/);
});

test("the entry's type is the brand site's: its eyebrow in handwriting, its serif statement, its button's serif", () => {
  const rule = (selector: string) => rules(css).find(([found]) => found.split("\n").at(-1)?.trim() === selector)?.[1] ?? "";
  assert.match(css, /--hand: "Caveat", var\(--serif\);/);
  assert.match(rule(".entry .question-step"), /font: 600 22px\/1\.3 var\(--hand\);\s*letter-spacing: 0;/);
  // The entry's statement alone is set larger than a screen's title; the code step's is the screens'.
  assert.match(rule('.screen[data-screen="p01"] .question:not(.campaign) > .question-title'), /font: 400 var\(--text-display\)\/1\.08 var\(--serif\);\s*letter-spacing: -0\.025em;/);
  assert.equal(rule('.screen[data-screen="p03"] .question-title'), "");
  assert.match(rule(".question-title"), /font: 500 var\(--text-title\)\/1\.12 var\(--serif\);\s*letter-spacing: -0\.01em;/);
  assert.match(rule(".provider"), /font: 600 16px\/1\.2 var\(--serif\);\s*letter-spacing: 0;/);
  assert.match(rule(".primary"), /font: 600 16px\/1\.2 var\(--serif\);/);
});

test("the entry leaves less air above its title on a screen that is not tall, so the small print ends above the cookie notice", () => {
  const rule = (text: string, selector: string) => rules(text).find(([found]) => found.split("\n").at(-1)?.trim() === selector)?.[1] ?? "";
  // A phone: 64 px above the eyebrow, clear of Aule's logo (16 px down, 40 tall), and the card 24 under the help.
  assert.match(rule(css, ".screen.entry:not([hidden])"), /padding: 64px 24px 32px;/);
  assert.match(rule(css, ".entry-card"), /margin-top: 24px;/);
  // Two columns on a screen up to 960 px tall: 80 px above, 56 from 1200 px wide, where the eyebrow passes beside the logo.
  const short = blocks(css, "@media (min-width: 960px) and (max-height: 960px)").join("\n");
  assert.match(rule(short, ".screen.entry:not([hidden])"), /padding: 80px 32px 24px;/);
  assert.match(rule(short, ".entry-card"), /margin-top: 24px;/);
  const wide = blocks(css, "@media (min-width: 1200px) and (max-height: 960px)").join("\n");
  assert.match(rule(wide, ".screen.entry:not([hidden])"), /padding-top: 56px;/);
  // The notice itself is as it was (its own test, above).
  assert.match(css, /(?:^|}|\*\/)\s*\.cookie-notice \{[^}]*bottom: max\(16px, env\(safe-area-inset-bottom\)\);/);
});

test("the entry's near-dark palette is the entry's alone, behind one switch (D45)", () => {
  // One place asks whether the system is dark, and all it holds is the entry's tokens.
  assert.equal(css.match(/prefers-color-scheme/g)?.length, 1);
  const dark = blocks(css, "@media (prefers-color-scheme: dark)")[0];
  const scoped = rules(dark);
  assert.equal(scoped.length, 1);
  assert.equal(scoped[0][0].replace(/\s+/g, " "), 'html[data-screen="p01"], html[data-screen="p03"]');
  for (const token of ["--bg: #141413;", "--ink:", "--surface:", "--muted:", "--line:", "--danger:", "--focus:", "--fibre:", "color-scheme: dark;"]) {
    assert.ok(scoped[0][1].includes(token), token);
  }
  // Every other screen keeps the paper of :root in both modes.
  const [, root] = rules(css).find(([selector]) => selector.endsWith(":root")) ?? [];
  assert.match(root, /--bg: #f5f2ea;/);
  assert.match(root, /color-scheme: light;/);
  assert.doesNotMatch(html, /prefers-color-scheme/);
  // The palette is the sheet's alone (Google's button is unseen since D46, so its theme follows nothing).
  assert.doesNotMatch(css, /--entry-google/);
  assert.match(html, /<meta name="theme-color" content="#f5f2ea" \/>/);
  // The paper's fibres are light on the near-dark: the same texture, from a token.
  assert.match(css, /repeating-linear-gradient\(0deg, rgb\(var\(--fibre\) \/ 0\.02\) 0 1px, transparent 1px 4px\)/);
  assert.match(root, /--fibre: 154 91 46;/);
});

test("the entry's help is at the end of the email field, which asks for the address in words", () => {
  const entry = html.slice(html.indexOf('data-screen="p01"'), html.indexOf('data-screen="p03"'));
  // The title stands alone; the help's button and its words are in the field's box, after the input.
  assert.match(entry, /<h2 class="question-title" id="p01-title" tabindex="-1" data-i18n="entry\.title">Entra a Aule<\/h2>\s*<\/div>/);
  assert.match(entry, /<div class="entry-email">\s*<input id="email-address"[^>]*\/>\s*<div class="entry-help-control" id="entry-help-control">\s*<button class="entry-help-trigger" id="entry-help-trigger" type="button" aria-describedby="entry-help" aria-expanded="false" aria-controls="entry-help">/);
  assert.match(entry, /<p class="entry-tooltip" id="entry-help" data-i18n="entry\.help" role="tooltip" hidden>Entra o crea tu cuenta, sin contraseña\.<\/p>/);
  assert.equal(entry.split('id="entry-help-control"').length, 2, "one help");
  // Short enough to show whole in the field at 375 px, beside the help's mark.
  assert.deepEqual([es.entry.email_placeholder, en.entry.email_placeholder], ["Tu correo electrónico", "Your email address"]);
  assert.match(entry, /<input id="email-address"[^>]*placeholder="Tu correo electrónico" data-i18n-attr="placeholder:entry\.email_placeholder"/);
  // The words written in the field stop short of the help: its 44 px and the 5 it stands off the edge.
  const rule = (selector: string) => rules(css).find(([found]) => found.split("\n").at(-1)?.trim() === selector)?.[1] ?? "";
  assert.match(rule(".entry-card .field .entry-email input"), /padding-right: 54px;/);
  assert.match(rule(".entry-help-control"), /position: absolute;[\s\S]*right: 5px;/);
  assert.match(rule(".entry-tooltip"), /right: 0;\s*bottom: calc\(100% \+ 9px\);/);
});

test("an email that is missing or is not one is said under the field: a red edge, a ringed «!» and the words, in both languages (D45)", () => {
  const entry = html.slice(html.indexOf('data-screen="p01"'), html.indexOf('data-screen="p03"'));
  // Right under the field's box, which holds the input and, at its end, the help (below).
  assert.match(entry, /<input id="email-address"[^>]*aria-describedby="email-error" \/>/);
  assert.match(entry, /<div class="entry-email">[\s\S]*?<\/div>\s*<\/div>\s*<p class="field-error" id="email-error" role="alert" data-i18n="entry\.email_invalid" hidden>/);
  // In both languages, as the entry's other words are.
  assert.deepEqual([es.entry.email_required, en.entry.email_required], ["Escribe tu correo electrónico.", "Enter your email address."]);
  assert.deepEqual([es.entry.email_invalid, en.entry.email_invalid], ["Revisa el correo: no parece una dirección válida.", "Check the email: it does not look like a valid address."]);
  // A 1 px edge in the error's colour, and the line under it: a ringed «!» and the words from the left.
  const rule = (selector: string) => rules(css).find(([found]) => found.split("\n").at(-1)?.trim() === selector)?.[1] ?? "";
  assert.match(rule('.entry-card .field [aria-invalid="true"]'), /border-color: var\(--danger\);/);
  assert.match(rule(".entry-card .field input"), /border: 1px solid transparent;/);
  assert.match(rule(".entry-card .field-error"), /display: flex;[^}]*font: 400 15px\/20px var\(--serif\);[^}]*text-align: left;/);
  assert.match(rule(".entry-card .field-error::before"), /border: 1\.5px solid currentColor;\s*border-radius: 50%;/);
  assert.match(rule(".entry-card .field-error::before"), /content: "!" \/ "";/);
});

test("the web hands nothing over: no screen between the steps that made a child and their first session (D72)", () => {
  // «Pásale el dispositivo» and «¿Eres …?» are the device's alone; the page has neither, nor a screen for them.
  assert.doesNotMatch(html, /data-screen="a02"|id="a02-|Pásale el|¿Eres|Hand the device/);
  assert.ok(!("a02" in SCREENS));
  assert.doesNotMatch(html, /done-start/);
  // What a first run is runs in page-behaviour.test.ts (firstRun); the way there, in browser/child-name.spec.ts.
});

test("a child's screen says one short sentence an element, and what only an adult can fix has a line of its own (D33)", () => {
  const a05 = html.slice(html.indexOf('data-screen="a05"'), html.indexOf('<section class="screen" data-screen="session"'));
  assert.doesNotMatch(html, /Si el botón es de color/);
  // The round buttons say what they are, by first-steps.js's keys.
  for (const [id, on, off] of [
    ["mic-text", "mic_active_short", "mic_off_short"],
  ]) {
    assert.match(html, new RegExp(`id="${id}" data-on="${on}" data-off="${off}"`), id);
  }
  // The adult's line sits under the child's status line, and is not a live region: the line above is.
  const help = a05.match(/<p[^>]*\bid="check-help"[^>]*>/)?.[0] ?? "";
  assert.match(help, /class="device-note check-help"/);
  assert.doesNotMatch(help, /role=|aria-live/);
  assert.ok(a05.indexOf('id="check-status"') < a05.indexOf('id="check-help"') && a05.indexOf('id="check-help"') < a05.indexOf('id="mic-retry"'));
  // A04's title is César's question again, with the greeting over it; A04 · Detalles' note and the card's are one sentence.
  assert.match(html, /<p class="ink-text greeting" id="a04-hello"><\/p>\s*<h2 class="ink-title" id="a04-title" tabindex="-1">¿Qué hacemos hoy\?<\/h2>/);
  assert.match(html, /id="subject-note" hidden>Aquí Aule te ayuda con lo que traigas\.<\/p>/);
  assert.match(html, /<p class="note" data-i18n="session\.answer_also">También puedes decirlo o mostrar tu cuaderno\.<\/p>/);
});

test("signed out, A04's greeting, which names the child, goes", () => {
  // Source check kept: the child's name does not stay on the page once the family signs out (home.js's
  // sign-out listener cannot be loaded in Node). Which words A04 and A05 write in the student's language
  // is the code's own business: page-behaviour.test.ts runs write() and showMessage() marking the language.
  assert.ok(scripts["screens/ActivityChoices/ActivityChoices.tsx"].includes("useFamilyReset(() => setChosen(null))"));
});

test("the home says what each child did in their latest sessions, facts only, and links a separate reading screen (D35, D43)", () => {
  // Source check kept: what the platform says about a child's sessions is shown as text only, never as
  // markup, never with a review's words or what was said, and forgotten on signing out. home.js cannot be
  // loaded in Node, and a stray innerHTML or field could be anywhere in it; summaries.test.ts runs the lines.
  const home = scripts["home.ts"];
  const draw = bodyOf(home, "drawSessions") + scripts["screens/FamilyHome/StudentRow.tsx"];
  assert.doesNotMatch(draw, /innerHTML/);
  assert.match(blocks(home, "onAccount((account) =>").join("\n"), /sessionsOf\.clear\(\)/);
  // A whole 44 px target.
  assert.match(rules(css).find(([selector]) => selector.replace(/\/\*[\s\S]*?\*\//g, "").trim() === ".student-actions button")?.[1] ?? "", /min-height: 44px;/);
  const editor = html.slice(html.indexOf('data-screen="editor"'), html.indexOf('data-screen="a04"'));
  assert.doesNotMatch(editor, /id="past"|id="past-title"/);
  assert.ok(html.includes('data-screen="summaries"'));
  // The home itself never shows a review's words, a topic or what was said.
  for (const text of [home, scripts["summaries.ts"]]) assert.doesNotMatch(text, /guardian_summary|next_step|\.summary\b|\.topic\b|transcript/);
  assert.match(scripts["screens/FamilyHome/FamilyHome.tsx"], /web-only and built from it, ul\.student-sessions/);
});

test("A16's two lines are behind the card's (i), in no paragraph of the card (D84)", () => {
  // Which words are behind it is run in page-behaviour.test.ts (showIntro); how it shows them, in notices.test.ts.
  assert.doesNotMatch(html, /id="session-parent"/, "the line for the parent has no element of its own");
  // A real button, away until there are words behind it: a disclosure whose panel is also its description.
  const button = html.match(/<button[^>]*\bid="card-info"[^>]*>/)?.[0] ?? "";
  assert.match(button, /^<button type="button" class="card-info" id="card-info" aria-label="Sobre Aule" aria-expanded="false" aria-controls="card-info-panel" aria-describedby="card-info-panel" hidden>$/);
  // Its panel comes right after the card, which would cut it, and holds nothing until the page writes it.
  assert.match(sessionHtml(), /id="retry-session" hidden>[^<]*<\/button>\s*<\/div>\s*<div class="card-info-panel" id="card-info-panel" hidden>\s*<div class="card-info-words" id="card-info-words"><\/div>\s*<\/div>/);
  // New words behind it are said once in a status no one sees; the card's own status keeps Aule not arriving.
  assert.match(html, /<p class="sr-only" id="card-info-said" role="status"><\/p>/);
  assert.ok(html.indexOf('id="session-intro"') < html.indexOf('id="card-info-said"'));
});

test("the card's (i) and its panel are drawn flat, in the card's own colours and a size to read (D84)", async () => {
  // Styles checked as data, as the session's sheet is above (D58). Where they are on the screen is measured
  // in test/browser/session-layout.spec.ts and notices.spec.ts.
  const sheet = (await readFile(new URL("screens/LiveSession/Whiteboard.module.css", src), "utf8")).replace(/\/\*[\s\S]*?\*\//g, "");
  const look = (selector: string) => rules(sheet).find(([found]) => found === selector)?.[1] ?? "";
  // A round button of 26 px with no edge of its own, in the title's ink, and an icon of 19 px; the cursor says it explains.
  const button = look(".avatar-card > .card-info");
  assert.match(button, /width: 26px;\s*height: 26px;/);
  assert.match(button, /border: 0;\s*border-radius: 50%;\s*corner-shape: round;\s*background: transparent;\s*color: var\(--ink\);\s*cursor: help;/);
  assert.match(look(".card-info svg"), /width: 19px;\s*height: 19px;\s*fill: none;\s*stroke: currentColor;/);
  // Its panel is over the page, not in it: the card's surface and line, 14 px type, and no shadow.
  const panel = look(".card-info-panel"), words = look(".card-info-words");
  assert.match(panel, /position: fixed;/);
  assert.match(words, /border: 1px solid var\(--line\);\s*border-radius: calc\(12px \* var\(--corner\)\);\s*corner-shape: var\(--corner-shape\);\s*background: var\(--surface\);\s*color: var\(--ink\);/);
  assert.match(words, /font: 400 var\(--text-small\)\/1\.45 var\(--serif\);\s*text-align: left;/);
  assert.doesNotMatch(panel + words + button, /shadow/);
  assert.match(look(".card-info-words strong"), /font-weight: 650;/);
  // The panel's margin takes no press: one beside the words is a press outside them (card-info.ts).
  assert.match(panel, /pointer-events: none;/);
  assert.match(words, /pointer-events: auto;/);
  // It comes in 120 ms, with no animation of its own, and at once for who asks for less motion.
  assert.match(panel, /transition: opacity 120ms ease-out;/);
  const reduced = blocks(sheet, "@media (prefers-reduced-motion: reduce)").join("\n");
  assert.match(reduced, /\.avatar-card > \.card-info,\s*\.card-info-panel \{\s*transition-duration: 0s;/);
  // Under a finger the (i) is 44 px, with no more to see: 9 px more on each side of its 26.
  const coarse = blocks(sheet, "@media (pointer: coarse)").join("\n");
  assert.match(coarse, /\.avatar-card > \.card-info::after \{\s*content: "";\s*position: absolute;\s*inset: -9px;/);
  // With a docent in, the card is theirs: the panel waits with the (i).
  assert.match(look(".avatar-card[data-teacher] + .card-info-panel"), /display: none;/);
});

test("on two columns the conversation's three states are a badge whose words are still there (D85), and on one the card is a scene with none (D90)", async () => {
  // Styles checked as data; what they come to on the screen is measured in test/browser/session-layout.spec.ts.
  const sheet = (await readFile(new URL("screens/LiveSession/Whiteboard.module.css", src), "utf8")).replace(/\/\*[\s\S]*?\*\//g, "");
  const look = (text: string, selector: string) => rules(text).filter(([found]) => found === selector).map(([, body]) => body).join("\n");
  const CONVERSATION = '.tile-state:is([data-cue="listening"], [data-cue="thinking"], [data-cue="speaking"])';
  // A round of 36 px with the icon alone. The words are cut by its edge, not taken from a screen reader:
  // nothing hides the element, and no type is set to nothing.
  const badge = look(sheet, CONVERSATION);
  assert.match(badge, /overflow: hidden;\s*width: 36px;\s*height: 36px;/);
  assert.match(badge, /border-radius: 50%;\s*corner-shape: round;\s*white-space: nowrap;/);
  assert.doesNotMatch(badge, /display: none|visibility|font-size|clip|opacity/);
  assert.match(look(sheet, `${CONVERSATION}::before`), /width: 19px;\s*height: 19px;/);
  assert.match(look(sheet, `${CONVERSATION}::after`), /display: none;/);
  // No other state's words are cut: each keeps them in sight.
  assert.deepEqual(rules(sheet).filter(([found, body]) => found.includes(".tile-state") && /overflow: hidden/.test(body)).map(([found]) => found), [CONVERSATION]);
  // On one column the card is a scene, with a sheet of its own: the title and the states are cut to
  // one px and taken from no screen reader, but for the title while Aule does not arrive, and for
  // where Aule is when there is no bar to talk to say it.
  const scene = (await readFile(new URL("screens/LiveSession/TutorScene.module.css", src), "utf8")).replace(/\/\*[\s\S]*?\*\//g, "");
  const narrow = blocks(scene, "@media (max-width: 900px), (max-height: 500px)").join("\n");
  const unseen = look(narrow, ".avatar-card .tile-state,\n  .avatar-card:not([data-late]) > .session-title");
  assert.match(unseen, /width: 1px;\s*height: 1px;[\s\S]*clip: rect\(0 0 0 0\);/);
  assert.doesNotMatch(unseen, /display: none|visibility|opacity/);
  assert.match(look(narrow, 'main:not(.push-to-talk) .tile-state:is([data-cue="waiting"], [data-cue="initializing"], [data-cue="reconnecting"], [data-cue="left"])'), /clip: auto;/);
  // Nothing on the scene is under 14 px, and nothing moves for who asks for less motion.
  for (const [, size] of scene.matchAll(/font: \d+ ([\d.]+)px/g)) assert.ok(Number(size) >= 14, size);
  const still = blocks(scene, "@media (prefers-reduced-motion: reduce)").join("\n");
  assert.match(still, /\.tutor \.tutor-walk,\s*\.tutor \.tutor-walk \.mascot,\s*\.thinking-dots rect,\s*\.talk\[data-turn\][^{]*\{\s*animation: none;/);
});

test("consent leads to the name, which starts the first session: P12 is folded in, and the grade is the one thing asked with it (D34)", () => {
  assert.doesNotMatch(html, /data-screen="p12"|id="p12-/);
  const name = html.slice(html.indexOf('data-screen="p10-name"'), html.indexOf('data-screen="p14"'));
  assert.match(name, /<button type="submit" class="link" id="child-later" data-i18n="child\.later">Empezar más tarde<\/button>\s*<button type="submit" class="primary" id="child-start" data-i18n="child\.start">Seguir<\/button>/);
  assert.equal(es.child.done, "Listo. Aule ya conoce a {name}.");
  assert.deepEqual([es.child.start, es.common.save], ["Seguir", "Guardar"]);
  for (const id of ["child-grade", "student-grade"]) {
    const field = html.slice(html.indexOf(`<label for="${id}"`)).split("</select>")[0]!;
    assert.match(field, /data-i18n="child\.grade_label">¿En qué grado está\?<\/label>/);
    assert.match(field, /<select id="(?:child|student)-grade" required>\s*<option value(?:="")? disabled selected data-i18n="child\.grade_choose">Elige su grado<\/option>/);
    assert.doesNotMatch(field, /optional|value="later"|prefer_not/);
    assert.equal(field.match(/<option /g)?.length, 12);
  }
  // Asked only after consent: the name screen needs it.
  assert.ok(html.indexOf('data-screen="p04"') < html.indexOf('data-screen="p10-name"'));
});

test("the name is inline on the code screen and never stored on the device (D42)", () => {
  const code = html.slice(html.indexOf('data-screen="p03"'), html.indexOf('data-screen="p04"'));
  assert.match(code, /id="email-name-field" hidden/);
  assert.match(code, /id="email-name" type="text" autocomplete="name" maxlength="120"/);
  // The guardian's name is not kept on the device once the code step is left (privacy): the name field holds
  // what the sign-in holds (Code.tsx), and forgetting the address forgets the name.
  const signIn = createSignIn({ call: async () => assert.fail("forgetting a draft makes no request"), say() {}, go() {}, setAccount() {}, focus() {}, language: () => "es", entryText: (key) => key, clean: (text) => text, returning() {}, later() {} });
  signIn.typeName("Nombre de ejemplo");
  signIn.forgetAddress();
  assert.equal(signIn.state.get().name, "");
  assert.match(scripts["screens/Code/Code.tsx"], /id="email-name"[\s\S]*?value=\{state\.name\}/);
});

test("three optional questions in the family's own words precede study without a separate link in each row", () => {
  assert.doesNotMatch(scripts["screens/FamilyHome/StudentRow.tsx"], /data-interview|student-interview/);
  assert.equal(es.common.save_failed, "No se pudo guardar. Inténtalo otra vez.");
  const { DOMParser } = testWindow();
  const document = new DOMParser().parseFromString(html, "text/html");
  const steps = [...document.querySelectorAll('section[data-screen^="family-"]')];
  assert.deepEqual(steps.map(step => step.getAttribute("data-screen")), ["family-about", "family-hopes", "family-care"]);
  for (const step of steps) {
    assert.ok(step.querySelector(".screen-head [data-back]"));
    assert.ok(step.querySelector(".progress:not(.plain)"));
    assert.equal(step.querySelector('[data-i18n="interview.skip"]')?.textContent, "Omitir por ahora");
    assert.ok(step.querySelector("button.primary"));
    assert.equal(step.querySelectorAll("h2").length, 1);
    assert.equal(step.querySelectorAll(".question-help").length, 1);
    assert.equal(step.querySelectorAll("textarea").length, 1);
    // Nothing to choose from; and the talk button waits for the browser to say it can record.
    assert.equal(step.querySelector("input, select, .family-mic"), null);
  }
});

test("each new state of the first steps names where it comes from in the Figma, or says it is web-only", () => {
  const a05 = scripts["screens/DeviceLobby/DeviceLobby.tsx"];
  assert.match(a05, /Step 2 \(AUL-59, D66\): how to talk with Aule/);
  const session = scripts["screens/LiveSession/LiveSession.tsx"];
  assert.match(session, /A16 Hola, soy Aule \(no longer in the file, only in its version history; no Vigente counterpart\), first run/);
  assert.match(session, /web-only state of the session: Aule did not arrive/);
  assert.match(session, /web-only state of the talk button/);
  assert.match(session, /web-only state of the session: the whiteboard/);
  assert.match(session, /Botón\/Compacto 191:1396/);
});

/** The session's section, from its opening tag to the end screen's. */
const sessionHtml = () => html.slice(html.indexOf('<section class="screen" data-screen="session"'), html.indexOf('data-screen="session-end"'));

test("the session puts Aule's face in its card and what it draws on a whiteboard, which the camera takes while it shows (D30, D58)", () => {
  const session = sessionHtml();
  assert.doesNotMatch(session.match(/<section[^>]*>/)![0], /id="stage"/);
  const { document } = testWindow();
  document.body.innerHTML = session;
  // Aule's card: the title and the clock, the face with the tutor's state, the status line and
  // «Intentar otra vez»; and the (i) after the title, with the status that says its new words (D84).
  const card = document.querySelector("#avatar-card.avatar-card");
  assert.ok(card);
  assert.deepEqual(Array.from(card.children, child => child.id), ["session-title", "card-info", "clock", "teacher-banner", "tutor", "session-intro", "card-info-said", "retry-session"]);
  assert.ok(card.querySelector("#tutor[data-state=waiting] wobnimo-mascot#mascot"));
  assert.ok(card.querySelector('#tutor svg.tutor-landscape[aria-hidden=true][focusable=false]'));
  assert.ok(card.querySelector("p#tutor-state.tile-state[role=status]"));
  // What Aule walks along on one column (D90), with its face, and three dots for what it thinks: pictures alone.
  assert.ok(card.querySelector("#tutor > .tutor-walk > .mascot > wobnimo-mascot#mascot"));
  assert.ok(card.querySelector("#tutor > .tutor-walk > svg.thinking-dots[aria-hidden=true]"));
  // The whiteboard: what the page has to say, over it; its surface; then the tab and the tools the
  // tab opens. The surface holds the stage, the steps' strip and the dialog that enlarges them
  // (board-focus.ts moves the first two into the third), and the exercise's card.
  const board = document.querySelector("#whiteboard.whiteboard");
  assert.ok(board);
  // Before the tab, "Actualizar pizarra" (app.ts, refreshBoard), which hangs at the
  // frame's left as the tab hangs in its middle. After them, the homework the student approved and
  // the tile that swaps it with the board (D59).
  assert.deepEqual(Array.from(board.children, child => child.id || child.className), ["session-notice", "work", "board-reload", "tools-tab", "board-handle", "board-gesture", "tools", "homework-big", "board-swap"]);
  assert.deepEqual(Array.from(board.querySelector(".session-notice")!.children, child => child.id || child.className), ["session-message", "session-help"]);
  assert.ok(board.querySelector('.session-notice [data-message] > #talk-coach[role="status"]'));
  assert.deepEqual(Array.from(board.querySelector(".work")!.children, child => child.id), ["stage", "board-controls", "board-focus", "card"]);
  // The stage holds the board and the camera with its title, its line and its two buttons, in
  // that order: the line takes the keyboard's place right before «Listo».
  const stage = board.querySelector(".work > #stage.stage[data-shows=face]");
  assert.ok(stage);
  // Last, the ways to take a photo of the homework, under the camera's own title (D59).
  assert.deepEqual(Array.from(stage.children, child => child.id), ["board", "camera-title", "camera-aim", "camera-view", "cam-send", "cam-cancel", "photo-choose"]);
  const preview = stage.querySelector("#camera-view[hidden] video#camera");
  assert.ok(preview);
  // Regression: #602. On iPhone the idle video tried to load playback controls even on the sign-in page.
  assert.equal(preview.hasAttribute("autoplay"), false);
  assert.equal(preview.getAttribute("preload"), "none");
  assert.ok(preview.hasAttribute("muted") && preview.hasAttribute("playsinline"));
  const emptyBoard = stage.querySelector("figure#board.board[hidden][aria-live=polite]");
  assert.ok(emptyBoard, "the session board starts hidden");
  assert.ok(emptyBoard.querySelector("#board-drawing:empty"), "there is no initial drawing");
  assert.ok(emptyBoard.querySelector("#board-adjust[hidden]"), "no exercise controls appear until a tutor requests them");
  assert.ok(emptyBoard.querySelector("p#board-narration[hidden]:empty"));
  // Source check kept: what the session drew of the child's work goes with it (teardown holds the whole
  // room and is read for this one call, as for forgetWords above).
  assert.match(bodyOf(scripts["app.ts"], "teardown"), /\$\("board-drawing"\)\.replaceChildren\(\)/);
  assert.doesNotMatch(session, /id="garden(?:-toggle)?"/);
  assert.ok(stage.querySelector("div.camera-view#camera-view[hidden]"));
  // The camera tile, its sentence, the empty board's sentence, the ink sentence and «Modo tinta» (D69) are gone.
  for (const gone of ["board-empty", "camera-off", "tile-label", "pantalla de tinta", "Aquí verás lo que Aule te muestre", "Modo tinta", 'id="device"']) {
    assert.ok(!html.includes(gone), `index.html: ${gone}`);
  }
  // What the stage shows is run in page-behaviour.test.ts (showStage); a new exercise bringing the board
  // back to it in engine-session.test.ts (boardToCard).
  // While the camera shows, a drawing waits under it.
  // The same while the ways to take a photo of the homework show (D59).
  assert.match(css, /\.stage\[data-shows="camera"\] > \.board,\s*\.stage\[data-shows="choose"\] > \.board \{\s*display: none;/);
  // The tools are the six tiles and nothing else: no switch for the team either (D69).
  assert.equal(board.querySelectorAll("#tools > *").length, board.querySelectorAll("#tools > .board-tool[data-tool]").length);
});

test("the device panel's look stays in the build for the board gallery, though no session draws with it (D69)", () => {
  // evals/board/gallery.ts draws each drawing's «aparato» column with the built page's four-greys
  // filter, matched as it matches it, and its .board.device rules. CI does not run the gallery:
  // this keeps a clean-up of what no session uses from taking them.
  assert.match(html, /<filter id="four-greys"[\s\S]*?<\/filter>/);
  assert.match(css, /\.board\.device \{[^}]*aspect-ratio: 800 \/ 480;/);
  assert.match(css, /\.board\.device svg \{[^}]*filter: url\("#four-greys"\);/);
});

test("a session is left through the board's tools: «Terminar» is in the page for «Salir» to press, out of sight and of a keyboard's way (D58)", () => {
  const session = sessionHtml();
  // Hidden as written, so no Tab reaches it and Space on it cannot end a session; nothing in the
  // page shows it. session-tools.test.ts runs «Salir» pressing it, and
  // test/browser/session-screen.spec.ts the question it asks, in a browser.
  assert.match(session, /<button type="button" class="compact" id="end" hidden>Terminar<\/button>/);
  const { document } = testWindow();
  document.body.innerHTML = session;
  // «Salir» is the last of the six tools, in the owner's order (FIGMA.md D58).
  assert.deepEqual(Array.from(document.querySelectorAll("#tools [data-tool]"), tool => tool.getAttribute("data-tool")), ["camera", "print", "replay", "expand", "upload", "exit"]);
  // The question it asks is as it was.
  assert.ok(document.querySelector("dialog#end-confirm #end-keep") && document.querySelector("dialog#end-confirm #end-yes"));
  // Every rule for exactly this selector, wherever it is in the sheet.
  const row = (selector: string) =>
    rules(css)
      .filter(([found]) => found.replace(/\/\*[\s\S]*?\*\//g, "").trim() === selector)
      .map(([, body]) => body)
      .join("\n");
  // The clock is in Aule's card, small and quiet at the end of the title's row.
  assert.ok(document.querySelector("#avatar-card > #session-title + #card-info + #clock"));
  assert.match(row(".avatar-card"), /grid-row: 1;/);
  assert.match(row(".avatar-card > .session-title"), /grid-column: 1;[\s\S]*color: var\(--ink\);\s*font: 650 15px\/1\.3 var\(--serif\);/);
  assert.match(row(".avatar-card > .clock"), /grid-column: 2;\s*justify-self: end;[\s\S]*color: #29465b;[\s\S]*font-variant-numeric: tabular-nums;/);
  const two = css.match(/@media \(min-width: 901px\), \(min-width: 560px\) and \(max-width: 900px\) and \(max-height: 639px\) \{((?:[^{}]*\{[^{}]*\})+)\s*\}/)?.[1] ?? "";
  assert.match(two, /\.avatar-card \{\s*grid-column: 2;\s*grid-row: 1;/);
});

test("nothing the session's sheets set is under the scale's small step (D58)", async () => {
  // A child reads all of it. The names over the bubbles were 11 px, «Reportar» and the title 12,
  // the tools' words and the tabs 13: the smallest type of the product, on the child's own screen.
  const pixels = (declaration: string) => {
    // The size comes first in the shorthand, before its line height.
    const [, value, unit] = declaration.match(/(\d*\.?\d+)(px|rem)\b/) ?? [];
    return value === undefined ? Infinity : Number(value) * (unit === "rem" ? 16 : 1);
  };
  for (const name of ["Whiteboard", "LiveSession", "Notebook"]) {
    const sheet = (await readFile(new URL(`screens/LiveSession/${name}.module.css`, src), "utf8")).replace(/\/\*[\s\S]*?\*\//g, "");
    const small = [...sheet.matchAll(/font(?:-size)?:[^;{}]*;/g)]
      .map(([found]) => found)
      .filter((found) => found.includes("var(--text-caption)") || pixels(found) < 14);
    assert.deepEqual(small, [], `${name}.module.css`);
  }
});

test("«Mostrar mi tarea» shows what the camera sees on this device first; «Listo» sends one picture, «Cancelar» and the wait turn it off (D31)", () => {
  const session = sessionHtml();
  assert.match(session, /<button type="button" class="compact" id="cam" hidden><span class="icon" data-icon="videocam" aria-hidden="true"><\/span>Tómale foto a tu cuaderno o libro<\/button>/);
  // A status, never hidden, only empty; it takes the keyboard's place as the camera opens.
  assert.match(session, /<p class="camera-aim" id="camera-aim" role="status" tabindex="-1"><\/p>/);
  assert.match(session, /<button type="button" class="ink-button send" id="cam-send" hidden>Listo<\/button>/);
  assert.match(session, /<button type="button" class="ink-link" id="cam-cancel" hidden>Cancelar<\/button>/);
  // What the camera's buttons, the wait, the focus and the publish do is run in camera-aim.test.ts; the
  // coach waiting while the child aims, in page-behaviour.test.ts (showCoach).
  // Source check kept: a camera the child was pointing goes off with the session. teardown() holds the
  // whole room, so it is read for the calls that stop the camera and hide what it saw.
  const teardown = bodyOf(scripts["app.ts"], "teardown");
  assert.match(teardown, /aimTrack\?\.stop\(\)/);
  assert.match(teardown, /\$\("camera-view"\)\.hidden = true/);
});

test("the chip under Aule's face says whose turn it is, and follows the hold", () => {
  // What the chip says for each state and each moment of a held turn is run in page-behaviour.test.ts
  // (setTutorState); talk-reconnect.test.ts runs the hold itself through showTalk and stopTalking.
  // With an open microphone its switch stands in the bar's place, hidden until then.
  const actions = sessionHtml().slice(sessionHtml().indexOf('<div class="session-actions">'), sessionHtml().indexOf('<div class="talking">'));
  assert.match(actions, /id="talk"[\s\S]+<button type="button" class="compact" id="mic" hidden/);
  // A state with nothing to say (Aule did not arrive: the title says so) has no chip.
  assert.match(css, /\.tile-state:empty \{\s*display: none;/);
});

test("the session's typed message has its send button, whose word follows the student's language", () => {
  // The session's words are written through write() and writeWords(), which mark each element with the
  // language they are in: page-behaviour.test.ts runs them; i18n.test.ts holds every key to the Spanish.
  assert.match(sessionHtml(), /<button type="submit" class="compact" id="type-send">Enviar<\/button>/);
});

test("a camera the session cannot use says so to the child, and under it, smaller and not live, what an adult can do (D33)", () => {
  const help = sessionHtml().match(/<p[^>]*\bid="session-help"[^>]*>/)?.[0] ?? "";
  assert.match(help, /class="device-note session-help"/);
  assert.doesNotMatch(help, /role=|aria-live/, "the message line above it is the alert");
  assert.ok(sessionHtml().indexOf("data-message") < sessionHtml().indexOf('id="session-help"'));
  // What is said, and the adult's line going with the child's, is run in camera-aim.test.ts (cameraTrouble)
  // and page-behaviour.test.ts (showMessage).
});

// Space holding to talk and never pressing the camera's buttons is run in page-behaviour.test.ts.

test("the board gives a drawing and the camera the room they need, and the camera shows all of its frame (D30, D31, D58)", () => {
  const media = [...css.matchAll(/@media ([^{]+)\{((?:[^{}]*\{[^{}]*\})+)\s*\}/g)].map(([, query, body]) => [query.trim(), body]);
  const block = (query: string) => media.filter(([found]) => found === query).map(([, body]) => body).join("\n");
  // A rule by its selector, past the comment before it.
  const rule = (selector: string) => rules(css).find(([found]) => found.replace(/\/\*[\s\S]*?\*\//g, "").trim() === selector);
  // The preview is the whole frame, letterboxed in its viewfinder: the child aims with what Aule gets.
  const [, video] = rule(".camera-view video") ?? [];
  assert.match(video ?? "", /object-fit: contain;/);
  // On one column the board is the screen's width less the frame and its fillet, at 800 × 480's
  // shape, and what a drawing has under it (a hint, a widget's «Listo») adds its own rows: the drawing
  // is never made smaller for them, the surface scrolls. test/browser/session-screen.spec.ts measures it.
  assert.match(rule(".work > .stage")?.[1] ?? "", /flex: none;\s*min-height: calc\(\(100vw - 2 \* \(var\(--edge\) \+ var\(--frame\) \+ 1px\)\) \* 0\.6\);/);
  assert.match(rule(".work > .stage .board svg")?.[1] ?? "", /height: auto;/);
  // On two columns the drawing takes what an exercise's card leaves of the surface.
  const two = block("(min-width: 901px), (min-width: 560px) and (max-width: 900px) and (max-height: 639px)");
  assert.match(two, /\.work > \.stage \{\s*flex: 1 1 0;\s*min-height: min\(100%, 200px\);/);
  assert.match(two, /\.work > \.stage \.board svg \{\s*height: 100%;/);
  // While the child aims on one column the camera has the room: the viewfinder takes what the
  // screen leaves, up to a square, the card waits and the conversation keeps its newest words.
  const one = block("(max-width: 900px) and (min-height: 640px), (max-width: 559px)");
  assert.match(one, /\.stage\[data-shows="camera"\] > \.camera-view \{\s*height: clamp\(160px, min\(calc\(100vw - 2 \* \(var\(--edge\) \+ var\(--frame\) \+ 1px\) - 32px\), calc\(100vh - 520px\)\), 520px\);/);
  assert.match(one, /\.screen\[data-screen="session"\]\[data-board-panel\] \{\s*--chat-least: 86px;/);
  // On a short phone the conversation steps aside while the child aims: what the camera sees is 160 px or more.
  const short = block("(max-width: 559px) and (max-height: 620px)");
  // There the conversation keeps 160 px, so the rows fit a 375 × 553 screen and the board shows its drawing.
  assert.match(short, /\.screen\[data-screen="session"\] \{\s*--chat-least: 160px;/);
  assert.match(short, /\[data-board-panel="camera"\] \.talking \{\s*display: none;/);
  assert.match(short, /\.stage\[data-shows="camera"\] > \.camera-view \{\s*height: clamp\(160px, calc\(100vh - 400px\), 520px\);/);
  // While the board takes an answer it has the same room; the page marks it, as :has() is missing
  // before Safari 15.4 (board-answer.ts). test/browser/board-finger.spec.ts measures it.
  assert.match(one, /html\[data-answering\] \.screen\[data-screen="session"\] \{\s*--chat-least: 86px;/);
  // At its least the conversation is its box to type in alone: a strip of its list cut its last line.
  assert.match(css, /\.session-chat \{[^}]*container: chat \/ size;/);
  assert.match(css, /@container chat \(max-height: 140px\) \{[^{}]*\.talking \.session-chat #transcript \{\s*flex: 0 0 0px;\s*min-height: 0;\s*padding-block: 0;\s*overflow: hidden;/);
  assert.match(one, /\.stage\[data-shows="camera"\] ~ \.card \{\s*display: none;/);
  // Under 901 px, and on a screen up to 900 px tall, the card's line steps aside while a drawing or the
  // camera shows: out of sight, not out of the tree, since it is a status.
  const aside = block("(max-width: 900px), (max-height: 900px)");
  assert.match(aside, /:has\(\.stage:not\(\[data-shows="face"\]\)\) \.session-intro:not\(:empty\) \{[^}]*clip: rect\(0 0 0 0\);/);
  const [, lines] = aside.match(/\.session-intro:not\(:empty\) \{([^}]*)\}/) ?? [];
  assert.ok(lines);
  assert.doesNotMatch(lines, /display: none/);
  // What the page has to say takes no row, full or empty: it floats over the top of the board, in
  // its middle, and takes no press, so the board starts right under the page's edge and stays there.
  assert.match(rule(".session-notice")?.[1] ?? "", /position: absolute;\s*top: 12px;\s*left: 50%;[\s\S]*max-width: min\(560px, calc\(100% - 32px\)\);\s*pointer-events: none;/);
});

test("the session is the screen's height: the board's page scrolls inside its frame, the conversation in its own box, and a card is never cut (D30, D58)", () => {
  const session = sessionHtml();
  const at = (text: string) => session.indexOf(text);
  // Aule's card, then the board's column with an engine's route over the whiteboard, the bar to
  // talk, the conversation, and last «Terminar», which nothing shows.
  for (const [before, after] of [
    ['id="avatar-card"', '<div class="session-body" id="session-body">'],
    ['<div class="session-body" id="session-body">', 'id="route"'],
    ['id="route"', 'id="whiteboard"'],
    ['id="whiteboard"', '<div class="work">'],
    ['<div class="work">', 'id="card"'],
    ['id="card"', 'id="board-reload"'],
    ['id="board-reload"', 'id="tools-tab"'],
    ['id="tools-tab"', 'id="tools"'],
    ['id="tools"', 'id="homework-big"'],
    ['id="homework-big"', 'id="board-swap"'],
    ['id="board-swap"', 'id="homework-review"'],
    ['id="homework-review"', '<div class="session-actions">'],
    ['<div class="session-actions">', '<div class="talking">'],
    ['<div class="talking">', 'id="end"'],
  ]) {
    assert.ok(at(before) !== -1 && at(before) < at(after), `${before} before ${after}`);
  }
  const rule = (selector: string) =>
    rules(css)
      .filter(([found]) => found.replace(/\/\*[\s\S]*?\*\//g, "").trim() === selector)
      .map(([, body]) => body)
      .join("\n");
  const media = [...css.matchAll(/@media ([^{]+)\{((?:[^{}]*\{[^{}]*\})+)\s*\}/g)].map(([, query, body]) => [query.trim(), body]);
  const block = (query: string) => media.filter(([found]) => found === query).map(([, body]) => body).join("\n");
  // The screen's height, in four rows on one column: Aule's card, the board, which takes what it
  // holds and gives up its own first, the conversation, which keeps its least and takes the rest,
  // and the bar to talk. The card, the board's tab and the bar are outside what scrolls, so the
  // clock, the way to «Salir» and the bar stay in sight.
  const screen = rule('.screen[data-screen="session"]');
  assert.match(screen, /grid-template-rows: max-content minmax\(144px, auto\) minmax\(var\(--chat-least\), 1fr\) max-content;/);
  // Safari before 15.4 gets the window's inner height from app.ts (--viewport) before dvh.
  assert.match(screen, /height: 100vh;[\s\S]*?height: var\(--viewport, 100vh\);\s*height: 100dvh;/);
  assert.match(rule(".session-body"), /display: flex;\s*flex-direction: column;/);
  assert.doesNotMatch(rule(".session-body"), /overflow/);
  assert.doesNotMatch(rule(".whiteboard"), /overflow/);
  // What the board holds is one page, which scrolls inside the frame: the frame and its tab stay.
  assert.match(rule(".work"), /overflow-y: auto;[\s\S]*scroll-padding-block: 8px;/);
  // The conversation scrolls in its own box, at every size; nothing pins it to a share of the
  // screen, nor sticks a part of the session over another. The keypad's field and the steps' strip
  // stick within the board. «Listo» has its own row below the drawing (board-finger.spec.ts).
  assert.match(rule(".talking #transcript"), /flex: 1 1 0;[\s\S]*overflow-y: auto;/);
  assert.doesNotMatch(css, /max-height: 50vh/);
  const sticky = rules(css).filter(([, body]) => /position: sticky/.test(body)).map(([selector]) => selector).sort();
  assert.deepEqual(sticky, [
    "#family-sidebar",
    ".board-answer > .keypad-field",
    ".family-bar",
    ".whiteboard[data-review] .work > .board-controls",
    // On a phone, the exam's two buttons stay under the thumb (D86).
    '[data-screen="exam"] .exam-foot',
  ]);
  // A card is always whole: it neither shrinks nor scrolls in a box of its own.
  const [, card] = rules(css).find(([found]) => found.replace(/\/\*[\s\S]*?\*\//g, "").trim() === ".work > .card") ?? [];
  assert.match(card ?? "", /^\s*flex: none;/);
  assert.doesNotMatch(css, /\.card \{[^}]*overflow/);
  // Two columns: the board and the bar on the left, Aule's card and the conversation on the
  // right, each column the screen's height.
  const two = block("(min-width: 901px), (min-width: 560px) and (max-width: 900px) and (max-height: 639px)");
  assert.match(two, /grid-template-rows: auto minmax\(0, 1fr\) auto;/);
  assert.match(two, /\.session-body \{\s*grid-column: 1;\s*grid-row: 1 \/ 3;/);
  assert.match(two, /\.talking \{\s*grid-column: 2;\s*grid-row: 2 \/ 4;/);
  assert.match(two, /\.whiteboard \{\s*flex: 1 1 0;/);
  assert.doesNotMatch(two, /\.talking \{[^}]*overflow/);
  // Aule's face keeps its box in its card, and a smaller one where room is short: on one column and
  // on a phone on its side. A laptop's short window (1366 × 768 under a browser's bars) is two
  // columns over 500 px tall, and keeps the sketch's card and the homework's tile in the corner.
  assert.match(rule(".mascot"), /width: 148px;\s*height: 120px;/);
  const short = block("(max-width: 900px), (max-height: 500px)");
  assert.match(short, /\.avatar-card:not\(\[data-teacher\]\) \{\s*--scene: 94px;\s*--face: 90px;/);
  assert.match(short, /\.tutor \.mascot \{[^}]*width: var\(--face\);\s*height: var\(--face\);/);
  assert.match(short, /\.board-swap:not\(\[hidden\]\) \{\s*right: 0;\s*bottom: 0;/);
  // As a tile in the board's corner it would stand over the end of the steps' strip, which stops short of it.
  assert.match(css, /@media \(min-width: 901px\) and \(min-height: 501px\) \{\s*\.whiteboard:has\(> \.board-swap:not\(\[hidden\]\)\) \.work > \.board-controls \{\s*padding-inline-end: 116px;/);
  assert.equal(block("(max-width: 900px), (max-height: 639px)"), "");
  // On a screen up to 900 px tall the card's line steps aside for an exercise's card.
  assert.match(block("(max-width: 900px), (max-height: 900px)"), /:has\(#card:not\(\[hidden\]\)\) \.session-intro:not\(:empty\),/);
  // Two columns on a screen up to 900 px tall: the card's two boxes share a row, and «Responder»
  // one with its note, so a 768 px laptop shows the drawing, the question and its answer at once.
  const laptop = block("(min-width: 901px) and (max-height: 900px)");
  assert.match(laptop, /\.card form \{\s*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/);
  assert.match(laptop, /\.card form:has\(#explanation-line:not\(\[hidden\]\)\) > :is\(#answer-line, #explanation-line\),/);
});

// Where the session scrolls, a new exercise and answers to tap come into sight, and the conversation follows
// until the student goes up: page-behaviour.test.ts runs showFromTheTop, showChoices and the list's own
// listeners; engine-session.test.ts runs presentCard bringing a new exercise to the top.

test("the team's link goes to the team's console, and the page names no other way to it", () => {
  // Source check kept: a family's page never calls the team's API; any script could, so all are read.
  assert.ok(!files.includes("admin.html") && !files.includes("admin.js") && !files.includes("pilot.js"), "the panel's files are gone");
  const link = html.match(/<a [^>]*id="team-panel"[^>]*>[\s\S]*?<\/a>/)?.[0] ?? "";
  // Hidden as written: family-navigation.ts shows it to the team alone.
  assert.ok(link.startsWith('<a id="team-panel" href="https://admin.meetaule.com/" hidden>'), link);
  assert.match(link, /data-i18n="account.team">Panel del equipo</);
  // No other «admin» is on the page: families who need help write to support@.
  assert.deepEqual([...new Set(html.match(/[\w.:/-]*admin[\w.:/@-]*/g))].sort(), ["https://admin.meetaule.com/"]);
  for (const [name, text] of Object.entries(scripts)) assert.doesNotMatch(text, /api\/admin|["'`]admin["'`]/, name);
});
