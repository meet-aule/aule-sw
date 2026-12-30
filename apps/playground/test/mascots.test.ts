// A05's mascots (AUL-11, FIGMA.md D53): the animals Aule's face can be, the
// one A05 offers first, the picker's markup and words in both languages, and the
// page's wiring: a choice dresses the session's faces at once and is kept by the
// platform, never in the browser. test/browser/mascots.spec.ts runs it in browsers.
import assert from "node:assert/strict";
import { pixelFace } from "./support/face.ts";
import { cuy } from "../web/src/cuy.ts";
import { rex } from "../web/src/characters/rex.ts";
import { functionSource, pageScript } from "./support/page-code.ts";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

import { words } from "../web/src/first-steps.ts";
import { DEFAULT_MASCOT, MASCOTS, mascotOr, offeredMascot } from "../web/src/mascots.ts";
import { MASCOTS as serverMascots } from "../src/students.ts";
import { dress } from "../web/src/pixels.ts";

const [html, app, css, own] = await Promise.all(["index.html", "app.ts", "style.css", "mascots.ts"].map(pageScript));
const engine = await readFile(join(dirname(createRequire(import.meta.url).resolve("wobnimo/package.json")), "dist", "wobnimo.js"), "utf8");

test("the mascot catalogue is the same for the page, its server and the platform, with the cuy first", async () => {
  assert.deepEqual(MASCOTS, ["cuy", "rex", "miso", "hop", "bao", "axolotl", "spinosaurus", "velociraptor", "hummingbird", "platypus"]);
  assert.equal(DEFAULT_MASCOT, "cuy");
  assert.deepEqual(MASCOTS, serverMascots);
  const families = await readFile(new URL("../../platform/src/families.rs", import.meta.url), "utf8");
  const declaration = families.match(/pub const TUTOR_MASCOTS: \[&str; \d+\]\s*=\s*\[([^\]]+)\];/s);
  assert.ok(declaration);
  assert.deepEqual([...declaration[1].matchAll(/"([^"]+)"/g)].map(match => match[1]), MASCOTS);
  for (const [id, animal] of [["miso", /tabby/], ["hop", /bunny/], ["bao", /panda/]] as const) {
    const tagline = engine.match(new RegExp(`\\{id:"${id}",name:"\\w+",tagline:"([^"]+)"`))?.[1];
    assert.ok(tagline, id);
    assert.match(tagline, animal, id);
  }
});

test("A05 offers the mascot of the student's latest session, or the one chosen on this page since; else the cuy", () => {
  assert.equal(offeredMascot(null), "cuy");
  assert.equal(offeredMascot({ id: "s1" }), "cuy", "a student who never chose");
  assert.equal(offeredMascot({ id: "s1", mascot: "rex" }), "rex");
  assert.equal(offeredMascot({ id: "s1", mascot: "dragon" }), "cuy", "one the page cannot draw");
  const changed = new Map([["s1", "hop"], ["", "bao"]]);
  assert.equal(offeredMascot({ id: "s1", mascot: "rex" }, changed), "hop");
  assert.equal(offeredMascot({ id: "s2", mascot: "rex" }, changed), "rex", "another student's choice is theirs");
  assert.equal(offeredMascot(null, changed), "bao", "a session that is no student's keeps its own");
  assert.equal(mascotOr(undefined), "cuy");
  assert.equal(mascotOr("miso"), "miso");
});

test("A05 asks how Aule, the tutor, looks: a radio button for each mascot, with its face and its name, in both languages", () => {
  const a05 = html.slice(html.indexOf('data-screen="a05"'), html.indexOf('data-screen="session"'));
  assert.match(a05, /<fieldset class="pets" id="pets">\s*<legend class="[^"]+" id="pets-title">Elige la apariencia de Aule, tu tutor<\/legend>/);
  const radios = [...a05.matchAll(/<input type="radio" name="pet" value="(\w+)"( checked)? \/>/g)];
  assert.deepEqual(radios.map(([, id]) => id), MASCOTS);
  assert.deepEqual(radios.filter(([, , checked]) => checked).map(([, id]) => id), ["cuy"], "one is always chosen");
  for (const id of MASCOTS) {
    // The page installs each custom model on an engine-supported placeholder.
    const character = ["miso", "hop", "bao"].includes(id) ? id : "mochi";
    const tile = new RegExp(
      `<label class="pet"><input type="radio" name="pet" value="${id}"[^>]*/><span class="pet-tile"><span class="pet-face face-box">` +
        `<wobnimo-mascot id="pet-${id}" character="${character}" state="idle" floor="0" aria-hidden="true"></wobnimo-mascot></span>` +
        `<span class="pet-name" id="pet-name-${id}">${words(`pet_${id}`, "es")}</span></span></label>`,
    );
    assert.match(a05, tile, id);
  }
  for (const language of ["es", "en"]) {
    const names = MASCOTS.map((id) => words(`pet_${id}`, language));
    assert.equal(new Set(names).size, MASCOTS.length, `each animal has a name of its own in ${language}`);
    // One calm line that says the face is how Aule, the tutor, looks (AUL-59).
    assert.match(words("pets_title", language), /^[^.!¡?]+$/, `one line, calm, in ${language}`);
    assert.match(words("pets_title", language), /Aule/, `it names Aule in ${language}`);
  }
  assert.deepEqual(MASCOTS.map((id) => words(`pet_${id}`, "es")), ["Cuy", "T. rex", "Gato", "Conejo", "Oso panda", "Ajolote", "Espinosaurio", "Velociraptor", "Colibrí", "Ornitorrinco"]);
  assert.deepEqual(MASCOTS.map((id) => words(`pet_${id}`, "en")), ["Guinea pig", "T. rex", "Cat", "Bunny", "Panda", "Axolotl", "Spinosaurus", "Velociraptor", "Hummingbird", "Platypus"]);
  assert.equal(words("pets_title", "es"), "Elige la apariencia de Aule, tu tutor");
  assert.equal(words("pets_title", "en"), "Choose how Aule, your tutor, looks");
});

test("the tiles: three per row on narrow screens, the chosen one marked, the page's focus ring, faces only where they are drawn, and nothing that moves", () => {
  assert.match(css, /\.pets-row \{[^}]*grid-template-columns: repeat\(3, minmax\(0, 1fr\)\);/);
  assert.match(css, /\.pet input:checked \+ \.pet-tile \{[^}]*border: 3px solid var\(--copper\);/);
  assert.match(css, /\.pet input:focus-visible \+ \.pet-tile \{\s*outline: 3px solid var\(--focus\);/);
  assert.match(css, /\.pet-face \{\s*display: none;/);
  assert.match(css, /\.pets\.has-mascot \.pet-face \{\s*display: grid;\s*\}/);
  // A face is at most 96 px, so pixels.ts draws it in pixels; the engine keeps it still for less motion.
  assert.match(css, /\.pet-face \{[^}]*max-width: 96px;/);
  const rules = css.slice(css.indexOf("/* A05's mascots"), css.indexOf("@media (min-width: 560px) {\n  .pets-row"));
  assert.ok(rules.length > 0);
  assert.doesNotMatch(rules, /animation|transition/);
});

/** The body of a top-level function of `source`, up to its closing brace at the start of a line. */
interface LobbyElement {
  id: string;
  textContent: string;
  lang: string;
  addEventListener(type: "poke", handler: () => void): void;
  spec?: { id: string };
  mascot?: { poke(): void };
}

/** app.ts's mascots on A05, run with stand-ins for the page, the account, the engine's faces and the network. */
function lobby({ student = { id: "s1", mascot: "rex" }, language = "es", drawn = true, narrow = false }: {
  student?: { id: string; mascot?: string } | null; language?: string; drawn?: boolean; narrow?: boolean;
} = {}) {
  const start = app.indexOf("// --- A05's mascots");
  const end = app.indexOf("/**\n * Aule's face and the one line under it");
  assert.ok(start > 0 && end > start, "the mascots' part of app.ts");
  const elements = new Map<string, LobbyElement>();
  const listeners = {
    poke(): void { assert.fail("no poke listener"); },
    change(_event: { target: { value: string } }): void { assert.fail("no change listener"); },
  };
  const radios = MASCOTS.map((value) => ({ value, checked: value === "cuy" }));
  const pokes: string[] = [];
  const $ = (id: string) => {
    if (!elements.has(id)) {
      const element: LobbyElement = { id, textContent: "", lang: "", addEventListener: () => {} };
      if (id === "pets") {
        element.addEventListener = (type, handler) => (listeners[type] = handler);
      }
      const pet = MASCOTS.find((name) => id === `pet-${name}`);
      if (pet && drawn) {
        element.spec = { id: pet };
        element.mascot = { poke: () => pokes.push(pet) };
      }
      if (["check-face", "mascot", "ended-face", "entry-face"].includes(id)) {
        if (drawn) element.spec = { id: "cuy" };
      }
      elements.set(id, element);
    }
    return elements.get(id)!;
  };
  // The tile the page has move, each time it says so (faces.ts draws that one's animation, and the others as stills).
  const moved: string[] = [];
  // The browser suite exercises the real Preact radios; this fixture observes what the session passes to them.
  function mountMascotChoices(_field: LobbyElement, choose: (value: string) => void) {
    listeners.change = event => choose(event.target.value);
    return (lang: string, selected: string) => {
      $("pets-title").textContent = `pets_title@${lang}`;
      for (const radio of radios) {
        radio.checked = radio.value === selected;
        $(`pet-name-${radio.value}`).textContent = `pet_${radio.value}@${lang}`;
      }
    };
  }
  const page = {
    $, mountMascotChoices, MASCOTS, DEFAULT_MASCOT, mascotOr, offeredMascot,
    dress: (face: LobbyElement, spec: LobbyElement["spec"]) => { if (spec && face.spec !== spec) face.spec = spec; },
    faces: { move: (id: string) => moved.push(id) },
    // Where the card is a scene the session's own face wears the character with nothing flying off it (D90).
    matchMedia: () => ({ matches: narrow, addEventListener() {} }),
    unmarked: (spec: { id: string }) => ({ id: `${spec.id}, unmarked` }),
    request: student ? { student_id: student.id, language } : null,
    account: { signed_in: true, students: student ? [student] : [] },
    sent: [] as [string, string, { student_id: string; mascot: string }][],
    now: 0,
    watchers: [] as ((account: { signed_in: boolean }) => void)[],
    fails: false,
  };
  const run: { showPets(): void; wear(name: string): void; keepMascot(): void; worn(): string } = runInNewContext(
    `const sessionRequest = () => request;
    const getAccount = () => account;
    const onAccount = (watcher) => watchers.push(watcher);
    const performance = { now: () => now };
    const fetch = (url, init) => { sent.push([url, init.method, JSON.parse(init.body)]); return fails ? Promise.reject(new Error("offline")) : Promise.resolve({}); };
    const words = (key, language) => key + "@" + language;
    function writeWords(element, key) { element.textContent = words(key, request?.language ?? "es"); }
    const sessionLanguage = () => request?.language ?? "es";
    const drawPets = mountMascotChoices($("pets"), selectPet);
    ${app.slice(start, end)}
    ({ showPets, wear, keepMascot, worn: () => worn })`,
    page,
  );
  // What the page sent, as plain data of this realm.
  const sent = (): typeof page.sent => JSON.parse(JSON.stringify(page.sent));
  const checked = () => radios.filter((radio) => radio.checked).map((radio) => radio.value);
  const wearing = () => ["check-face", "mascot", "ended-face"].map((id) => $(id).spec?.id ?? null);
  return { ...run, page, $, listeners, pokes, checked, wearing, sent, moved };
}

test("A05 chooses the student's latest mascot already, names them in the student's language, and the session's faces wear it", () => {
  const page = lobby({ language: "en" });
  page.showPets();
  assert.deepEqual(page.checked(), ["rex"]);
  assert.deepEqual(page.wearing(), ["rex", "rex", "rex"]);
  assert.equal(page.$("entry-face").spec?.id, "cuy", "the entry's face is Aule's own, chosen by no one");
  assert.equal(page.$("pets-title").textContent, "pets_title@en");
  for (const id of MASCOTS) assert.equal(page.$(`pet-name-${id}`).textContent, `pet_${id}@en`);
  assert.deepEqual(page.sent(), [], "showing A05 keeps nothing");
  // Its tile is the one that moves; the other four are stills.
  assert.deepEqual(page.moved, ["pet-rex"]);
});

test("where the session's card is a scene, its face alone wears the character with nothing flying off it (D90)", () => {
  const page = lobby({ narrow: true });
  page.showPets();
  assert.deepEqual(page.wearing(), ["rex", "rex, unmarked", "rex"]);
});

test("a choice dresses the session's faces at once and hops the face once; the session's start asks the platform to keep it", async () => {
  const page = lobby();
  page.showPets();
  // Starting with the mascot the platform keeps already keeps it again: one small write per session.
  page.keepMascot();
  assert.deepEqual(page.sent(), [["api/student/mascot", "POST", { student_id: "s1", mascot: "rex" }]]);
  page.page.sent.length = 0;
  // With the arrows, or by its name: the face hops as a tap on it makes it.
  page.page.now = 5000;
  page.listeners.change({ target: { value: "miso" } });
  assert.deepEqual(page.wearing(), ["miso", "miso", "miso"]);
  assert.deepEqual(page.pokes, ["miso"]);
  // The chosen tile moves from the choice on, before its face is asked to hop: the hop is drawn.
  assert.equal(page.moved.at(-1), "pet-miso");
  assert.deepEqual(page.sent(), [], "a tap keeps nothing: the session's start does");
  // A tap on the face itself: the engine hopped it already, so the choice does not again.
  page.page.now = 6000;
  page.listeners.poke();
  page.page.now = 6050;
  page.listeners.change({ target: { value: "hop" } });
  assert.deepEqual(page.pokes, ["miso"]);
  assert.deepEqual(page.wearing(), ["hop", "hop", "hop"]);
  // Back on A05 in this visit, before the account is read again: the last choice is offered.
  page.showPets();
  assert.deepEqual(page.checked(), ["hop"]);
  // The session starts: the platform is asked to keep it for the student's next one.
  page.keepMascot();
  assert.deepEqual(page.sent(), [["api/student/mascot", "POST", { student_id: "s1", mascot: "hop" }]]);
  // Something the page cannot draw is the cuy, and is kept as the cuy.
  page.page.now = 9000;
  page.listeners.change({ target: { value: "dragon" } });
  page.keepMascot();
  assert.deepEqual(page.sent().at(-1), ["api/student/mascot", "POST", { student_id: "s1", mascot: "cuy" }]);
  // Signing out forgets what was chosen here: the account's own is offered.
  for (const watcher of page.page.watchers) watcher({ signed_in: false });
  page.showPets();
  assert.deepEqual(page.checked(), ["rex"]);
});

// Regression: #490, a start with the default cuy left children.tutor_mascot NULL.
test("a student who never chose starts with the cuy, and the platform keeps the cuy (AUL-11: children.tutor_mascot was left NULL)", () => {
  // The platform answers a child with no tutor_mascot with the cuy, as the playground's server reads it too:
  // the page cannot tell «never chose» from «chose the cuy», so the session's start always keeps it.
  for (const student of [{ id: "s1", mascot: "cuy" }, { id: "s1" }]) {
    const page = lobby({ student });
    page.showPets();
    assert.deepEqual(page.checked(), ["cuy"]);
    page.keepMascot();
    assert.deepEqual(page.sent(), [["api/student/mascot", "POST", { student_id: "s1", mascot: "cuy" }]]);
  }
  // Tapping the cuy that was chosen already, then starting: kept once, as the session starts.
  const tapped = lobby({ student: { id: "s1", mascot: "cuy" } });
  tapped.showPets();
  tapped.listeners.change({ target: { value: "cuy" } });
  assert.deepEqual(tapped.sent(), []);
  tapped.keepMascot();
  assert.deepEqual(tapped.sent(), [["api/student/mascot", "POST", { student_id: "s1", mascot: "cuy" }]]);
});

// Regression: #490, every start path keeps the mascot.
test("every session starts on A05, where the mascot is chosen and kept: no other path asks the platform for a session", () => {
  // The two requests that open a room: a new session and carrying one on.
  const creates = [...app.matchAll(/fetch\("api\/session", \{/g)];
  assert.equal(creates.length, 1, "one place asks for a new session");
  const resumes = [...app.matchAll(/sessionAction\("resume"/g)];
  assert.equal(resumes.length, 1, "one place carries a session on");
  const inside = (index: number, name: string) => {
    const start = app.indexOf(`async function ${name}(`);
    const end = app.indexOf("\n}\n", start);
    return start > 0 && index > start && index < end;
  };
  assert.ok(inside(creates[0].index, "startSession"));
  assert.ok(inside(resumes[0].index, "resumeSession"));
  // Each runs only from A05's buttons, and only while A05 shows; each of those buttons keeps the mascot.
  const callers = [...app.matchAll(/\b(startSession|resumeSession)\b/g)].map((match) => app.slice(app.lastIndexOf("\n", match.index) + 1, app.indexOf("\n", match.index)));
  for (const line of callers) {
    if (/^async function (startSession|resumeSession)\(/.test(line) || /^(\/\/|\*)/.test(line.trim())) continue;
    assert.match(line, /^\$\("(join|restart|resume)"\)\.addEventListener\("click", \(\) => runLobbyAction\((startSession|resumeSession)\)\);$/, line);
  }
  assert.match(app, /async function runLobbyAction\(action\s*\) \{\n  if \(joiningLobby \|\| current\(\) !== "a05"\) return;/);
  assert.match(app, /for \(const id of \["join", "restart", "resume"\]\) \$\(id\)\.addEventListener\("click", keepMascot\);/);
  // keepMascot is wired before the buttons start anything, so its request goes first.
  assert.ok(app.indexOf('addEventListener("click", keepMascot)') < app.indexOf('$("join").addEventListener("click", () => runLobbyAction'));
  // Every way to A05 shows its mascots: opening A05 offers them, session zero's and SE00's alike.
  assert.match(app, /onShow\("a05", \(\) => \{\n  lobbyShown \+= 1;\n  openLobby\(\);/);
  assert.match(functionSource(app, "openLobby"), /\n  showPets\(\);\n/);
});

test("a session that is no student's keeps its choice for this visit and sends nothing; a choice that cannot be kept still dresses", async () => {
  const none = lobby({ student: null });
  none.showPets();
  assert.deepEqual(none.checked(), ["cuy"]);
  none.listeners.change({ target: { value: "bao" } });
  none.keepMascot();
  assert.deepEqual(none.sent(), []);
  none.showPets();
  assert.deepEqual(none.checked(), ["bao"]);

  const offline = lobby();
  offline.page.fails = true;
  offline.showPets();
  offline.listeners.change({ target: { value: "hop" } });
  offline.keepMascot();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(offline.sent().length, 1);
  assert.deepEqual(offline.wearing(), ["hop", "hop", "hop"]);
});

test("before the engine can draw, a choice is remembered and worn once it can; without faces, the names alone", () => {
  const page = lobby({ drawn: false });
  page.showPets();
  page.listeners.change({ target: { value: "bao" } });
  assert.equal(page.worn(), "bao");
  assert.deepEqual(page.wearing(), [null, null, null], "no face to dress");
  assert.deepEqual(page.pokes, []);
  assert.deepEqual(page.moved, [], "and no tile to move");
  page.keepMascot();
  assert.deepEqual(page.sent().at(-1)?.[2], { student_id: "s1", mascot: "bao" });
});

test("what a child chose is kept by the platform as the session starts, never in the browser", () => {
  // Every way a session starts from A05 keeps the mascot first.
  assert.match(app, /for \(const id of \["join", "restart", "resume"\]\) \$\(id\)\.addEventListener\("click", keepMascot\);/);
  // Source check kept, as page.test.ts's: storage could be reached from any branch.
  const part = app.slice(app.indexOf("// --- A05's mascots"), app.indexOf("/**\n * Aule's face and the one line under it"));
  for (const text of [part, own]) assert.doesNotMatch(text, /localStorage|sessionStorage|document\.cookie|indexedDB/);
});

test("a face given another mascot is built again for it, drawn whole in pixels, and only when it changes", () => {
  const { face, given, qualities } = pixelFace(cuy);
  dress(face, rex);
  assert.deepEqual(given, ["rex"]);
  assert.ok(face.mascot);
  face.mascot.tick(1 / 30, 1, 0.5);
  assert.deepEqual(qualities, [1], "in pixels it is drawn whole");
  dress(face, rex);
  dress(face, undefined);
  assert.deepEqual(given, ["rex"], "nothing to build again");
});
