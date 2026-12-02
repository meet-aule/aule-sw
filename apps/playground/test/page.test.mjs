// The page as files: what it looks like is checked in a browser, but what it
// must never do again (an Andean layer, a font from elsewhere, a log line, a
// module cycle, motion for those who asked for less) is checked here.
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { posix, sep } from "node:path";
import { test } from "node:test";

import es from "../public/words/es.js";
import en from "../public/words/en.js";

const pub = new URL("../public/", import.meta.url);
const files = await readdir(pub);
const read = (name) => readFile(new URL(name, pub), "utf8");
const html = await read("index.html");
const css = await read("style.css");
const guides = { es: await read("guia.html"), en: await read("guide.html") };
const ownScripts = (await readdir(pub, { recursive: true }))
  .filter((name) => name.endsWith(".js"))
  .map((name) => name.split(sep).join("/"));
const scripts = Object.fromEntries(await Promise.all(ownScripts.map(async (name) => [name, await read(name)])));

/** The body of every block that starts with `opening`, braces and all. */
function blocks(text, opening) {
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
  // Pixel rendering is reserved for the session mascot and the lobby's reading cuy.
  assert.equal(css.split("pixelated").length - 1, 2);
  assert.match(css, /#a05-title::after \{[^}]*cuy-read\.png[^}]*image-rendering: pixelated;/);
  assert.match(css, /\.face-box\.pixels > wobnimo-mascot \{[^}]*image-rendering: pixelated;/);
  assert.ok(!/class="dancers"|signin-tabs|signin-mascot/.test(html));
  assert.match(html, /<link rel="icon" href="icon\.svg"/);
  assert.match(html, /<link rel="apple-touch-icon" href="apple-touch-icon\.png"/);
  assert.match(html, /<link rel="manifest" href="manifest\.webmanifest"/);
  for (const icon of ["icon.svg", "apple-touch-icon.png", "icon-192.png", "icon-512.png", "icon-maskable-512.png"]) {
    assert.ok(files.includes(icon), icon);
  }
});

test("the page's fonts are its own: Inter and Source Serif 4 from fonts/, nothing from elsewhere", async () => {
  const urls = [...css.matchAll(/url\(\s*["']?([^"')]+)/g)].map(([, url]) => url);
  assert.ok(urls.length > 0);
  for (const url of urls) assert.ok(url.startsWith("data:") || url.startsWith("#") || /^[\w./-]+$/.test(url), url);
  const faces = blocks(css, "@font-face");
  const face = (family, file) => faces.some((body) => body.includes(`font-family: "${family}"`) && body.includes(`url("fonts/${file}")`));
  assert.ok(face("Inter", "sans.woff2"));
  assert.ok(face("Inter", "sans-italic.woff2"));
  assert.ok(face("Source Serif 4", "serif.woff2"));
  assert.ok(face("Source Serif 4", "serif-italic.woff2"));
  // The brand site's handwriting, for the sign-in's eyebrow: the file and its licence are the page's own.
  assert.ok(face("Caveat", "caveat-semibold-latin.woff2"));
  assert.ok((await readdir(new URL("fonts/", pub))).includes("OFL-caveat.txt"));
  assert.doesNotMatch(html + css, /fonts\.googleapis|fonts\.gstatic|fonts\.bunny/);
  assert.match(css, /--sans: "Inter"/);
});

test("motion stops for those who ask for less: the screens change without moving", () => {
  const reduced = blocks(css, "@media (prefers-reduced-motion: reduce)").join("\n");
  assert.match(reduced, /\.screen\.arrive/);
  assert.match(reduced, /\.screen\.return/);
  assert.match(reduced, /animation: none/);
  assert.match(reduced, /\.orb/, "the tutor's dot stays still too, as before");
  // A05's bar and the talk button's change without easing, and the coach line appears at once.
  for (const [selector, what] of [
    [/\.level span/, "transition: none"],
    [/\.talk-level span/, "transition: none"],
    [/\.talk-coach/, "animation: none"],
  ]) {
    const rule = [...reduced.matchAll(/([^{}]+)\{([^{}]*)\}/g)].find(([, found]) => selector.test(found));
    assert.ok(rule, String(selector));
    assert.match(rule[2], new RegExp(what), String(selector));
  }
});

test("the page's scripts log nothing", () => {
  for (const [name, text] of Object.entries(scripts)) assert.doesNotMatch(text, /\bconsole\./, name);
});

test("no inline script and no style attribute in the page, so the policy stays strict", () => {
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/);
  assert.doesNotMatch(html, /\sstyle="/);
  assert.doesNotMatch(html, /\son[a-z]+="/, "no inline handlers");
  const loaded = [...html.matchAll(/<script[^>]*\bsrc="([^"]+)"/g)].map(([, src]) => src);
  // The language first: it is settled, and the markup written in it, before any other script draws a word.
  // The face's engine last: the session's script asks first whether this browser can draw a face (face.test.mjs).
  assert.deepEqual(loaded, ["language.js", "signin.js", "onboarding.js", "home.js", "livekit-client.js", "app.js", "wobnimo.js"]);
});

test("the page's own modules import each other without a cycle, as the plan draws them", () => {
  const graph = Object.fromEntries(
    Object.entries(scripts).map(([name, source]) => {
      const imports = [...source.matchAll(/\b(?:from|import)\s+["'](\.\.?\/[^"'\s]+\.js)["']/g)];
      return [name, imports.map(([, path]) => posix.join(posix.dirname(name), path))];
    }),
  );
  // The page's words: one file a language, which i18n.js alone reads; whoever says a word asks it.
  assert.deepEqual(graph["words/es.js"], []);
  assert.deepEqual(graph["words/en.js"], []);
  assert.deepEqual(graph["i18n.js"], ["words/es.js", "words/en.js"]);
  for (const [name, deps] of Object.entries(graph)) {
    if (name !== "i18n.js") assert.ok(!deps.some((dep) => dep.startsWith("words/")), `${name} asks i18n.js for its words`);
  }
  // Which language shows is settled by a script of its own, which leans on the words and nothing else.
  assert.deepEqual(graph["language.js"], ["i18n.js"]);
  assert.deepEqual(graph["screens.js"], ["steps.js", "i18n.js"]);
  assert.deepEqual(graph["steps.js"], ["i18n.js"]);
  assert.deepEqual(graph["students.js"], ["i18n.js"]);
  assert.deepEqual(graph["session-messages.js"], ["i18n.js"]);
  // The first steps' words are the page's, asked for in the student's language, and nothing else.
  assert.deepEqual(graph["first-steps.js"], ["i18n.js"]);
  // The home's lines about a student's sessions are pure words and arithmetic.
  assert.deepEqual(graph["summaries.js"], ["i18n.js"]);
  assert.deepEqual([...graph["signin.js"]].sort(), ["i18n.js", "screens.js", "steps.js", "students.js"]);
  // The name screen hands the browser to the child as the home does (home.js handOff).
  assert.deepEqual([...graph["onboarding.js"]].sort(), ["home.js", "i18n.js", "screens.js", "steps.js", "students.js"]);
  assert.deepEqual(graph["home-menu.js"], []);
  assert.deepEqual([...graph["billing.js"]].sort(), ["i18n.js", "screens.js", "students.js"]);
  assert.deepEqual([...graph["home.js"]].sort(), ["billing.js", "first-steps.js", "home-menu.js", "i18n.js", "practice-intent.js", "reviews.js", "screens.js", "steps.js", "students.js", "summaries.js"]);
  assert.deepEqual(graph["practice-intent.js"], ["teaching-resources.js"]);
  // Aule's face, the cuy and its pixels, is data and arithmetic: the session's page is all that takes them.
  assert.deepEqual(graph["cuy.js"], []);
  assert.deepEqual(graph["pixels.js"], []);
  assert.deepEqual(graph["board.js"], ["board-scene.js"]);
  assert.deepEqual(graph["board-scene.js"], []);
  assert.deepEqual([...graph["visuals.js"]].sort(), ["board-scene.js", "choices.js", "i18n.js"]);
  assert.deepEqual(graph["board-rpc.js"], []);
  assert.deepEqual([...graph["app.js"]].sort(), ["board-focus.js", "board-history.js", "board-print.js", "board-rpc.js", "board-scene.js", "board.js", "choices.js", "cuy.js", "first-steps.js", "home.js", "i18n.js", "lobby-entry.js", "pixels.js", "right-answer.js", "screens.js", "session-messages.js", "tutor-gone.js", "visuals.js"]);
  // The answers to tap are drawn from what the tutor sent, with the words they are handed.
  assert.deepEqual(graph["choices.js"], []);
  // The tutor's message that an answer was found right is read on its own.
  assert.deepEqual(graph["right-answer.js"], []);
  // Whether the tutor left for good is the platform's word, asked for by the page.
  assert.deepEqual(graph["tutor-gone.js"], []);
  // And none, followed through, comes back to itself.
  const visiting = new Set();
  const done = new Set();
  const walk = (name, path) => {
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

test("storage is limited to sign-in, the language choice and a public activity selected for this tab", () => {
  for (const [name, text] of Object.entries(scripts)) {
    if (!["signin.js", "language.js", "practice-intent.js"].includes(name)) assert.doesNotMatch(text, /localStorage|sessionStorage/, name);
  }
  const practice = scripts["practice-intent.js"];
  assert.doesNotMatch(practice, /localStorage|document\.cookie/);
  assert.equal((practice.match(/\.setItem\(/g) ?? []).length, 1);
  assert.match(practice, /if \(teachingResource\(id, "es"\)\) page\.sessionStorage\.setItem\(KEY, id\)/);
  // The language a person chose is the one other thing kept: read and written once each, guarded, under
  // a key of its own, and never removed or sent. Nothing about who they are goes with it.
  const picker = scripts["language.js"];
  assert.equal(picker.match(/localStorage\.|sessionStorage/g).length, 2);
  assert.match(picker, /try \{\s*return localStorage\.getItem\(KEPT\);\s*\} catch/);
  assert.match(picker, /try \{\s*localStorage\.setItem\(KEPT, code\);\s*\} catch/);
  assert.match(picker, /const KEPT = "aule\.language";/);
  assert.doesNotMatch(picker, /fetch\(|document\.cookie|removeItem/);
  // Written only when the person picks a language, or leaves to sign in with the one their link asked for.
  assert.equal(picker.match(/\bkeep\(/g).length, 3, "its definition and those two");
  assert.match(bodyOf(picker, "choose"), /keep\(code\);/);
  assert.match(picker, /if \(linked && event\.target\.closest\?\.\("a\[data-provider\]\[href\]"\)\) keep\(linked\);/);
  const signin = scripts["signin.js"];
  // Only local storage remains, accessed through guarded helpers; no identity is persisted.
  assert.equal(signin.match(/localStorage|sessionStorage/g).length, 1);
  for (const use of [/\.getItem\(/g, /\.setItem\(/g, /\.removeItem\(/g]) assert.equal(signin.match(use).length, 1, String(use));
  assert.match(signin, /try \{\s*return store\(\)\.getItem\(key\);\s*\} catch/);
  assert.match(signin, /try \{\s*store\(\)\.setItem\(key, value\);\s*\} catch/);
  assert.match(signin, /try \{\s*store\(\)\.removeItem\(key\);\s*\} catch/);
});

test("Google's sign-in script is fetched only where a guardian signs in, never on signed-in family or student screens", () => {
  // Not preloaded and not loaded by the page: a student's session never asks Google for anything.
  assert.doesNotMatch(html, /accounts\.google\.com|gsi\/client/);
  for (const [name, text] of Object.entries(scripts)) {
    if (name !== "signin.js") assert.doesNotMatch(text, /accounts\.google\.com/, name);
  }
  const signin = scripts["signin.js"];
  // One function fetches it, and nothing at the top of the module does.
  assert.equal(signin.match(/\bloadGoogleScript\(\)/g).length, 2, "its definition and one call");
  assert.match(blocks(signin, "function needGoogle()")[0], /\bloadGoogleScript\(\)/);
  // The shared entry is now the sign-in screen; the provider-cookie notice stays beside it (D42).
  const asked = (text) => (text.match(/\bneedGoogle\b/g) ?? []).length;
  const guardian = asked(blocks(signin, 'onShow("p01"')[0]);
  assert.equal(guardian, 1);
  assert.equal(asked(signin), guardian + 1, "the definition and the shared entry, nothing else");
  assert.doesNotMatch(signin, /onShow\("c01"/);
  // And it does nothing for a family that is already signed in.
  assert.match(blocks(signin, "function needGoogle()")[0], /account\.signed_in/);
});

/** Every innermost rule of a stylesheet: [what comes before its brace, its body]. */
const rules = (text) => [...text.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => [selector.trim(), body]);

test("what is kept about a child is the parent's to choose: one optional box shows before «Autorizo», not ticked for them (D5)", () => {
  const panel = html.match(/<div class="keep-panel" id="keep-panel"[^>]*>/)?.[0];
  assert.ok(panel, "P04 has the panel");
  assert.doesNotMatch(panel, /\bhidden\b/, "the panel shows from the start");
  assert.match(html, /id="keep-toggle"[^>]*aria-expanded="true"/);
  const box = (id) => html.match(new RegExp(`<input[^>]*id="${id}"[^>]*>`))?.[0] ?? "";
  // Remembering between sessions and the written conversation both start unticked, on P04 as in the
  // editor: consent is the parent's own tick (Ley 29733, DS 016-2024-JUS), never one made for them.
  for (const id of ["keep", "student-remembers", "student-transcripts"]) {
    assert.match(box(id), /type="checkbox"/, id);
    assert.doesNotMatch(box(id), /\bchecked\b/, `${id} is not ticked by default`);
  }
  // The parent's own consent is never ticked for them.
  assert.match(box("consent"), /type="checkbox"/, "P04's box");
  assert.doesNotMatch(box("consent"), /\bchecked\b/, "P04's box is not ticked by default");
  assert.ok(html.indexOf('id="keep-panel"') < html.indexOf('id="consent-ok"'), "the choice comes before «Autorizo»");
  // Two boxes on P04, not three: the required consent and one optional choice for both.
  const p04 = html.slice(html.indexOf('id="consent-form"'), html.indexOf('id="consent-ok"'));
  assert.equal(p04.match(/type="checkbox"/g)?.length, 2);
  // And the onboarding sets them back to those defaults, and open, each time it starts again;
  // the editor shows a choice ticked only where the family made it.
  assert.match(scripts["onboarding.js"], /const DEFAULTS = \{ remembers: false, keepsTranscripts: false \};/);
  assert.match(scripts["students.js"], /\$\("student-remembers"\)\.checked = student\.remembers === true;/);
  assert.match(scripts["onboarding.js"], /\$\("keep-panel"\)\.hidden = false;/);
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
  const settle = Number(scripts["screens.js"].match(/const SETTLE_MS = \{ a05: (\d+) \}/)?.[1]);
  assert.ok(settle >= 1000, `A05 waits ${settle} ms`);
});

test("a control reached by Tab is scrolled clear of the cookie notice", () => {
  const [, root] = rules(css).find(([selector]) => selector.endsWith("html")) ?? [];
  assert.match(root ?? "", /scroll-padding-bottom: var\(--notice-room\)/);
});

/** The body of `function name(…)` in a script, past its parameters, which may hold braces of their own. */
function bodyOf(text, name) {
  const start = text.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `function ${name}`);
  let i = text.indexOf("(", start);
  for (let depth = 0; i < text.length; i++) {
    if (text[i] === "(") depth += 1;
    else if (text[i] === ")" && --depth === 0) break;
  }
  return blocks(text.slice(i), "{")[0];
}

test("a session started from an A05 reached past A04 is asked what it is for on A04 before api/session is (D22)", () => {
  // After a reload, a student whose session is still open comes to A05 past A04. Carrying that
  // session on keeps its purpose; starting another, or one from an A05 whose session closed
  // meanwhile, has none yet, so A04 asks it first, in A05's place.
  const app = scripts["app.js"];
  const start = bodyOf(app, "startSession");
  const asks = start.indexOf('if (!purposeAsked()) return go("a04", { replace: true });');
  assert.notEqual(asks, -1, "a start with no purpose goes to A04");
  assert.ok(start.indexOf("showRecoverable(null);") < asks, "after the open session is closed");
  assert.ok(asks < start.indexOf('fetch("api/session"'), "before api/session is asked for a session");
  // A tile («No lo sé» among them) is an answer; a platform that keeps no subjects asks nothing.
  assert.match(scripts["home.js"], /export function purposeAsked\(\) \{\s*return kind !== undefined \|\| subjectsKept\(\) === null;\s*\}/);
  // «Seguir con la sesión» carries the session on with its own purpose: A04 is not asked again.
  const resume = bodyOf(app, "resumeSession");
  assert.doesNotMatch(resume, /purposeAsked|"a04"/);
});

test("a session's words go with it: the conversation, the card and anything half typed are emptied when it ends and on signing out", () => {
  const app = scripts["app.js"];
  const forget = bodyOf(app, "forgetWords");
  assert.match(forget, /\$\("transcript"\)\.replaceChildren\(\);/);
  assert.match(forget, /lines\.clear\(\);/);
  assert.match(forget, /heldLines = \[\];/);
  assert.match(forget, /\$\("route"\)\.replaceChildren\(\);/);
  assert.match(forget, /for \(const id of \["card-title", "card-statement", "card-help"\]\) \$\(id\)\.textContent = "";/);
  // Every field the session has is emptied, so one added later is too or this fails.
  const session = html.slice(html.indexOf('data-screen="session"'), html.indexOf('data-screen="session-end"'));
  const fields = [...session.matchAll(/<(?:input|textarea)\b[^>]*\bid="([^"]+)"/g)].map(([, id]) => id).sort();
  assert.deepEqual(fields, ["answer-text", "board-width", "explanation-text", "typed", "upload-file"]);
  assert.match(forget, /for \(const id of \["typed", "answer-text", "explanation-text", "upload-file"\]\) \$\(id\)\.value = "";/);
  // Every way a session ends closes it through teardown(), and signing out forgets too,
  // with what A04 · Detalles held (its subject is the child's default one).
  assert.match(bodyOf(app, "teardown"), /\bforgetWords\(\);/);
  assert.match(blocks(app, "onAccount((account) =>").join("\n"), /\bforgetWords\(\);/);
  const signedOut = blocks(scripts["home.js"], "onAccount((account) =>").join("\n");
  for (const clear of ['$("subject").replaceChildren();', '$("topic").value = "";', '$("due").value = "";']) assert.ok(signedOut.includes(clear), clear);
  // An answer or a message still on its way when the session ends is not written back after it.
  const [answer] = blocks(app, '$("answer").addEventListener("submit"');
  const answerGuard = answer.indexOf("if (id !== sessionId) return;");
  assert.ok(answerGuard !== -1 && answerGuard < answer.indexOf('$("transcript").append('));
  const typed = bodyOf(app, "sendTyped");
  const typedGuard = typed.indexOf("if (sending !== room) return true;");
  assert.ok(typedGuard !== -1 && typedGuard < typed.indexOf('$("transcript").append('));
  // A typed message and a tapped answer (D44) are sent and written the same way.
  const [submit] = blocks(app, '$("type").addEventListener("submit"');
  assert.match(submit, /await sendTyped\(text, "you_typed"\);/);
});

test("A05's web-only state names itself to a screen reader: its status line is in the tree before its words, and its title takes the focus again", () => {
  const note = html.match(/<p[^>]*\bid="recovery-note"[^>]*>/)?.[0] ?? "";
  assert.match(note, /role="status"/);
  assert.doesNotMatch(note, /\bhidden\b/, "never hidden, only empty");
  assert.doesNotMatch(scripts["app.js"], /\$\("recovery-note"\)\.hidden/);
  const [, empty] = rules(css).find(([selector]) => selector.endsWith("#recovery-note:empty")) ?? [];
  assert.match(empty ?? "", /position: absolute;/, "empty, it takes no room");
  assert.doesNotMatch(empty ?? "", /display: none|visibility: hidden/, "and stays in the tree");
  // The title has the focus from when A05 showed, as «Antes de empezar»: once the state is drawn
  // it is focused again, so its new name is read.
  const offer = bodyOf(scripts["app.js"], "offerRecovery");
  const drawn = offer.indexOf("showRecoverable(answer);");
  assert.ok(drawn !== -1 && offer.indexOf("document.activeElement === title") < drawn);
  assert.ok(drawn < offer.indexOf("title.blur();") && offer.indexOf("title.blur();") < offer.indexOf("title.focus({ preventScroll: true });"));
});

test("the words of session-messages.js are marked with the language they are in where they are written (WCAG 3.1.2)", () => {
  const app = scripts["app.js"];
  // Only through write(), which marks the element; never straight into textContent.
  assert.doesNotMatch(app, /textContent = [^;\n]*\b(?:recoveryText|recoveryMessage|endedMessage)\(/);
  assert.match(bodyOf(app, "write"), /element\.textContent = text;\s*element\.lang = languageOf\(language\);/);
  // The end screen's title, line and button in one language: the platform's for the session when it said one.
  const ended = bodyOf(app, "tellEnded");
  for (const id of ["ended-title", "ended-text", "ended-resume"]) assert.ok(ended.includes(`write($("${id}")`), id);
  assert.match(app, /const language = answer\.language \?\? sessionRequest\(\)\?\.language;/);
  assert.match(app, /const language = session\.language \?\? sessionRequest\(\)\?\.language;/);
  // On the shared message line, in a span of their own that goes as soon as anything else writes the line.
  assert.match(bodyOf(app, "showMessage"), /write\(words, text, language\);\s*message\.replaceChildren\(words\);/);
});

test("the family guide is a page of its own, in Spanish and in English, with the same parts and links", () => {
  const ids = (page) => [...page.matchAll(/<section id="([^"]+)"/g)].map(([, id]) => id);
  assert.deepEqual(ids(guides.es), ["entrar", "prueba", "sesion", "plan", "seguir", "privacidad"]);
  assert.equal(ids(guides.en).length, ids(guides.es).length);
  const links = (page, lang) => [...page.matchAll(/href="([^"]+)"/g)]
    .map(([, href]) => href === `resources?lang=${lang}` ? "resources" : href)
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
    const afterTrial = page.match(/<section id="(?:seguir|continue)"[\s\S]*?<\/section>/)?.[0] ?? "";
    assert.match(afterTrial, /href="mailto:admin@meetaule\.com"/, lang);
    assert.match(page, /class="primary" href="\.\/"/, `${lang} leads into Aule`);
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
    assert.ok(quoted.length >= 6, lang);
    for (const words of quoted) assert.ok(page.includes(words), `${lang}: «${words}» is on the page`);
  }
  for (const words of ["¡Qué bueno que estés de vuelta!", "Ver resúmenes"]) {
    assert.ok(guides.es.includes(`«${words}»`) && guides.en.includes(`<span lang="es">«${words}»</span>`), words);
  }
  const english = guides.en.replace(/<!--[\s\S]*?-->/g, "").replace(/<span lang="es">«[^«»]+»<\/span>/g, "");
  assert.doesNotMatch(english, /«/, "each Spanish quote of the English guide is marked lang=es");
  // The browser asks for the camera only when it is turned on (D12).
  assert.doesNotMatch(guides.es, /permiso para usar el micrófono y la cámara/);
  assert.doesNotMatch(guides.en, /asks to use the microphone and the camera/);
});

test("the guide says the plan in the landing's words, and the child's needs", () => {
  const text = (page) => page.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  const es = text(guides.es);
  for (const words of [
    "El plan Aule",
    "S/59 al mes",
    "3 sesiones cada 7 días",
    "abre «Mi plan y mis pagos» para ver tus opciones",
    "Si aparece «Continuar a Mercado Pago»",
    "Un lugar tranquilo",
    "Audífonos, si quieres: son opcionales",
  ]) {
    assert.ok(es.includes(words), words);
  }
  const en = text(guides.en);
  for (const words of [
    "The Aule plan",
    "S/59 a month",
    "3 sessions in any 7 days",
    "select “My plan and payments”",
    "If you see “Continue to Mercado Pago”",
    "A quiet place",
    "Headphones, if you like",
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

test("a full service is said on the lobby, which stays as it is; a used free day is said as the plan's limits are, with no charge implied", () => {
  const app = scripts["app.js"];
  const start = bodyOf(app, "startSession");
  // Said on A05, in the session's language, and nothing else is done: the lobby is not left (joinFailed
  // goes back to the home), the preview is not stopped, and what was chosen for the session is untouched.
  assert.match(start, /if \(body\.error === "service_full"\) \{\s*if \(!signal\.aborted\) showMessage\(recoveryText\("service_full"\), "error", sessionLanguage\(\)\);\s*return;\s*\}/);
  const full = start.indexOf('body.error === "service_full"');
  assert.ok(full !== -1 && full < start.indexOf("throw new Error(startError(body)"), "before the errors that go back to the home");
  assert.ok(full < start.indexOf("stopPreview()"), "before the microphone's preview is given up");
  assert.ok(full > start.indexOf('fetch("api/session"'), "it is the answer to the request to start");
  // The same button sends the same request: the lobby's action clears the line and frees its buttons when it ends.
  const lobby = bodyOf(app, "runLobbyAction");
  assert.match(lobby, /showMessage\(""\);/);
  assert.match(lobby, /finally \{\s*if \(shown === lobbyShown\) \{\s*joiningLobby = false;/);

  // Its words: what is so, and when to try again, in one calm sentence a language (session-messages.test.mjs holds every such line to that).
  assert.equal(es.recovery.service_full, "Aule está lleno en este momento; prueba otra vez en unos minutos.");
  assert.equal(en.recovery.service_full, "Aule is full right now; try again in a few minutes.");
  for (const words of [es, en]) assert.notEqual(words.recovery.service_full, words.recovery.failed);

  // A family's free day used up: one of the plan's reasons, said by the same rule as the others.
  assert.match(app, /const PLAN_LIMITS = \["trial_day_used", "week_used", "trial_over", "free_day_used"\];/);
  assert.equal(es.plan.limit_free_day_used, "Hoy tu familia ya usó todas sus sesiones. Aule los espera mañana, sin costo, como siempre.");
  assert.equal(en.plan.limit_free_day_used, "Your family has used all of today's sessions. Aule will be here tomorrow, at no cost, as always.");
  for (const [language, words] of [["es", es], ["en", en]]) {
    const line = words.plan.limit_free_day_used;
    // Kind, for a parent, and nothing that reads as a bill: no price, plan, trial or payment, and no number of sessions.
    assert.doesNotMatch(line, /S\/|\d|plan|prueba|trial|pag|pay|cobr|charg|suscri|subscri|[!¡]/i, language);
    assert.match(line, language === "es" ? /mañana/ : /tomorrow/, language);
    assert.match(line, language === "es" ? /sin costo/ : /no cost/, language);
    // The home's own line for free access promises what stays true with a ceiling a day: that it costs nothing.
    assert.doesNotMatch(words.plan.free, /sin límite|unlimited|ilimitad|\d/i, language);
    assert.match(words.plan.free, language === "es" ? /no tienen costo/ : /cost nothing/, language);
  }
});

test("the page's words for an ended trial and a used week are the plan's, and the cookie notice names the link's cookie", () => {
  const app = scripts["app.js"];
  assert.match(bodyOf(app, "startError"), /if \(body\.error === "plan_limit"\) return PLAN_LIMITS\.includes\(body\.reason\) \? t\(`plan\.limit_\$\{body\.reason\}`\) : undefined;/);
  for (const words of [es, en]) {
    assert.match(words.plan.limit_trial_over, /7[ -]/);
    assert.ok(words.plan.limit_trial_over.includes(words.billing.title));
    assert.ok(words.billing.unavailable.includes(words.docs.families));
    assert.ok(words.billing.unavailable.includes(words.home.docs));
  }
  assert.match(es.plan.limit_week_used, /^Ya usaste las sesiones del plan Aule de estos 7 días\./);
  for (const words of [es, en]) assert.doesNotMatch(Object.values(words.plan).join(" "), /Suscríbete|suscribirte|por semana|[Ss]ubscri|per week/);
  const notice = html.match(/<div id="cookies"[\s\S]*?<\/div>/)?.[0] ?? "";
  const said = notice.replace(/<!--[\s\S]*?-->/g, "").replace(/\s+/g, " ");
  // Only the necessary ones, which is why «Entendido» is the one answer (the policy rests storage
  // without consent on «estrictamente necesario»); the link's cookie only for whoever came by an
  // invitation, and how long it lasts; none for advertising; the policy's own section.
  assert.match(said, /Solo cookies propias y necesarias/);
  assert.match(said, /si te invitaron, tu enlace hasta que entres/);
  assert.match(said, /nada de publicidad/);
  assert.match(notice, /<a href="https:\/\/meetaule\.com\/legal\/privacy#cookies" data-i18n="cookies\.policy">Política de cookies<\/a>/);
  // In English it promises the same, no more and no less.
  assert.equal(en.cookies.text, "Only our own, necessary cookies, no advertising: your account, your session and, if you were invited, your link until you sign in.");
  // The notice never named the sign-in providers, and since D46 the entry does not either.
  assert.doesNotMatch(said, /Google|GitHub|Facebook|Apple/);
  assert.doesNotMatch(html + scripts["signin.js"], /usan sus propias cookies|ways-note/);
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
  const card = css.match(/\n\.cookie-notice \{([^}]*)\}/)?.[1] ?? "";
  assert.match(card, /max-width: 880px;/);
  assert.match(card, /border-radius: var\(--radius\);/);
  // Not drawn on a student's screen, and the room it takes is measured: from just above its top
  // edge down, the card's inset included, so the footer after a paper screen starts behind it
  // instead of across its edge (the old card's fixed 32 px left the phone's bar cutting a line).
  assert.match(css, /html\[data-surface="ink"\] \.cookie-notice \{\s*display: none;/);
  const room = bodyOf(scripts["signin.js"], "noticeRoom");
  assert.match(room, /--notice-room/);
  assert.match(room, /const below = parseFloat\(getComputedStyle\(notice\)\.bottom\) \|\| 0;/);
  assert.match(room, /Math\.round\(notice\.getBoundingClientRect\(\)\.height \+ below\) \+ NOTICE_CLEAR_PX/);
  assert.doesNotMatch(room, /\+ 32/);
  const clear = Number(scripts["signin.js"].match(/const NOTICE_CLEAR_PX = (\d+);/)?.[1]);
  assert.ok(clear >= 5 && clear < 24, "clear of a 3 px ring 2 px out, and under the footer's 24 px");
});

test("A05 asks for the microphone alone; the camera is asked for when it is turned on, and a session never turns it on as it joins (D12)", () => {
  const app = scripts["app.js"];
  const asks = [...app.matchAll(/getUserMedia\(\{([\s\S]*?)\}\)/g)].map(([, constraints]) => constraints);
  assert.equal(asks.length, 2, "the microphone, and the camera when it is turned on");
  const microphone = bodyOf(app, "askMicrophone");
  assert.match(microphone, /getUserMedia\(\{\s*audio:/);
  assert.doesNotMatch(microphone, /video/);
  assert.doesNotMatch(bodyOf(app, "openLobby"), /getUserMedia/);
  const [camera] = blocks(app, '$("lobby-cam").addEventListener("click"');
  assert.match(camera, /getUserMedia\(\{ video:/);
  // Both start as A05 shows them: the microphone on, the camera off.
  assert.match(app, /const wanted = \{ mic: true, cam: false \};/);
  assert.match(bodyOf(app, "openLobby"), /wanted\.cam = false;/);
  assert.match(html.match(/<button[^>]*id="lobby-cam"[^>]*>/)?.[0] ?? "", /aria-pressed="false"/);
  // The camera goes on only where the child asks for it: «Mostrar mi tarea» (aimCamera) and,
  // with a tutor that takes no pictures, the session's «Cámara». Nothing else turns it on:
  // not join(), nor the tutor coming in or saying how it works, since the tutor says it takes
  // pictures only at the end of its start-up (apps/agent worker.py), and until then every
  // tutor looks like one that takes none (the review of 24 Nov saw the camera sent then).
  // «Mostrar mi tarea» asks for a camera of this device only; «Listo» (showWork) publishes
  // that same one and asks for no other (D31).
  const turnsOn = (text) =>
    [...text.matchAll(/setCameraEnabled\(([^)]*)\)/g)].filter(([, on]) => on.trim() !== "false").length +
    (text.match(/\bcreateLocalVideoTrack\(/g) ?? []).length;
  const [toggle] = blocks(app, '$("cam").addEventListener("click"');
  assert.equal(turnsOn(bodyOf(app, "aimCamera")), 1, "«Mostrar mi tarea»");
  assert.equal(turnsOn(toggle), 1, "the session's «Cámara»");
  assert.equal(turnsOn(app), 2, "and nowhere else");
  for (const name of ["join", "watchTutor", "usePhotos", "tutorArrived", "showCamera", "showWork", "stopAiming"]) {
    assert.equal(turnsOn(bodyOf(app, name)), 0, name);
  }
  // Only «Listo» publishes, and what it publishes is the camera the child pointed.
  assert.equal((app.match(/\.publishTrack\(/g) ?? []).length, 1);
  assert.match(bodyOf(app, "showWork"), /const track = aimTrack;[\s\S]*\.publishTrack\(track, \{ source: Track\.Source\.Camera \}\)/);
  assert.doesNotMatch(bodyOf(app, "aimCamera"), /publishTrack|setCameraEnabled/);
  // The click turns it on, and only the click: «Mostrar mi tarea» is the one caller of aimCamera.
  assert.equal((app.match(/\baimCamera\(\)/g) ?? []).length, 2, "its definition and the click");
  assert.match(toggle, /if \(photos\) return aimCamera\(\);/);
  assert.doesNotMatch(bodyOf(app, "usePhotos") + bodyOf(app, "watchTutor"), /wanted\.cam/, "A05's camera is a preview, not a wish the session acts on");
  assert.match(bodyOf(app, "showCamera"), /\$\("cam"\)\.disabled = !tutorCame;/, "no camera for a room the tutor has not reached");
  assert.match(bodyOf(app, "tutorArrived"), /if \(room\) showCamera\(\);/, "and «Cámara» can be pressed once it has");
});

test("the microphone check stays on the device: a meter never reaches the speakers, and no voice is synthesised, recognised or recorded", () => {
  for (const [name, text] of Object.entries(scripts)) {
    assert.doesNotMatch(text, /speechSynthesis|SpeechSynthesisUtterance|SpeechRecognition|MediaRecorder/, name);
  }
  const app = scripts["app.js"];
  const meter = bodyOf(app, "startMeter");
  assert.match(meter, /createMediaStreamSource\(stream\)\.connect\(analyser\);/);
  assert.doesNotMatch(meter, /destination|connect\(context/, "the analyser goes nowhere");
  // Only the join chime's synth reaches the speakers.
  assert.equal(app.match(/\.destination\b/g).length, 1);
  assert.match(bodyOf(app, "readySounds"), /\.connect\(sounds\.destination\)/);
  // What runs on A05 sends nothing: no request, no message, no data.
  for (const name of ["askMicrophone", "onLobbyLevel", "showCheck", "startMeter", "showPreview", "openLobby"]) {
    assert.doesNotMatch(bodyOf(app, name), /fetch\(|sendText|performRpc|publishData|sendBeacon|WebSocket/, name);
  }
  // The talk button's bar is the same meter, on the session's own track.
  assert.match(bodyOf(app, "startTalkMeter"), /startMeter\(new MediaStream\(\[track\]\), \$\("talk-bar"\)/);
});

test("a microphone A05 cannot use is said in words, asked for again, and never drawn as on (Pendiente 260:716)", () => {
  const app = scripts["app.js"];
  // The status line is in the tree before its words: never hidden, only empty.
  const status = html.match(/<p[^>]*\bid="check-status"[^>]*>/)?.[0] ?? "";
  assert.match(status, /role="status"/);
  assert.doesNotMatch(status, /\bhidden\b/);
  assert.match(html, /<div id="level" class="level" aria-hidden="true">/);
  assert.match(html, /<wobnimo-mascot id="check-face"[^>]*aria-hidden="true"/);
  // The cause, from the browser's error; the button cannot be pressed and is not drawn as on.
  assert.match(bodyOf(app, "askMicrophone"), /trouble = micProblem\(error\?\.name\);/);
  const preview = bodyOf(app, "showPreview");
  assert.match(preview, /setRound\(\$\("lobby-mic"\), wanted\.mic && mediaReady\);/);
  assert.match(preview, /\$\("lobby-mic"\)\.disabled = joiningLobby \|\| Boolean\(micTrouble\) \|\| \(wanted\.mic && !mediaReady\);/);
  assert.match(preview, /writeWords\(\$\("lobby-mic-text"\), "mic_unavailable"\);/);
  const [press] = blocks(app, '$("lobby-mic").addEventListener("click"');
  assert.match(press, /^\s*if \(micTrouble \|\| joiningLobby\) return;/);
  assert.match(css, /\.round-toggle:disabled \{\s*border-style: dashed;/);
  // «Intentar otra vez» goes once the microphone works; its focus goes to A05's title, not to the page.
  assert.match(bodyOf(app, "showCheck"), /if \(!retry\) hideKeepingFocus\(\$\("mic-retry"\), \$\("a05-title"\)\);/);
  assert.match(bodyOf(app, "hideKeepingFocus"), /if \(document\.activeElement === button\) title\.focus\(\{ preventScroll: true \}\);\s*button\.hidden = true;/);
  // «Intentar otra vez», coming back to the tab, and the browser allowing it ask again.
  assert.match(app, /\$\("mic-retry"\)\.addEventListener\("click", \(\) => askMicrophone\(\)\);/);
  assert.match(blocks(app, 'document.addEventListener("visibilitychange"')[0], /askAgain\(\)/);
  assert.match(app, /try \{\s*navigator\.permissions\s*\?\.query\(\{ name: "microphone" \}\)/);
  // Permission gates voice capture. The pending state still offers an enabled text action.
  assert.match(bodyOf(app, "showLobbyActions"), /\$\(id\)\.disabled = joiningLobby;/);
  assert.match(html, /id="join-status"[^>]*role="status"/);
  assert.doesNotMatch(bodyOf(app, "showCheck") + bodyOf(app, "onLobbyLevel"), /disabled/);
});

test("the sound test plays the chime Aule joins with, and the chime cannot pass the check for the child", () => {
  const app = scripts["app.js"];
  const [sound] = blocks(app, '$("sound-test").addEventListener("click"');
  assert.match(sound, /play\(hello\);/);
  assert.match(sound, /check\.quietUntil = now \+ HELLO_MS \+ AFTER_CHIME_MS;/);
  assert.match(app, /const AFTER_CHIME_MS = 300;/);
  assert.match(bodyOf(app, "onLobbyLevel"), /const counted = wanted\.mic && now >= check\.quietUntil \? level : 0;/);
});

test("the talk button keeps its label in a span of its own, next to its bar, and its coach is a status above it", () => {
  const talk = html.match(/<button[^>]*id="talk"[\s\S]*?<\/button>/)?.[0] ?? "";
  assert.match(talk, /<span id="talk-label">Mantén apretado para hablar<\/span>/);
  assert.match(talk, /<span class="talk-level" aria-hidden="true"><span id="talk-bar"><\/span><\/span>/);
  const coach = html.match(/<p[^>]*\bid="talk-coach"[^>]*>/)?.[0] ?? "";
  assert.match(coach, /role="status"/);
  assert.doesNotMatch(coach, /\bhidden\b/, "never hidden, only empty");
  assert.ok(html.indexOf('id="talk-coach"') < html.indexOf('id="talk"'), "right above the button");
  const app = scripts["app.js"];
  assert.doesNotMatch(app, /\$\("talk"\)\.textContent/, "the label is written into its span, so the bar stays");
  // In the student's language, like the coach above it.
  assert.match(bodyOf(app, "showTalk"), /writeWords\(\$\("talk-label"\), !wanted\.mic \? "talk_off" : talking \? "talk_listening" : touchOnly \? "talk_hold" : "talk_hold_key"\);/);
  // Over the page, right above the fixed button, wherever the button is fixed: in the page, a
  // small phone's coach went behind the button (375 × 548, the review of 24 Nov). Never on a
  // short screen from 560 px (a phone on its side, 800 × 480), where nothing is fixed.
  const media = [...css.matchAll(/@media ([^{]+)\{((?:[^{}]*\{[^{}]*\})+)\s*\}/g)].map(([, query, body]) => [query.trim(), body]);
  const fixedCoach = media.filter(([, body]) => /\.talk-coach/.test(body) && /position: fixed/.test(body)).map(([query]) => query);
  assert.deepEqual(fixedCoach, ["(max-width: 900px) and (min-height: 640px), (max-width: 559px)"]);
  // On a short screen from 560 px the session is two columns and nothing in it is fixed: the
  // talk button sits in the right-hand column, and the stage's actions are on the first screen.
  const short = media.filter(([query]) => query === "(min-width: 560px) and (max-width: 900px) and (max-height: 639px)");
  assert.equal(short.length, 1);
  assert.match(short[0][1], /grid-template-columns: minmax\(0, 1fr\) minmax\(250px, 300px\);/);
  assert.doesNotMatch(short[0][1], /position: fixed/);
  // The talk button is fixed at the bottom only with one column.
  const fixedTalk = media.filter(([, body]) => /main\.push-to-talk \.talk \{[^}]*position: fixed/.test(body)).map(([query]) => query);
  assert.deepEqual(fixedTalk, ["(max-width: 900px) and (min-height: 640px), (max-width: 559px)"]);
  // A tap is looked at once it is let go, and only a real end of a turn is.
  assert.match(bodyOf(app, "stopTalking"), /if \(method === "end_turn"\) coachAfter\(performance\.now\(\) - heldAt, talkVoice\);/);
  assert.match(app, /const TAP_HINTS = 3;/);
  // The coach shows only with held turns, a tutor ready and a microphone on.
  assert.match(bodyOf(app, "showCoach"), /manualTurns && tutorReady && wanted\.mic/);
  // On a first run only, never after a reload carried a session on.
  assert.match(bodyOf(app, "join"), /firstSession = !resumed && firstRun\(\);\s*coaching = firstSession;/);
});

test("when Aule does not arrive the page says so and offers to try again; a session it never came to says it does not count", () => {
  const app = scripts["app.js"];
  assert.match(bodyOf(app, "finishSession"), /tutorCame \? endedMessage\("child_ended", sessionRequest\(\)\?\.language\) : recoveryText\("no_tutor"\)/);
  const missing = bodyOf(app, "tutorMissing");
  assert.match(missing, /tutorLate = true;\s*setTutorState\("missing"\);\s*showIntro\(\);/);
  assert.match(missing, /\$\("retry-session"\)\.hidden = false;/);
  // Said once, politely: in the status line under A15's title, which A16's words leave for it,
  // and not on the alert line; the tile shows its short line without saying it again.
  assert.doesNotMatch(missing, /showMessage/);
  const intro = bodyOf(app, "showIntro");
  // The title says Aule could not make it, not that the session started; the line under it
  // says whose fault it is not, and nothing says it twice (the review of 24 Nov).
  assert.match(intro, /if \(tutorLate\) \{\s*write\(\$\("session-title"\), recoveryText\("missing_title"\)\);\s*write\(\$\("session-intro"\), recoveryText\("tutor_missing"\)\);/);
  assert.match(missing, /const focused = document\.activeElement === title;[\s\S]*showIntro\(\);\s*if \(focused\) \{\s*title\.blur\(\);\s*title\.focus\(\{ preventScroll: true \}\);/, "a screen reader on the title hears the new one");
  assert.ok(intro.indexOf("tutorLate") < intro.indexOf("firstSession"), "Aule not arriving comes before A16's words");
  const line = html.match(/<p[^>]*\bid="session-intro"[^>]*>/)?.[0] ?? "";
  assert.match(line, /role="status"/);
  assert.doesNotMatch(line, /\bhidden\b/, "never hidden, only empty");
  assert.doesNotMatch(app, /\$\("session-intro"\)\.hidden/);
  const [, empty] = rules(css).find(([selector]) => selector === ".session-intro:empty") ?? [];
  assert.match(empty ?? "", /position: absolute;/);
  const tile = bodyOf(app, "setTutorState");
  assert.match(tile, /line\.setAttribute\("aria-live", "off"\);\s*write\(line, ""\);/, "the sad face's line says nothing more");
  assert.match(tile, /line\.removeAttribute\("aria-live"\);/);
  // The clock shows once the tutor is in; a tutor who comes late clears the offer.
  assert.match(html, /<span id="clock" class="clock" aria-label="Reloj de la sesión" hidden><\/span>/);
  const arrived = bodyOf(app, "tutorArrived");
  assert.match(arrived, /\$\("clock"\)\.hidden = false;/);
  assert.match(arrived, /hideKeepingFocus\(\$\("retry-session"\), \$\("session-title"\)\);/);
  assert.match(arrived, /if \(tutorLate\) \{\s*tutorLate = false;\s*showIntro\(\);\s*\}/, "A16's words come back with Aule");
  // «Intentar otra vez» closes the attempt with the platform, without the goodbye, and goes back to A05.
  const [retry] = blocks(app, '$("retry-session").addEventListener("click"');
  assert.match(retry, /teardown\(\{ quiet: true \}\)/);
  assert.match(retry, /ending = sessionAction\("end", \{ session_id: id \}\)/);
  assert.match(retry, /back\(\);/);
  assert.match(bodyOf(app, "teardown"), /if \(!quiet\) play\(goodbye\);/);
  // A new session waits for that close, since the platform starts no other until then,
  // and A05 does not offer to carry on the attempt while it closes.
  assert.match(app, /const closing = \(\) => Promise\.race\(\[ending, /);
  const start = bodyOf(app, "startSession");
  const waits = start.indexOf("await closing();");
  assert.ok(waits !== -1 && waits < start.indexOf('fetch("api/session"'));
  // A close that takes a moment is not a silent wait: A05's status line says «Un momento…».
  assert.match(start, /setTimeout\(\(\) => \{\s*if \(\!signal\.aborted\) write\(note, recoveryText\("checking_title"\)\);\s*\}, CLOSING_NOTE_MS\);\s*await closing\(\);\s*clearTimeout\(waiting\);/);
  const offer = bodyOf(app, "offerRecovery");
  assert.ok(offer.indexOf("await closing();") !== -1 && offer.indexOf("await closing();") < offer.indexOf('fetch("api/session/recovery")'));
});

test("the family's secondary actions are in one header disclosure, outside the student list", () => {
  const home = html.slice(html.indexOf('data-screen="home"'), html.indexOf('data-screen="summaries"'));
  const header = home.slice(0, home.indexOf("</header>"));
  const menu = header.match(/<details class="home-menu" id="home-menu">([\s\S]+?)<\/nav>/)?.[1];
  assert.ok(menu, "the top bar starts closed");
  assert.match(menu, /<summary id="home-menu-toggle" aria-label="Menú" data-i18n-attr="aria-label:home.menu">\s*<svg[^>]+aria-hidden="true"/);
  assert.equal(es.home.menu, "Menú");
  assert.equal(en.home.menu, "Menu");
  for (const item of ['href="resources"', 'id="billing-panel"', 'id="account"', 'id="sign-out"', 'id="team-panel"', 'data-language', 'id="home-docs"']) {
    assert.ok(menu.includes(item), item);
    assert.ok(!home.slice(header.length).includes(item), item);
  }
  assert.match(menu, /id="home-docs" href="docs" target="_blank" rel="noopener noreferrer"/);
  assert.match(menu, /data-i18n="home.new_tab"/);
});

test("the home reads the family's account again each time it shows", () => {
  const home = scripts["home.js"];
  assert.match(blocks(home, 'onShow("home"')[0], /\breadAgain\(\)\.then\(/);
  const again = bodyOf(home, "readAgain");
  assert.match(again, /await call\("api\/account"\)/);
  assert.match(again, /if \(current\(\) !== "home" \|\| getAccount\(\)\.signed_in !== true\) return false;/);
  // Said on the entry in the page's language (students.js sessionClosed).
  assert.match(again, /message: sessionClosed\(\) \}\);/);
  assert.match(bodyOf(scripts["students.js"], "sessionClosed"), /return t\("common\.session_closed"\);/);
  assert.deepEqual([en.common.session_closed, es.common.session_closed], ["Your session has ended. Sign in again.", "Tu sesión se cerró. Vuelve a entrar."]);
  // A failed read keeps what is drawn.
  assert.match(again, /catch \{\s*return current\(\) === "home" && getAccount\(\)\.signed_in === true;\s*\}/);
});

test("every signed-out visit uses the shared entry, with the email field beside providers (D42)", () => {
  for (const retired of ["c00", "c01", "p02", "p03-name", "p13"]) {
    assert.ok(!html.includes(`data-screen="${retired}"`), retired);
  }
  assert.match(bodyOf(scripts["screens.js"], "landing"), /"p01" : null/);
  const entry = html.slice(html.indexOf('data-screen="p01"'), html.indexOf('data-screen="p03"'));
  assert.doesNotMatch(entry, /data-back/);
  assert.ok(entry.includes('id="email-start"') && entry.includes('data-google'));
});

// Aule's logo as every wordmark holds it: named once, and sized in the markup so nothing moves as it loads.
const LOGO = '<img src="aule-logo.svg" alt="Aule" width="81" height="40" />';

test("the wordmark is Aule's logo: one image named «Aule» at the head of every paper screen and of the guide (D49)", async () => {
  // A paragraph that holds the logo and nothing else: no name in type beside it, not a heading, not a link.
  const wordmarks = (page) => [...page.matchAll(/<(\w+) class="wordmark">([\s\S]*?)<\/\1>/g)].map(([, tag, inside]) => [tag, inside]);
  for (const [name, page] of [["index.html", html], ["guia.html", guides.es], ["guide.html", guides.en]]) {
    assert.equal(page.split('class="wordmark"').length - 1, wordmarks(page).length, name);
    for (const mark of wordmarks(page)) assert.deepEqual(mark, ["p", LOGO], name);
    // The logo is the page's only image, so a screen says the name once.
    assert.deepEqual(page.match(/<img\b[^>]*>/g), wordmarks(page).map(() => LOGO), name);
    assert.doesNotMatch(page, /wordmark-mark|<img[^>]*src="icon\.svg"/, name);
  }
  // The paper screens and the purpose picker carry a wordmark.
  const starts = [...html.matchAll(/<section class="[^"]*" data-screen="([\w-]+)" data-surface="(\w+)"/g)];
  assert.equal(starts.length, 19);
  starts.forEach(({ 1: id, 2: surface, index }, at) => {
    const screen = html.slice(index, starts[at + 1]?.index ?? html.indexOf("</main>"));
    assert.equal(wordmarks(screen).length, surface === "paper" || ["a04", "a04-details"].includes(id) ? 1 : 0, id);
    if (surface === "paper") assert.match(screen, /<header class="screen-head">\s*<div class="head-row">\s*<p class="wordmark">/, `${id}: first in its header's row`);
  });
  for (const guide of Object.values(guides)) {
    assert.equal(wordmarks(guide).length, 1);
    assert.match(guide, /<header class="guide-head">\s*<p class="wordmark">/);
  }
  // The markup's size is the logo's own proportion (1502 by 745), to the pixel.
  const [, viewBox] = (await read("aule-logo.svg")).match(/<svg [^>]*viewBox="0 0 (\d+ \d+)"/);
  const [wide, tall] = viewBox.split(" ").map(Number);
  assert.equal(Math.round((40 * wide) / tall), 81);
  // Drawn by its height, the width following: 40 px, and on the entry 52 px from 960 px.
  const rule = (text, selector) => rules(text).find(([found]) => found.split("\n").pop().trim() === selector)?.[1] ?? "";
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
  assert.equal(users[0][0].split("\n").pop().trim(), ".entry .wordmark img");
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
  const size = async (name) => { const png = await readFile(new URL(name, pub)); return [png.subarray(1, 4).toString("latin1"), png.readUInt32BE(16), png.readUInt32BE(20)]; };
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
  const order = ['id="google-p01"', 'data-provider="github"', 'data-provider="apple"', 'data-provider="meta"', 'id="ways-or"', 'id="email-start"', "data-message", "entry-legal"];
  const at = order.map((mark) => entry.indexOf(mark));
  assert.ok(at.every((place) => place > entry.indexOf('class="controls ways entry-card"')), "all inside the card");
  assert.deepEqual(at, [...at].sort((a, b) => a - b), "in the owner's order");
  assert.doesNotMatch(html + css + scripts["signin.js"], /other-ways|<details class="providers"|Otras formas de entrar/);
  // The field keeps its label for a screen reader; the placeholder is what shows.
  assert.match(entry, /<label class="sr-only" id="email-label" for="email-address" data-i18n="entry.email">Tu correo<\/label>/);
  // The code step: its fields and «Continuar» in the card, and «← Atrás» the one action under it.
  assert.ok(code.indexOf('id="code-continue"') > code.indexOf('class="controls entry-card"'));
  assert.ok(code.indexOf("data-back") > code.indexOf('id="code-missing"'), "under the card");
  assert.match(code, /<button type="button" class="entry-pill" data-back>/);
  // The head is Aule's logo, as on every paper screen (D49): each has no other image, and nothing from elsewhere.
  for (const screen of [entry, code]) assert.deepEqual(screen.match(/<img\b[^>]*>/g), [LOGO]);
  // One picture for both screens, after them in the page, so it stays as they change: the session's cuy, dancing.
  assert.equal(html.match(/class="entry-picture face-box"/g).length, 1);
  assert.ok(html.indexOf('class="entry-picture face-box"') > html.lastIndexOf("<section"));
  assert.ok(html.indexOf('class="entry-picture face-box"') < html.indexOf("</main>"));
  assert.match(html, /<wobnimo-mascot id="entry-face" character="mochi" state="celebrating" floor="0" aria-hidden="true">/);
  assert.match(css, /\n\.entry-picture \{\s*display: none;\s*\}/, "not drawn on any other screen");
  assert.match(css, /html\[data-screen="p01"\] \.entry-picture\.ready,\s*html\[data-screen="p03"\] \.entry-picture\.ready \{\s*display: grid;/);
  // Two columns from 960 px, 54 to 46; under it one column, and never wider than the screen.
  const wide = blocks(css, "@media (min-width: 960px) {").join("\n");
  assert.match(wide, /html\[data-screen="p01"\] main,\s*html\[data-screen="p03"\] main \{\s*display: grid;\s*grid-template-columns: 54fr 46fr;/);
  const [, card] = rules(css).find(([selector]) => selector.endsWith("\n.entry-card") || selector === ".entry-card") ?? [];
  assert.match(card ?? "", /width: 100%;\s*max-width: 600px;/);
});

test("every way in is a row of one size, and Google's is ours with Google's own button unseen over it (D46)", () => {
  const entry = html.slice(html.indexOf('data-screen="p01"'), html.indexOf('data-screen="p03"'));
  const rule = (selector) => rules(css).find(([found]) => found.split("\n").pop().trim() === selector)?.[1] ?? "";
  // One rule gives every row its box: Google's row carries the same class as GitHub's, Apple's and Facebook's.
  assert.match(rule(".provider"), /width: 100%;\s*min-height: 54px;/);
  assert.match(rule(".provider"), /border-radius: 12px;/);
  assert.match(rule(".entry-card .field input"), /height: 54px;[^}]*border-radius: 12px;/);
  assert.match(rule(".entry-card .primary"), /min-height: 54px;\s*border-radius: 12px;/);
  assert.equal(entry.match(/class="provider(?: google-row)?"/g).length, 4);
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
  // Google's script still draws it, with the options it had; what fits it over the row follows its frame and the row.
  const signin = scripts["signin.js"];
  const draw = bodyOf(signin, "renderGoogle");
  assert.match(draw, /window\.google\.accounts\.id\.renderButton\(slot, \{/);
  assert.match(draw, /if \(!googleReady \|\| row\.hidden\) return;/);
  assert.match(draw, /new ResizeObserver\(\(\) => fitGoogle\(slot\)\)/);
  assert.match(draw, /new MutationObserver\(/);
  assert.match(bodyOf(signin, "fitGoogle"), /slot\.style\.transform = cover\(/);
  assert.match(bodyOf(signin, "drawGoogle"), /ux_mode: "popup",/);
  // With no client id, or when Google's script does not load, the row is not there.
  assert.match(bodyOf(signin, "showWays"), /const google = Boolean\(account\.google_client_id\) && !googleFailed;\s*const email[^;]*;\s*for \(const row of document\.querySelectorAll\("\[data-google\]"\)\) row\.hidden = !google;/);
});

test("GitHub, Apple and Facebook always have their row: a link where the server has them, «Pronto» where it does not (D46)", () => {
  const entry = html.slice(html.indexOf('data-screen="p01"'), html.indexOf('data-screen="p03"'));
  // In the page each starts as no link at all, with the tag: the script alone makes it one.
  for (const [provider, words] of [["github", "Continuar con GitHub"], ["apple", "Continuar con Apple"], ["meta", "Continuar con Facebook"]]) {
    const tag = entry.match(new RegExp(`<a class="provider" data-provider="${provider}"[^>]*>`))?.[0] ?? "";
    assert.equal(tag, `<a class="provider" data-provider="${provider}" role="link" aria-disabled="true">`, provider);
    const row = entry.slice(entry.indexOf(tag), entry.indexOf("</a>", entry.indexOf(tag)));
    assert.match(row, new RegExp(`<span data-i18n="entry.${provider}">${words}</span>`), provider);
    assert.match(row, /<span class="provider-soon" data-i18n="entry\.soon">Pronto<\/span>\s*$/, provider);
  }
  assert.doesNotMatch(entry, /href="api\/signin\//, "no way in is a link before the server says so");
  const rule = (selector) => rules(css).find(([found]) => found.split("\n").pop().trim() === selector)?.[1] ?? "";
  assert.match(rule('.provider[aria-disabled="true"]'), /color: var\(--muted\);\s*cursor: default;/);
  assert.match(rule(".provider-soon"), /grid-column: 3;\s*justify-self: end;/);
  // «o» stands before the email field whenever there is one: there is always a row above it now.
  assert.match(bodyOf(scripts["signin.js"], "showWays"), /\$\("ways-or"\)\.hidden = !email;/);
});

test("the small print says that continuing is with Aule's privacy policy known, and links it (D46)", () => {
  const entry = html.slice(html.indexOf('data-screen="p01"'), html.indexOf('data-screen="p03"'));
  const line = entry.match(/<p class="small-help entry-legal">([\s\S]*?)<\/p>/)?.[1] ?? "";
  assert.equal(line, '<span data-i18n="entry.privacy_lead">Al continuar, confirmas que conoces la</span> <a href="https://meetaule.com/legal/privacy" target="_blank" rel="noopener" data-i18n="entry.privacy_link">Política de privacidad de Aule</a>.');
  assert.equal(line.replace(/<[^>]+>/g, ""), "Al continuar, confirmas que conoces la Política de privacidad de Aule.");
  const signin = scripts["signin.js"];
  assert.deepEqual([en.entry.privacy_lead, en.entry.privacy_link], ["By continuing, you confirm that you are familiar with", "Aule’s Privacy Policy"]);
  // It shows with any way in: nothing hides it.
  assert.doesNotMatch(signin, /entry-legal/);
  assert.doesNotMatch(entry, /class="small-help entry-legal"[^>]*hidden/);
  // The policy is the one P04 links.
  assert.match(html, /<a class="link" href="https:\/\/meetaule\.com\/legal\/privacy" target="_blank" rel="noopener" data-i18n="consent\.privacy">Política de privacidad<\/a>/);
});

test("family and student greetings use the landing's handwriting and the footer contains only navigation", () => {
  assert.match(html, /class="question-step greeting" id="hello"/);
  assert.match(html, /class="ink-text greeting" id="a04-hello"/);
  assert.match(css, /\.question \.greeting,\s*\.purpose-heading \.greeting,\s*\.entry \.question-step \{\s*font: 600 22px\/1\.3 var\(--hand\)/);
  for (const page of [html, ...Object.values(guides)]) {
    const footer = page.match(/<footer class="site-footer">([\s\S]*?)<\/footer>/)?.[1];
    assert.ok(footer);
    assert.doesNotMatch(footer, /mailto:|admin@meetaule\.com/);
    assert.match(footer, /libro-de-reclamaciones/);
  }
});

test("the entry's type is the brand site's: its eyebrow in handwriting, its serif statement, its button's Inter", () => {
  const rule = (selector) => rules(css).find(([found]) => found.split("\n").pop().trim() === selector)?.[1] ?? "";
  assert.match(css, /--hand: "Caveat", var\(--sans\);/);
  assert.match(rule(".entry .question-step"), /font: 600 22px\/1\.3 var\(--hand\);\s*letter-spacing: 0;/);
  assert.match(rule(".entry .question-title"), /font: 400 40px\/1\.08 var\(--serif\);\s*letter-spacing: -0\.025em;/);
  assert.match(rule('.screen[data-screen="p03"] .question-title'), /font: 500 30px\/1\.12 var\(--serif\);\s*letter-spacing: -0\.01em;/);
  assert.match(rule(".provider"), /font: 600 16px\/1\.2 var\(--sans\);\s*letter-spacing: 0;/);
  assert.match(rule(".primary"), /font: 600 16px\/1\.2 var\(--sans\);/);
});

test("the entry leaves less air above its title on a screen that is not tall, so the small print ends above the cookie notice", () => {
  const rule = (text, selector) => rules(text).find(([found]) => found.split("\n").pop().trim() === selector)?.[1] ?? "";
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
  assert.match(css, /\n\.cookie-notice \{[^}]*bottom: max\(16px, env\(safe-area-inset-bottom\)\);/);
});

test("the entry's near-dark palette is the entry's alone, behind one switch (D45)", () => {
  // One place asks whether the system is dark, and all it holds is the entry's tokens.
  assert.equal(css.match(/prefers-color-scheme/g).length, 1);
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
  // Scripts do not decide the palette: the browser's bars read what the sheet says. (Google's button is
  // unseen since D46, so its theme follows nothing.)
  const signin = scripts["signin.js"];
  assert.doesNotMatch(css + signin, /--entry-google/);
  assert.match(bodyOf(signin, "tintBars"), /getComputedStyle\(document\.documentElement\)\.getPropertyValue\("--bg"\)/);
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
  assert.deepEqual([es.entry.email_placeholder, en.entry.email_placeholder], ["Ingresa tu correo electrónico", "Enter your email address"]);
  assert.match(entry, /<input id="email-address"[^>]*placeholder="Ingresa tu correo electrónico" data-i18n-attr="placeholder:entry\.email_placeholder"/);
  // The words written in the field stop short of the help: its 44 px and the 5 it stands off the edge.
  const rule = (selector) => rules(css).find(([found]) => found.split("\n").pop().trim() === selector)?.[1] ?? "";
  assert.match(rule(".entry-card .field .entry-email input"), /padding-right: 54px;/);
  assert.match(rule(".entry-help-control"), /position: absolute;[\s\S]*right: 5px;/);
  assert.match(rule(".entry-tooltip"), /right: 0;\s*bottom: calc\(100% \+ 9px\);/);
});

test("an email that is missing or is not one is said under the field: a red edge, a ringed «!» and the words, in both languages (D45)", () => {
  const entry = html.slice(html.indexOf('data-screen="p01"'), html.indexOf('data-screen="p03"'));
  // Right under the field's box, which holds the input and, at its end, the help (below).
  assert.match(entry, /<input id="email-address"[^>]*aria-describedby="email-error" \/>/);
  assert.match(entry, /<div class="entry-email">[\s\S]*?<\/div>\s*<\/div>\s*<p class="field-error" id="email-error" role="alert" data-i18n="entry\.email_invalid" hidden>/);
  const signin = scripts["signin.js"];
  // In both languages, as the entry's other words are.
  assert.deepEqual([es.entry.email_required, en.entry.email_required], ["Escribe tu correo electrónico.", "Enter your email address."]);
  assert.deepEqual([es.entry.email_invalid, en.entry.email_invalid], ["Revisa el correo: no parece una dirección válida.", "Check the email: it does not look like a valid address."]);
  // A 1 px edge in the error's colour, and the line under it: a ringed «!» and the words from the left.
  const rule = (selector) => rules(css).find(([found]) => found.split("\n").pop().trim() === selector)?.[1] ?? "";
  assert.match(rule('.entry-card .field [aria-invalid="true"]'), /border-color: var\(--danger\);/);
  assert.match(rule(".entry-card .field input"), /border: 1px solid transparent;/);
  assert.match(rule(".entry-card .field-error"), /display: flex;[^}]*font: 400 15px\/20px var\(--sans\);[^}]*text-align: left;/);
  assert.match(rule(".entry-card .field-error::before"), /border: 1\.5px solid currentColor;\s*border-radius: 50%;/);
  assert.match(rule(".entry-card .field-error::before"), /content: "!" \/ "";/);
});

test("a02 hands the browser to the child: first-steps.js's words in the child's language, the name as the parent wrote it", () => {
  const home = scripts["home.js"];
  const a02 = html.slice(html.indexOf('data-screen="a02"'), html.indexOf('data-screen="a04"'));
  assert.match(a02, /aria-labelledby="a02-title a02-name"/);
  for (const id of ["a02-yes", "a02-no", "a02-back"]) assert.match(a02, new RegExp(`<button type="button"[^>]*id="${id}"`), id);
  const [shown] = blocks(home, 'onShow("a02"');
  assert.match(shown, /const language = languageOf\(student\.language\);/);
  for (const [id, key] of [
    ["a02-lead", "handoff_lead"],
    ["a02-title", "handoff_title"],
    ["a02-yes", "handoff_yes"],
    ["a02-no", "handoff_no"],
    ["a02-back", "back"],
  ]) {
    assert.ok(shown.includes(`writeWords($("${id}"), "${key}", language`), id);
  }
  assert.match(bodyOf(home, "writeWords"), /element\.lang = language;/);
  // The name screen's «Empezar su primera sesión» opens it, in the place of the steps that made the
  // child; «Sí, soy yo» is a first run, «No soy yo» opens Configurar.
  assert.doesNotMatch(home + html, /done-start/);
  assert.match(bodyOf(home, "handOff"), /handoff = id;\s*if \(!handoffStudent\(\)\) return false;\s*go\("a02", \{ replace: true, fresh: true \}\);/);
  assert.match(blocks(home, '$("a02-yes").addEventListener("click"')[0], /confirmed = true;\s*study\(student\.id\);/);
  assert.match(blocks(home, '$("a02-no").addEventListener("click"')[0], /edit\(student, true\)/);
  // First run is page memory: what a02 confirmed, or a trial that has not started; the home and signing out forget it.
  assert.match(bodyOf(home, "firstRun"), /return confirmed \|\| \(plan\?\.plan === "trial" && !plan\.ends_at\);/);
  assert.match(blocks(home, 'onShow("home"')[0], /confirmed = false;/);
  assert.match(blocks(home, "onAccount((account) =>").join("\n"), /confirmed = false;[\s\S]*\$\("a02-name"\)\.textContent = "";/);
});

test("a child's screen says one short sentence an element, and what only an adult can fix has a line of its own (D33)", () => {
  const a05 = html.slice(html.indexOf('data-screen="a05"'), html.indexOf('<section class="screen" data-screen="session"'));
  assert.doesNotMatch(html, /Si el botón es de color/);
  assert.match(a05, /<p class="ink-text" id="a05-text"><\/p>/, "A05's line is written from first-steps.js");
  // The round buttons say what they are, by first-steps.js's keys.
  for (const [id, on, off] of [
    ["lobby-mic-text", "mic_on", "mic_off"],
    ["lobby-cam-text", "cam_on", "cam_off"],
    ["mic-text", "mic_active_short", "mic_off_short"],
  ]) {
    assert.match(html, new RegExp(`id="${id}" data-on="${on}" data-off="${off}"`), id);
  }
  assert.match(bodyOf(scripts["app.js"], "setRound"), /writeWords\(says, on \? says\.dataset\.on : says\.dataset\.off\);/);
  // The adult's line sits under the child's status line, and is not a live region: the line above is.
  const help = a05.match(/<p[^>]*\bid="check-help"[^>]*>/)?.[0] ?? "";
  assert.match(help, /class="device-note check-help"/);
  assert.doesNotMatch(help, /role=|aria-live/);
  assert.ok(a05.indexOf('id="check-status"') < a05.indexOf('id="check-help"') && a05.indexOf('id="check-help"') < a05.indexOf('id="mic-retry"'));
  assert.match(bodyOf(scripts["app.js"], "showCheck"), /writeWords\(\$\("check-help"\), micTrouble \? `\$\{micTrouble\}_help` : ""\);/);
  // A04's title is César's question again, with the greeting over it; A04 · Detalles' note and the card's are one sentence.
  assert.match(html, /<p class="ink-text greeting" id="a04-hello"><\/p>\s*<h2 class="ink-title" id="a04-title" tabindex="-1">¿Qué hacemos hoy\?<\/h2>/);
  assert.match(html, /id="subject-note" hidden>Aquí Aule te ayuda con lo que traigas\.<\/p>/);
  assert.match(html, /<p class="note" data-i18n="session\.answer_also">También puedes decirlo o mostrar tu cuaderno\.<\/p>/);
});

test("A04, A04 · Detalles and A05 speak the student's language, marked on each element, as a02 does", () => {
  const home = scripts["home.js"];
  assert.match(home, /const chosenLanguage = \(\) => languageOf\(chosen\?\.language\);/);
  const [a04] = blocks(home, 'onShow("a04"');
  for (const [id, key] of [
    ["a04-hello", '"a04_hello"'],
    ["a04-title", '"a04_title"'],
    ["a04-back", '"back"'],
  ]) {
    assert.ok(a04.includes(`writeWords($("${id}"), ${key}, language`), id);
  }
  assert.match(a04, /writeWords\(\$\("a04-hello"\), "a04_hello", language, \{ name: chosen\.name \}\);/);
  assert.match(a04, /writeWords\(button\.querySelector\("\.choice-words"\), kindKey\(button\.dataset\.kind\), language\);/);
  const [details] = blocks(home, 'onShow("a04-details"');
  for (const id of ["a04-details-title", "a04-details-back", "a04-details-line", "subject-note", "details-next"]) {
    assert.ok(details.includes(`writeWords($("${id}"), `), id);
  }
  for (const id of ["subject-label", "due-label", "topic-label"]) assert.ok(details.includes(`fieldLabel($("${id}"), `), id);
  assert.match(details, /new Option\(words\(`subject_\$\{subject\}`, language\), subject\)/);
  assert.match(details, /\$\("subject"\)\.lang = language;/);
  assert.match(details, /\$\("topic"\)\.lang = language;/);
  assert.match(bodyOf(home, "fieldLabel"), /label\.lang = language;/);
  assert.match(bodyOf(home, "writeWords"), /element\.lang = language;/);
  // A05: its title and line, its buttons' names and «Volver».
  const app = scripts["app.js"];
  assert.match(bodyOf(app, "showRecoverable"), /else writeWords\(\$\("a05-title"\), "a05_title"\);/);
  const lobby = bodyOf(app, "openLobby");
  for (const write of ['writeWords($("a05-text"), "a05_line");', 'nameRound($("lobby-mic"), "mic_label");', 'nameRound($("lobby-cam"), "cam_label");', 'writeWords($("lobby-back"), "back");']) {
    assert.ok(lobby.includes(write), write);
  }
  assert.match(bodyOf(app, "nameRound"), /button\.setAttribute\("aria-label", words\(key, language\)\);\s*button\.lang = language;/);
  assert.doesNotMatch(app, /A05_TITLE/);
  // Signed out, A04's greeting, which names the child, goes.
  assert.match(blocks(home, "onAccount((account) =>").join("\n"), /\$\("a04-hello"\)\.textContent = "";/);
});

test("the home says what each child did in their latest sessions, facts only, and links a separate reading screen (D35, D43)", () => {
  const home = scripts["home.js"];
  // Asked for each student together, once the account is read again and the rows drawn for it (a
  // session just changed it, so the rows are drawn twice), and drawn only while that row still shows.
  assert.doesNotMatch(bodyOf(home, "drawHome"), /drawSessions/);
  assert.match(blocks(home, 'onShow("home"')[0], /readAgain\(\)\.then\(\(home\) => \{\s*if \(home\) drawSessions\(\);\s*\}\);/);
  assert.equal((home.match(/\bdrawSessions\(\)/g) ?? []).length, 2, "its definition and that one call");
  // The lines are written from the facts as read (sayLines), which are kept to say them again in a
  // language just picked, without asking again; signing out forgets them.
  const draw = bodyOf(home, "drawSessions") + bodyOf(home, "sayLines");
  assert.match(draw, /call\("api\/student\/sessions", \{ student_id: item\.dataset\.student \}\)/);
  assert.match(draw, /if \(current\(\) !== "home" \|\| !item\.isConnected\) return;/);
  assert.match(draw, /sessionLine\(facts, \{ language: language\(\) \}\)/);
  assert.equal((home.match(/call\("api\/student\/sessions"/g) ?? []).length, 1);
  assert.match(blocks(home, "onAccount((account) =>").join("\n"), /sessionsOf\.clear\(\);/);
  // A failed read leaves the row as it is.
  assert.match(draw, /\(\) => undefined,\s*\);/);
  // Text only: nothing the platform sent becomes markup.
  assert.doesNotMatch(draw, /innerHTML/);
  // The facts and summaries link belong to the row; the link also reaches an empty state.
  const row = bodyOf(home, "row");
  assert.match(row, /sessions\.className = "student-sessions";/);
  assert.match(row, /sessions\.setAttribute\("aria-label", homeWords\("list", language\(\), \{ name: student\.name \}\)\);/);
  assert.match(row, /summaries\.className = "link student-summaries";/);
  assert.ok(row.includes('summaries.addEventListener("click", () => openSummaries(student))'));
  assert.doesNotMatch(row + draw, /summaries\.hidden|\.student-summaries.*\.hidden/);
  // Its name starts with its visible words (WCAG 2.5.3), and it is a whole 44 px target.
  assert.match(row, /summaries\.setAttribute\("aria-label", homeWords\("see_summaries_of", language\(\), \{ name: student\.name \}\)\);/);
  assert.match(rules(css).find(([selector]) => selector.replace(/\/\*[\s\S]*?\*\//g, "").trim() === ".student-summaries")?.[1] ?? "", /min-height: 44px;/);
  const editor = html.slice(html.indexOf('data-screen="editor"'), html.indexOf('data-screen="a02"'));
  assert.doesNotMatch(editor, /id="past"|id="past-title"/);
  assert.ok(html.includes('data-screen="summaries"'));
  // The home itself never shows a review's words, a topic or what was said.
  for (const text of [home, scripts["summaries.js"]]) assert.doesNotMatch(text, /guardian_summary|next_step|\.summary\b|\.topic\b|transcript/);
  assert.match(html, /web-only and built from it, ul\.student-sessions/);
});

test("A16's second line shows on a first run, now that the home says what each session was", () => {
  const intro = bodyOf(scripts["app.js"], "showIntro");
  assert.match(intro, /writeWords\(\$\("session-parent"\), firstSession && !tutorLate \? "intro_parent" : ""\);/);
  const line = html.match(/<p[^>]*\bid="session-parent"[^>]*>/)?.[0] ?? "";
  assert.match(line, /class="session-intro"/);
  assert.doesNotMatch(line, /role=|aria-live/, "not live: the line above is");
  assert.ok(html.indexOf('id="session-intro"') < html.indexOf('id="session-parent"'));
});

test("consent leads to the name, which starts the first session: P12 is folded in, and the grade is the one thing asked with it (D34)", () => {
  const onboarding = scripts["onboarding.js"];
  // «Autorizo» goes to the name; the interview's answers are no longer held from P04.
  const [consent] = blocks(onboarding, '$("consent-form").addEventListener("submit"');
  assert.match(consent, /held = \{ remembers: \$\("keep"\)\.checked, keepsTranscripts: \$\("keep"\)\.checked \};\s*go\("p10-name"\);/);
  assert.doesNotMatch(html, /data-screen="p12"|id="p12-/);
  // Two ways out of the name: the first session (handed to the child) only from «Empezar su
  // primera sesión», and only while the plan has a session; else the home says the child is made.
  const name = html.slice(html.indexOf('data-screen="p10-name"'), html.indexOf('data-screen="p14"'));
  assert.match(name, /<button type="submit" class="link" id="child-later" data-i18n="child\.later">Empezar más tarde<\/button>\s*<button type="submit" class="primary" id="child-start" data-i18n="child\.start">Empezar su primera sesión<\/button>/);
  const [submit] = blocks(onboarding, '$("child-name-form").addEventListener("submit"');
  assert.match(submit, /const starting = event\.submitter\?\.id === "child-start";/);
  assert.match(submit, /if \(starting && planOpen && handOff\(made\.id\)\) return;\s*go\("home", \{ replace: true, fresh: true, message: t\("child\.done", \{ name: made\.name \}\), tone: "info" \}\);/);
  assert.equal(es.child.done, "Listo. Aule ya conoce a {name}.");
  assert.equal((onboarding.match(/\bhandOff\(/g) ?? []).length, 1, "and nowhere else");
  // One press, one child: the buttons stay disabled once the child is made, until the screen shows again.
  assert.match(submit, /\} catch \(error\) \{\s*for \(const id of \["child-start", "child-later"\]\) \$\(id\)\.disabled = false;/);
  assert.doesNotMatch(submit, /finally/);
  assert.match(blocks(onboarding, 'onShow("p10-name"')[0], /for \(const id of \["child-start", "child-later"\]\) \$\(id\)\.disabled = false;/);
  // Enter in the name is the primary button, not the link that comes first in the form.
  const [enter] = blocks(onboarding, '$("child-name").addEventListener("keydown"');
  assert.match(enter, /if \(!\$\("child-start"\)\.disabled\) \$\("child-name-form"\)\.requestSubmit\(\$\("child-start"\)\);/);
  // With no session left: «Guardar» alone, and the plan's line.
  const shown = blocks(onboarding, 'onShow("p10-name"')[0];
  assert.match(shown, /\$\("child-start"\)\.textContent = t\(planOpen \? "child\.start" : "common\.save"\);/);
  assert.deepEqual([es.child.start, es.common.save], ["Empezar su primera sesión", "Guardar"]);
  assert.match(shown, /\$\("child-later"\)\.hidden = !planOpen;/);
  assert.match(shown, /\$\("child-plan"\)\.hidden = planOpen;/);
  // The grade (A2): optional, the interview's grades and «Prefiero decirlo después», none chosen at
  // first and none for the next child; sent as the interview sends it, and nothing else of the interview.
  assert.match(name, /<select id="child-grade">\s*<option value="" disabled selected data-i18n="child\.grade_choose">Elige su grado<\/option>\s*<\/select>/);
  assert.match(name, /<span data-i18n="child\.grade_label">¿En qué grado está\?<\/span> <span class="optional" data-i18n="common\.optional">opcional<\/span>/);
  // The first option stays the markup's own, which only asks; the grades and the last one are named in the page's language.
  assert.match(bodyOf(onboarding, "drawGrades"), /\$\("child-grade"\)\.options\[0\],\s*\.\.\.GRADES\.map\(\(grade\) => new Option\(gradeName\(grade\), grade\)\),\s*new Option\(t\("child\.grade_later"\), "later"\),/);
  assert.equal(es.child.grade_later, "Prefiero decirlo después");
  assert.match(bodyOf(onboarding, "drop"), /\$\("child-grade"\)\.selectedIndex = 0;/);
  assert.match(submit, /grade: GRADES\.includes\(grade\) \? grade : null,/);
  assert.match(submit, /interests: \[\],\s*tone: "calido",\s*note: "",/);
  // Asked only after consent: the name screen needs it.
  assert.ok(html.indexOf('data-screen="p04"') < html.indexOf('data-screen="p10-name"'));
});

test("the name is inline on the code screen and never stored on the device (D42)", () => {
  const code = html.slice(html.indexOf('data-screen="p03"'), html.indexOf('data-screen="p04"'));
  assert.match(code, /id="email-name-field" hidden/);
  assert.match(code, /id="email-name" type="text" autocomplete="name" maxlength="120"/);
  assert.ok(bodyOf(scripts["signin.js"], "forgetAddress").includes('$("email-name").value = ""'));
});

test("the interview is offered on the home after the first session, and its save keeps the consents as they were", () => {
  const home = scripts["home.js"];
  const row = bodyOf(home, "row");
  assert.match(row, /if \(!student\.interests\?\.length && !student\.note\) \{/);
  assert.match(row, /interview\.dataset\.interview = student\.id;/);
  assert.match(row, /interview\.textContent = t\("home\.interview", \{ name: student\.name \}\);/);
  assert.equal(es.home.interview, "Cuéntale a Aule sobre {name}");
  // A whole target, 44 px tall, as every paper control is (D21).
  assert.match(css.match(/\n\.student-interview \{([^}]*)\}/)?.[1] ?? "", /min-height: 44px;/);
  const onboarding = scripts["onboarding.js"];
  assert.match(onboarding, /need\("interview", \(\) => interviewing !== null\);/);
  assert.match(onboarding, /\$\("interview-later"\)\.addEventListener\("click", \(\) => go\("home"\)\);/);
  assert.match(onboarding, /\$\("interview-start"\)\.addEventListener\("click", \(\) => go\("p06-grade"\)\);/);
  // The grade the family gave shows chosen, and skipping a question keeps its answer.
  assert.match(blocks(onboarding, 'onShow("p06-grade"')[0], /button\.dataset\.grade === interviewing\?\.grade/);
  assert.match(onboarding, /\$\("grade-skip"\)\.addEventListener\("click", \(\) => go\("p06"\)\);/);
  // Read first, then saved with the consents and the relationship as read: profileFrom reads a missing flag as «no».
  const save = bodyOf(onboarding, "saveInterview");
  assert.ok(save.indexOf('call("api/student/read"') < save.indexOf('call("api/student/save"'));
  for (const kept of ["remembers: student.remembers,", "keeps_transcripts: student.keepsTranscripts,", "relationship: student.relationship,", "language: student.language,", "tone: student.tone,"]) {
    assert.ok(save.includes(kept), kept);
  }
  assert.match(save, /\.\.\.\(student\.subjects \? \{ subjects: student\.subjects \} : \{\}\)/);
  assert.match(save, /return say\(t\("common\.save_failed"\)\);/);
  assert.match(save, /go\("home", \{ message: t\("interview\.thanks", \{ name \}\), tone: "info" \}\);/);
  assert.deepEqual([es.common.save_failed, es.interview.thanks], ["No se pudo guardar. Inténtalo otra vez.", "Gracias. Aule ya sabe más de {name}."]);
  // The interview's grade comes first, as its first question.
  const order = ["p05", "p06-grade", "p06", "p07"].map((id) => html.indexOf(`data-screen="${id}"`));
  assert.deepEqual([...order].sort((a, b) => a - b), order);
});

test("each new state of the first steps names where it comes from in the Figma, or says it is web-only", () => {
  const a05 = html.slice(html.indexOf('data-screen="a05"'), html.indexOf('data-screen="session"'));
  assert.match(a05, /Pendiente · Sesión del alumno 260:654 \(the bar and its line\), 260:716 \(blocked\)/);
  assert.match(a05, /web-only state of A05 \(260:654\): the check/);
  assert.match(a05, /web-only state of A05: the sound test, a device link \(410:1375\)/);
  const session = html.slice(html.indexOf('data-screen="session"'), html.indexOf('data-screen="session-end"'));
  assert.match(session, /A16 Hola, soy Aule \(no longer in the file, only in its version history; no Vigente counterpart\), first run/);
  assert.match(session, /web-only state of the session: Aule did not arrive/);
  assert.match(session, /web-only state of the talk button/);
  assert.match(session, /web-only state of the session: the stage/);
  for (const component of ["Botón/Compacto 191:1396", "Cuadro/Opción 190:806"]) assert.ok(html.includes(component), component);
});

/** The session's section, from its opening tag to the end screen's. */
const sessionHtml = () => html.slice(html.indexOf('<section class="screen" data-screen="session"'), html.indexOf('data-screen="session-end"'));

test("the session puts Aule's face on a stage, which a drawing or the camera takes while it shows (D30)", () => {
  const session = sessionHtml();
  // The stage holds the face, the board and the camera, in that order; the section no longer is #stage.
  assert.doesNotMatch(session.match(/<section[^>]*>/)[0], /id="stage"/);
  const stage = session.match(/\n( *)<div class="stage" id="stage" data-shows="face">[\s\S]*?\n\1<\/div>/)?.[0] ?? "";
  const at = (id) => stage.indexOf(`id="${id}"`);
  assert.ok(at("tutor") > 0 && at("tutor") < at("board") && at("board") < at("camera-view"), "face, board, camera");
  assert.ok(at("camera") > at("camera-view"), "the video is in the camera's view");
  const emptyBoard = stage.match(/<figure id="board" class="board" hidden aria-live="polite">([\s\S]*?)<\/figure>/)?.[1];
  assert.ok(emptyBoard, "the session board starts hidden");
  assert.match(emptyBoard, /<div id="board-drawing"><\/div>/, "there is no initial drawing");
  assert.match(emptyBoard, /id="board-adjust"[^>]*hidden/, "no exercise controls appear until a tutor requests them");
  assert.match(emptyBoard, /<p id="board-narration" hidden><\/p>/);
  assert.match(bodyOf(scripts["app.js"], "teardown"), /\$\("board-drawing"\)\.replaceChildren\(\);/);
  assert.doesNotMatch(bodyOf(scripts["app.js"], "teardown"), /\$\("board"\)\.replaceChildren\(/);
  assert.doesNotMatch(session, /id="garden(?:-toggle)?"/);
  assert.match(stage, /<div class="camera-view" id="camera-view" hidden>/);
  assert.match(stage, /<p id="tutor-state" class="tile-state" role="status">/);
  // The camera tile, its sentence, the empty board's sentence and the ink sentence are gone.
  for (const gone of ["board-empty", "camera-off", "tile-label", "pantalla de tinta", "Aquí verás lo que Aule te muestre"]) {
    assert.ok(!html.includes(gone), `index.html: ${gone}`);
    assert.ok(!scripts["app.js"].includes(gone), `app.js: ${gone}`);
  }
  const app = scripts["app.js"];
  // What the stage shows comes from the camera's view and the board, and every change of either says so.
  assert.match(bodyOf(app, "showStage"), /\$\("stage"\)\.dataset\.shows = !\$\("camera-view"\)\.hidden \? "camera" : !\$\("board"\)\.hidden \? "drawing" : "face";/);
  for (const name of ["paintBoard", "showCamera", "teardown"]) assert.match(bodyOf(app, name), /\bshowStage\(\);/, name);
  // A new exercise, or the one in hand posed again, brings the board back to it (D40).
  const toCard = bodyOf(app, "boardToCard");
  assert.match(toCard, /if \(!boardHistory\.selected\)\s*\{[^}]*\$\("board-drawing"\)\.replaceChildren\(\);[^}]*\$\("board"\)\.hidden = true;/);
  assert.match(toCard, /boardShows = null;\s*showStage\(\);/);
  // A drawing stays until the next one, a new exercise or the end: no timer brings the face back.
  assert.doesNotMatch(bodyOf(app, "draw"), /setTimeout/);
  // While the camera shows, a drawing waits under it.
  assert.match(css, /\.stage\[data-shows="camera"\] > \.board \{\s*display: none;/);
  // «Modo tinta» is the team's: hidden in the markup, available to the team and off when joining.
  assert.match(session, /<button type="button" class="compact" id="device" aria-pressed="false" hidden data-i18n="session\.ink_off">/);
  assert.match(app, /let inkMode = false;/);
  assert.match(
    bodyOf(app, "join"),
    /const team = getAccount\(\)\.team === true;\s*inkMode = false;\s*\$\("device"\)\.hidden = !team;\s*\$\("board"\)\.classList\.toggle\("device", inkMode\);/,
  );
  assert.equal((app.match(/\$\("device"\)\.hidden = /g) ?? []).length, 1, "nothing else shows it");
  // The ink screen draws only an exercise it kept: it has no placeholder of its own.
  assert.match(bodyOf(app, "showInk"), /^\s*if \(boardShows\) return;\s*if \(lastExercise\) draw\(lastExercise\);\s*$/);
});

test("«Terminar» comes last in the page, after the talk button and the typed message, and the bar draws it on the title's row", () => {
  const session = sessionHtml();
  const end = session.indexOf('id="end"');
  for (const id of ["talk", "type", "typed", "cam", "cam-send", "cam-cancel", "device", "mic"]) {
    assert.ok(session.indexOf(`id="${id}"`) !== -1 && session.indexOf(`id="${id}"`) < end, `#${id} comes before «Terminar»`);
  }
  assert.ok(session.indexOf('class="session-bar-end"') > session.indexOf('class="talking"'));
  assert.match(session, /Last in the page's order, first in the bar: a Tab never reaches «Terminar» before the talk button/);
  // Every rule for exactly this selector, wherever it is in the sheet.
  const row = (selector) =>
    rules(css)
      .filter(([found]) => found.replace(/\/\*[\s\S]*?\*\//g, "").trim() === selector)
      .map(([, body]) => body)
      .join("\n");
  assert.match(row(".session-title"), /grid-row: 1;/);
  assert.match(row(".session-bar-end"), /grid-row: 1;/);
  assert.match(row(".session-bar-end"), /justify-self: end;/);
  // A long title never runs under the clock and «Terminar».
  assert.match(row(".session-title"), /padding-right: 168px;/);
  assert.match(row(".session-end"), /min-height: 44px;/);
});

test("«Mostrar mi tarea» shows what the camera sees on this device first; «Listo» sends one picture, «Cancelar» and the wait turn it off (D31)", () => {
  const session = sessionHtml();
  assert.match(session, /<button type="button" class="compact" id="cam" hidden><span class="icon" data-icon="videocam" aria-hidden="true"><\/span>Mostrar mi tarea<\/button>/);
  // A status, never hidden, only empty; it takes the keyboard's place as the camera opens.
  assert.match(session, /<p class="camera-aim" id="camera-aim" role="status" tabindex="-1"><\/p>/);
  assert.match(session, /<button type="button" class="ink-button send" id="cam-send" hidden>Listo<\/button>/);
  assert.match(session, /<button type="button" class="ink-link" id="cam-cancel" hidden>Cancelar<\/button>/);
  const app = scripts["app.js"];
  const aim = bodyOf(app, "aimCamera");
  assert.match(aim, /^\s*if \(showing \|\| aiming \|\| !room \|\| !tutorIdentity\) return;/);
  assert.match(aim, /track = await createLocalVideoTrack\(CAMERA\);/);
  assert.match(aim, /writeWords\(\$\("camera-aim"\), "camera_aim"\);/);
  // The focus goes to the line that says what to do, never to «Listo», where Space, the talk
  // key, would send a picture; «Listo» is scrolled into sight, clear of the shelf.
  assert.match(aim, /\$\("camera-aim"\)\.focus\(\{ preventScroll: true \}\);\s*\$\("cam-send"\)\.scrollIntoView\(\{ block: "nearest" \}\);/);
  assert.doesNotMatch(app, /\$\("(cam-send|cam-cancel)"\)\.focus\(/);
  // The coach waits while the child aims: its shelf would cover «Listo» on a small phone.
  assert.match(bodyOf(app, "showCoach"), /manualTurns && tutorReady && wanted\.mic && !aiming/);
  assert.match(aim, /showCoach\(\);/);
  assert.match(bodyOf(app, "stopAiming"), /showCoach\(\);/);
  // After the wait the line says the camera went off, for a moment.
  assert.match(aim, /aimTimer = setTimeout\(\(\) => stopAiming\(\{ waited: true \}\), AIM_MS\);/);
  assert.match(bodyOf(app, "stopAiming"), /writeWords\(\$\("camera-aim"\), waited \? "camera_off" : ""\);\s*if \(waited\) \{\s*aimNoteTimer = setTimeout\(\(\) => \{\s*writeWords\(\$\("camera-aim"\), ""\);\s*showCoach\(\);\s*\}, PASSING_MS\);/);
  // The coach waits while that line says anything: on a small phone its shelf would cover it.
  assert.match(bodyOf(app, "showCoach"), /!aiming && !\$\("camera-aim"\)\.textContent/);
  const stopping = bodyOf(app, "stopAiming");
  assert.ok(stopping.indexOf('waited ? "camera_off"') < stopping.indexOf("showCoach();"), "the line is written before the coach looks at it");
  assert.match(app, /const AIM_MS = 30_000;/);
  // «Listo» does nothing unless the camera is pointed, and the wait ends as it is pressed.
  const send = bodyOf(app, "showWork");
  assert.match(send, /^\s*if \(!aiming \|\| showing \|\| !aimTrack \|\| !room \|\| !tutorIdentity\) return;/);
  assert.ok(send.indexOf("clearTimeout(aimTimer);") < send.indexOf("publishTrack("));
  assert.ok(send.indexOf("publishTrack(") < send.indexOf('method: "show_work"'), "published, then the tutor is asked");
  // While the picture goes, «Cancelar» cannot be pressed either; and a camera that went off
  // while it was being published (the session ended) is never looked at.
  assert.match(send, /\$\("cam-send"\)\.disabled = true;\s*\$\("cam-cancel"\)\.disabled = true;/);
  assert.match(send, /sent = \{ track, room: sending \};[\s\S]*?\.publishTrack\(track, \{ source: Track\.Source\.Camera \}\)\.catch\(\(error\) => \{\s*sent = null;\s*throw error;\s*\}\);\s*\/\/[^\n]*\n\s*\/\/[^\n]*\n\s*if \(!aiming \|\| aimTrack !== track \|\| room !== sending\) return;/);
  assert.match(send, /await new Promise\(\(resolve\) => setTimeout\(resolve, SHOWN_MS\)\);/);
  assert.match(send, /finally \{[\s\S]*\$\("cam-cancel"\)\.disabled = false;\s*await stopAiming\(\);/);
  // Off: what «Listo» published is taken back by the track, also while its publish is still on
  // its way (livekit-client's unpublishTrack waits for it), and the camera is stopped either way.
  const stop = bodyOf(app, "stopAiming");
  assert.match(stop, /clearTimeout\(aimTimer\);\s*aiming = false;/);
  assert.match(stop, /if \(sent\?\.track === track\) \{\s*const taken = sent\.room;\s*sent = null;\s*await taken\.localParticipant\.unpublishTrack\(track\)/);
  assert.doesNotMatch(stop, /getTrackPublication/, "not by the source, whose first publication may be another");
  assert.match(stop, /track\.stop\(\);/);
  assert.match(stop, /hideKeepingFocus\(\$\("cam-send"\), \$\("session-title"\)\);/);
  // The keyboard's place, when it was on the camera's row, goes back to talking.
  assert.match(stop, /if \(placed\) focusTalk\(\);/);
  assert.match(bodyOf(app, "focusTalk"), /\[manualTurns \? \$\("talk"\) : null, \$\("cam"\)\]/);
  // A camera already stopped is shown as off.
  assert.match(bodyOf(app, "showCamera"), /publication\.track\.mediaStreamTrack\?\.readyState !== "ended"/);
  assert.match(app, /\$\("cam-send"\)\.addEventListener\("click", \(\) => showWork\(\)\);/);
  assert.match(app, /\$\("cam-cancel"\)\.addEventListener\("click", \(\) => stopAiming\(\)\);/);
  // The session's end turns it off too.
  const teardown = bodyOf(app, "teardown");
  assert.match(teardown, /clearTimeout\(aimTimer\);\s*aiming = false;\s*aimTrack\?\.stop\(\);/);
  assert.match(teardown, /sent = null;/);
  assert.match(teardown, /\$\("cam-cancel"\)\.disabled = false;/);
  assert.match(teardown, /\$\("camera-view"\)\.hidden = true;/);
  // «Mostrar mi tarea» shows once the tutor is ready, and gives its place to «Listo» while the camera is on.
  assert.match(bodyOf(app, "showCamera"), /\$\("cam"\)\.hidden = !tutorReady \|\| aiming;/);
  assert.match(bodyOf(app, "watchTutor"), /showTalk\(\);\s*\/\/[^\n]*\n\s*if \(room\) showCamera\(\);/);
});

test("the line under Aule's face says whose turn it is, and follows the hold", () => {
  const app = scripts["app.js"];
  assert.doesNotMatch(app, /STATE_TEXT/);
  const state = bodyOf(app, "setTutorState");
  // «Tu turno» only once Aule has the child's turn: not in the tail after letting go, nor while
  // end_turn is on its way (closingTurn), when it would say so before Aule heard the turn.
  assert.match(state, /if \(state === "listening"\) \{\s*if \(!wanted\.mic\) key = "ready_to_read";\s*else if \(manualTurns && !talking && !closingTurn\) key = "your_turn";/);
  const [, closing] = bodyOf(app, "stopTalking").match(/closingTurn = true;([\s\S]*?)closingTurn = false;/) ?? [];
  assert.match(closing ?? "", /showTalk\(\);/, "the line is written as the turn closes, and again once it has");
  assert.match(state, /const text = words\(`state_\$\{key\}`, language\);/);
  // Written only when it changes, so a status that stays is not said again.
  assert.match(state, /if \(line\.textContent !== text \|\| line\.lang !== language\) write\(line, text, language\);/);
  assert.match(app, /function setTutorState\(state = \$\("tutor"\)\.dataset\.state\)/);
  // The hold starts and ends in showTalk, which writes the line again.
  assert.match(bodyOf(app, "showTalk"), /\bsetTutorState\(\);/);
  // Nothing is heard before the tutor is ready, so the open microphone's switch waits for it.
  assert.match(bodyOf(app, "showTalk"), /\$\("mic-group"\)\.hidden = holdToTalk \|\| !tutorReady;/);
  assert.match(sessionHtml(), /<div class="mic-group" id="mic-group" hidden>/);
  const actions = sessionHtml().slice(sessionHtml().indexOf('<div class="session-actions">'), sessionHtml().indexOf('<section id="card"'));
  assert.match(actions, /id="cam"[\s\S]+id="mic-group"[\s\S]+id="mic"/);
});

test("the session's own words follow the student's language: «Terminar», the clock, the typed message, the conversation and who said what", () => {
  const app = scripts["app.js"];
  assert.match(bodyOf(app, "join"), /coaching = firstSession;\s*sessionWords\(\);/);
  const said = bodyOf(app, "sessionWords");
  assert.match(said, /writeWords\(\$\("end"\), "end_session"\);/);
  assert.match(said, /writeWords\(\$\("type-send"\), "send"\);/);
  for (const [id, attribute, key] of [
    ["clock", "aria-label", "clock_label"],
    ["typed", "aria-label", "type_label"],
    ["typed", "placeholder", "type_placeholder"],
    ["transcript", "aria-label", "conversation"],
  ]) {
    assert.ok(said.includes(`[$("${id}"), "${attribute}", "${key}"]`), `${id} ${attribute}`);
  }
  // Marked with the language, so a screen reader reads the conversation's lines in it (WCAG 3.1.2).
  assert.match(said, /element\.lang = language;/);
  assert.match(sessionHtml(), /<button type="submit" class="compact" id="type-send">Enviar<\/button>/);
  // Who said each line, in that language; no Spanish «Tú» is written into a line.
  assert.doesNotMatch(app, /dataset\.name = (?:mine \? )?"Tú/);
  // «Mira mi trabajo.» after the camera's «Listo», and after «Subir una foto».
  assert.equal((app.match(/dataset\.name = words\("you(?:_typed)?", sessionLanguage\(\)\)/g) ?? []).length, 3);
  // A typed message and a tapped answer (D44) are named as sendTyped is told: «Tú (escrito)», «Tú».
  assert.match(bodyOf(app, "sendTyped"), /line\.dataset\.name = words\(who, sessionLanguage\(\)\);/);
  assert.match(app, /await sendTyped\(text, "you_typed"\);/);
  assert.match(app, /send: \(text\) => sendTyped\(text, "you"\),/);
  assert.match(app, /line\.dataset\.name = mine \? words\("you", sessionLanguage\(\)\) : "Aule";/);
  // What went wrong with a turn or a typed message, too.
  for (const key of ["talk_not_started", "turn_unheard", "message_failed"]) assert.ok(app.includes(`words("${key}", language)`), key);
});

test("a camera the session cannot use says so to the child, and under it, smaller and not live, what an adult can do (D33)", () => {
  const app = scripts["app.js"];
  const help = sessionHtml().match(/<p[^>]*\bid="session-help"[^>]*>/)?.[0] ?? "";
  assert.match(help, /class="device-note session-help"/);
  assert.doesNotMatch(help, /role=|aria-live/, "the message line above it is the alert");
  assert.ok(sessionHtml().indexOf("data-message") < sessionHtml().indexOf('id="session-help"'));
  const trouble = bodyOf(app, "cameraTrouble");
  assert.match(trouble, /showPassingMessage\(words\(key, language\), language\);\s*writeWords\(\$\("session-help"\), `\$\{key\}_help`\);/);
  // Both the camera's ways in say it this way, and the adult's line goes with the child's.
  assert.equal((app.match(/cameraTrouble\(error\?\.name\)/g) ?? []).length, 2);
  assert.doesNotMatch(app, /words\(cameraProblem\(/);
  assert.match(bodyOf(app, "showMessage"), /writeWords\(\$\("session-help"\), ""\);/);
  assert.match(bodyOf(app, "teardown"), /writeWords\(\$\("session-help"\), ""\);/);
});

test("Space holds to talk on the talk button and on the camera's buttons, and never presses them", async () => {
  const app = scripts["app.js"];
  // A child who talks with Space presses it wherever the focus is: on «Mostrar mi tarea», «Listo»
  // or «Cancelar» it would open the camera or send a picture (the review of 24 Nov). Enter still
  // presses them; Space on any other control (and in a field) is that control's.
  const source = ["SPACE_TALKS", "typing"].map((name) => app.match(new RegExp(`const ${name} = [^\\n]*;`))?.[0] ?? "").join("\n");
  const { runInNewContext } = await import("node:vm");
  const typing = runInNewContext(`${source}\ntyping`);
  for (const id of ["talk", "cam", "cam-send", "cam-cancel"]) assert.equal(typing({ tagName: "BUTTON", id }), false, id);
  for (const [tagName, id] of [["BUTTON", "end"], ["BUTTON", "device"], ["BUTTON", "answer-send"], ["INPUT", "typed"], ["TEXTAREA", "explanation-text"], ["SELECT", ""]]) {
    assert.equal(typing({ tagName, id }), true, `${tagName}#${id}`);
  }
  assert.equal(typing({ tagName: "P", id: "camera-aim" }), false);
  // On an answer to tap, or «Listo» under several, Space talks too (D44).
  const inChoices = (selector) => (selector === ".choices" ? {} : null);
  assert.equal(typing({ tagName: "BUTTON", id: "", closest: inChoices }), false);
  assert.equal(typing({ tagName: "BUTTON", id: "end", closest: () => null }), true);
  // Held, the key repeats: every keydown it talks on is stopped (no scroll, no press), and the
  // turn starts once; its keyup is stopped too, so a focused button is never clicked.
  const [down] = blocks(app, 'document.addEventListener("keydown"');
  assert.match(down, /if \(!spaceTalks\(event\)\) return;\s*\/\/[^\n]*\n\s*event\.preventDefault\(\);\s*if \(!event\.repeat\) startTalking\(\);/);
  const [up] = blocks(app, 'document.addEventListener("keyup"');
  assert.match(up, /if \(spaceTalks\(event\)\) event\.preventDefault\(\);/);
  assert.match(app, /const spaceTalks = \(event\) => event\.code === "Space" && manualTurns && current\(\) === "session" && !typing\(event\.target\);/);
});

test("the stage gives a drawing and the camera the room they need, and the camera shows all of its frame (D30, D31)", () => {
  const media = [...css.matchAll(/@media ([^{]+)\{((?:[^{}]*\{[^{}]*\})+)\s*\}/g)].map(([, query, body]) => [query.trim(), body]);
  const block = (query) => media.filter(([found]) => found === query).map(([, body]) => body).join("\n");
  // A rule by its selector, past the comment before it.
  const rule = (selector) => rules(css).find(([found]) => found.replace(/\/\*[\s\S]*?\*\//g, "").trim() === selector);
  // The preview is the whole frame, letterboxed on the stage's paper: the child aims with what Aule gets.
  const [, video] = rule(".camera-view video") ?? [];
  assert.match(video ?? "", /object-fit: contain;/);
  // The face's height is --stage; on one column a drawing takes the full width at 800 × 480's
  // shape, with its band (up to 36 % of a tall screen), and the camera what the screen leaves above
  // «Listo» and the shelf. Neither is made smaller for what comes after it: the page scrolls.
  assert.match(rule(".stage")?.[1] ?? "", /height: var\(--stage\);/);
  const one = block("(max-width: 900px) and (min-height: 640px), (max-width: 559px)");
  assert.match(one, /\.work > \.stage\[data-shows="drawing"\] \{\s*flex: none;\s*height: min\(calc\(\(100vw - 36px\) \* 0\.6 \+ 68px\), max\(240px, 36vh\)\);/);
  assert.match(one, /\.work > \.stage\[data-shows="camera"\] \{\s*flex: none;\s*height: clamp\(180px, min\(calc\(100vw \+ 32px\), calc\(100vh - 318px - var\(--route-room, 0px\) - var\(--controls-room, 0px\)\)\), 560px\);/);
  assert.match(one, /:has\(#route:not\(\[hidden\]\)\) \{\s*--route-room: 33px;/);
  assert.match(one, /:has\(#board-controls:not\(\[hidden\]\)\) \{\s*--controls-room: 60px;/);
  // On a short screen from 560 px the stage leaves room for what shows over and under it: A16's
  // lines with the face, an engine's route and the camera's line.
  const short = block("(min-width: 560px) and (max-width: 900px) and (max-height: 639px)");
  assert.match(short, /--stage: max\(160px, calc\(100vh - 128px - var\(--intro-room, 0px\) - var\(--route-room, 0px\) - var\(--aim-room, 0px\)\)\);/);
  assert.match(short, /:has\(\.session-intro:not\(:empty\)\):has\(\.stage\[data-shows="face"\]\) \{\s*--intro-room: 72px;/);
  assert.match(short, /:has\(#route:not\(\[hidden\]\)\) \{\s*--route-room: 29px;/);
  assert.match(short, /:has\(\.camera-aim:not\(:empty\)\) \{\s*--aim-room: 16px;/);
  // Under 901 px, and on a screen up to 900 px tall, A16's lines step aside while a drawing or the
  // camera shows: out of sight, not out of the tree, since the first is a status.
  const aside = block("(max-width: 900px), (max-height: 900px)");
  assert.match(aside, /:has\(\.stage:not\(\[data-shows="face"\]\)\) \.session-intro:not\(:empty\) \{[^}]*clip: rect\(0 0 0 0\);/);
  const [, lines] = aside.match(/\.session-intro:not\(:empty\) \{([^}]*)\}/) ?? [];
  assert.ok(lines);
  assert.doesNotMatch(lines, /display: none/);
  // Under 901 px an exercise card takes the room, and Aule's face goes to its band.
  assert.match(block("(max-width: 900px)"), /:has\(#card:not\(\[hidden\]\)\) \.stage\[data-shows="face"\] \{\s*height: auto;/);
  // The message line's empty place takes no row: the stage starts right under the title.
  assert.ok(rule(".session-message:not(:has(> :not([hidden])))"));
});

test("the session is the screen's height: what does not fit scrolls as one page under the bar, the conversation in its own box, and a card is never cut (D30)", () => {
  const session = sessionHtml();
  const at = (text) => session.indexOf(text);
  // The top bar, then a body with the lines over the stage and the main part: the stage's column and the talk's.
  assert.ok(at('class="session-title"') < at('<div class="session-body">'));
  for (const [before, after] of [
    ['<div class="session-body">', 'id="session-intro"'],
    ['id="retry-session"', 'id="route"'],
    ['id="route"', '<div class="session-main">'],
    ['<div class="session-main">', '<div class="work">'],
    ['<div class="work">', '<div class="talking">'],
    ['<div class="talking">', 'class="session-bar-end"'],
  ]) {
    assert.ok(at(before) !== -1 && at(before) < at(after), `${before} before ${after}`);
  }
  const rule = (selector) =>
    rules(css)
      .filter(([found]) => found.replace(/\/\*[\s\S]*?\*\//g, "").trim() === selector)
      .map(([, body]) => body)
      .join("\n");
  const media = [...css.matchAll(/@media ([^{]+)\{((?:[^{}]*\{[^{}]*\})+)\s*\}/g)].map(([, query, body]) => [query.trim(), body]);
  const block = (query) => media.filter(([found]) => found === query).map(([, body]) => body).join("\n");
  // The screen's height, in two rows: the bar, and a body that takes the rest. The bar and the
  // lines under it are outside what scrolls, so «Terminar», the clock and a message stay in sight.
  const screen = rule('.screen[data-screen="session"]');
  assert.match(screen, /grid-template-rows: auto minmax\(0, 1fr\);/);
  assert.match(screen, /height: 100vh;\s*height: 100dvh;/);
  assert.match(rule(".session-body"), /display: flex;\s*flex-direction: column;[\s\S]*min-height: 0;/);
  assert.doesNotMatch(rule(".session-body"), /overflow/);
  assert.match(rule(".session-main"), /display: flex;\s*flex: 1 1 0;\s*flex-direction: column;/);
  assert.match(rule(".work,\n.talking"), /display: contents;/);
  // The conversation scrolls in its own box, at every size; nothing pins it to a share of the
  // screen, nor sticks a part of the page over another.
  assert.match(rule(".talking #transcript"), /flex: 1 1 0;[\s\S]*overflow-y: auto;/);
  assert.doesNotMatch(css, /max-height: 50vh|position: sticky/);
  // A card is always whole: it neither shrinks nor scrolls in a box of its own.
  const [, card] = rules(css).find(([found]) => found.replace(/\/\*[\s\S]*?\*\//g, "").trim() === ".work > .card") ?? [];
  assert.match(card ?? "", /^\s*flex: none;\s*$/);
  assert.doesNotMatch(css, /\.card \{[^}]*overflow/);
  // One column: the stage, the card and the conversation are one page, which scrolls between the
  // bar and the talk button. The conversation is at least 240 px of it and takes what is left;
  // Aule's face starts small and takes most of what the conversation leaves, up to --stage.
  const one = block("(max-width: 900px) and (min-height: 640px), (max-width: 559px)");
  assert.match(one, /\.session-main \{[^}]*overflow-y: auto;[^}]*scroll-padding-block: 8px;/);
  assert.match(one, /\.session-chat \{\s*flex: 1 0 240px;\s*min-height: 0;/);
  assert.match(one, /\.work > \.stage \{\s*flex: 20 0 136px;\s*height: auto;\s*min-height: 0;\s*max-height: var\(--stage\);/);
  assert.doesNotMatch(one, /#transcript \{[^}]*min-height/, "nothing holds the conversation's list taller than its box");
  // With held turns the talk button is fixed under the page, which ends above it.
  assert.match(one, /main\.push-to-talk \.talk \{\s*position: fixed;/);
  assert.match(one, /main\.push-to-talk \.screen\[data-screen="session"\] \{\s*padding-bottom: 128px;/);
  // On a short phone it is fixed too, only smaller: it is never at the end of what scrolls.
  const shortPhone = block("(max-width: 559px) and (max-height: 700px)");
  assert.match(shortPhone, /main\.push-to-talk \.talk \{[^}]*min-height: 48px;/);
  assert.doesNotMatch(shortPhone, /position: (static|relative)|overflow/);
  // Two columns: the stage's column scrolls as one when it must, beside a talk that stays. Short of
  // room the stage gives up its own first, down to a small face or a drawing with its band.
  const two = block("(min-width: 901px), (min-width: 560px) and (max-width: 900px) and (max-height: 639px)");
  assert.match(two, /\.work \{[^}]*overflow-y: auto;[^}]*scroll-padding-block: 8px;/);
  assert.doesNotMatch(two, /\.talking \{[^}]*overflow/);
  assert.match(rule(".work > .stage"), /flex: 0 20 auto;\s*min-height: min\(var\(--stage\), 136px\);/);
  assert.match(rule('.work > .stage[data-shows="drawing"]'), /min-height: min\(var\(--stage\), 200px\);/);
  // Aule's face follows its stage: as large as --face, and smaller where the stage is.
  assert.match(rule(".stage .tutor"), /display: flex;\s*flex-direction: column;\s*align-items: center;\s*justify-content: center;/);
  assert.match(rule(".mascot"), /flex: 0 1 auto;\s*aspect-ratio: 1;\s*height: var\(--face\);\s*min-height: 0;/);
  // While the child aims the camera it gives up nothing from 901 px; on two columns under that the
  // card waits and the camera may shrink (D31).
  assert.match(rule('.work > .stage[data-shows="camera"]'), /flex-shrink: 0;/);
  assert.match(block("(min-width: 560px) and (max-width: 900px) and (max-height: 639px)"), /\.work > \.stage\[data-shows="camera"\] \{\s*flex-shrink: 20;\s*min-height: min\(var\(--stage\), 180px\);/);
  // Under 901 px a card takes the room (Aule's face in its band); there and on a screen up to
  // 900 px tall A16's lines step aside for it.
  assert.match(block("(max-width: 900px), (max-height: 900px)"), /:has\(#card:not\(\[hidden\]\)\) \.session-intro:not\(:empty\),/);
  const narrow = block("(max-width: 900px)");
  assert.match(narrow, /:has\(\.stage\[data-shows="camera"\]\) #card \{\s*display: none;/);
  assert.match(narrow, /:has\(#card:not\(\[hidden\]\)\) \.stage\[data-shows="face"\] \{\s*height: auto;/);
  // Two columns on a screen up to 900 px tall: the card's two boxes share a row, and «Responder»
  // one with its note, so a 768 px laptop shows the drawing, the question and its answer at once.
  const laptop = block("(min-width: 901px) and (max-height: 900px)");
  assert.match(laptop, /\.card form \{\s*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/);
  assert.match(laptop, /\.card form:has\(#explanation-line:not\(\[hidden\]\)\) > :is\(#answer-line, #explanation-line\),/);
});

test("where the session scrolls, a new exercise and answers to tap come into sight by themselves, and the conversation follows until the student goes up", () => {
  const app = scripts["app.js"];
  // A new exercise: what scrolls goes back to its top, where its drawing and its statement are;
  // the same one put up again stays where it is read. Never while the student is writing.
  assert.match(bodyOf(app, "presentCard"), /const another = card\?\.statement !== cardOnScreen\?\.statement;[\s\S]*\$\("explanation-text"\)\.value = "";\s*boardToCard\(card\);\s*\/\/[^\n]*\n\s*if \(another\) showFromTheTop\(\);\s*$/);
  // A session starts at its top too: a box that scrolls keeps its place while hidden.
  assert.match(bodyOf(app, "join"), /go\("session"\);\s*\/\/[^\n]*\n\s*showFromTheTop\(\);/);
  assert.match(bodyOf(app, "showFromTheTop"), /^\s*if \(writing\(\)\) return;\s*for \(const box of document\.querySelectorAll\("\.session-main, \.work"\)\) box\.scrollTop = 0;\s*$/);
  assert.match(app, /const writing = \(\) => \["INPUT", "TEXTAREA"\]\.includes\(document\.activeElement\?\.tagName\) && document\.activeElement\.value !== "";/);
  // Answers to tap: the page scrolls as far as they need, once the conversation is at its end,
  // and only for those that can still be tapped when the frame comes.
  assert.match(bodyOf(app, "drawChoices"), /followTranscript\(\);\s*showChoices\(\);/);
  assert.match(bodyOf(app, "showChoices"), /if \(!following \|\| writing\(\)\) return;\s*const offered = choicesNow;\s*requestAnimationFrame\(\(\) => \{\s*if \(offered === choicesNow && offered\.open\) offered\.item\.scrollIntoView\(\{ block: "nearest" \}\);/);
  // The conversation stops following only when the student goes up in it (a wheel turned up, a
  // finger drawn down, a key that goes up, its scroll bar held): words that arrive between its
  // going to the end and the browser saying so are no reason, a tap on an answer in it is none
  // either, and its box changing height keeps the newest in sight.
  const [scrolled] = blocks(app, '$("transcript").addEventListener("scroll"');
  assert.match(scrolled, /if \(list\.scrollHeight - list\.scrollTop - list\.clientHeight < 48\) following = true;\s*else if \(holdingBar \|\| performance\.now\(\) - wentUpAt < WENT_UP_MS\) following = false;\s*\$\("chat-latest"\)\.hidden = following;/);
  assert.match(app, /\$\("transcript"\)\.addEventListener\("wheel", \(event\) => \{\s*if \(event\.deltaY < 0\) wentUp\(\);\s*\}, \{ passive: true \}\);/);
  assert.match(app, /\$\("transcript"\)\.addEventListener\("touchmove", \(event\) => \{\s*if \(event\.touches\[0\]\.clientY > touchedAt \+ 4\) wentUp\(\);\s*\}, \{ passive: true \}\);/);
  assert.match(app, /const UP_KEYS = \["ArrowUp", "PageUp", "Home"\];/);
  assert.match(app, /\$\("transcript"\)\.addEventListener\("pointerdown", \(event\) => \{\s*holdingBar = event\.target === event\.currentTarget;/);
  assert.match(app, /new ResizeObserver\(\(\) => followTranscript\(\)\)\.observe\(\$\("transcript"\)\);/);
});

test("the team's link goes to the team's console, and the page names no other way to it", () => {
  assert.ok(!files.includes("admin.html") && !files.includes("admin.js") && !files.includes("pilot.js"), "the panel's files are gone");
  const link = html.match(/<a [^>]*id="team-panel"[^>]*>[^<]*<\/a>/)?.[0] ?? "";
  assert.equal(link, '<a class="link" id="team-panel" href="https://admin.meetaule.com/" hidden data-i18n="account.team">Panel del equipo</a>');
  // Every other «admin» on the page is the team's mail address.
  assert.deepEqual([...new Set(html.match(/[\w.:/-]*admin[\w.:/@-]*/g))].sort(), ["admin@meetaule.com", "https://admin.meetaule.com/", "mailto:admin@meetaule.com"]);
  for (const [name, text] of Object.entries(scripts)) assert.doesNotMatch(text, /api\/admin|["'`]admin["'`]/, name);
});
