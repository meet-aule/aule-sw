// Run the page's authentication and summary transitions with controlled
// responses: no mailbox, real family or tutoring session is involved.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { DATED, OWN_SUBJECT, codeDigits, defaultSubject, kindKey, sessionZero } from "../web/src/steps.js";
import { SUBJECTS, homeWords } from "../web/src/summaries.js";
import { words } from "../web/src/first-steps.js";
import { wordsIn } from "../web/src/i18n.js";
import { clean, watchField } from "../web/src/typed.js";
import es from "../web/src/words/es.js";
import en from "../web/src/words/en.js";

// The page's scripts are read from their sources; the page and its stylesheet as the build writes them.
const read = (name) => readFile(new URL(`../${name.endsWith(".js") ? "web/src" : "public"}/${name}`, import.meta.url), "utf8");
const signin = await read("signin.js");
const css = await read("style.css");
const language = await read("language.js");
const reviews = (await read("reviews.js")).replace(/^import .*;\n/gm, "").replace(/^export /gm, "");

function source(text, name) {
  const found = text.match(new RegExp(`\\n(?:async )?function ${name}\\([^]*?\\n\\}`))?.[0];
  assert.ok(found, name);
  return found;
}

/** A top-level statement of a script that starts with `opening`, through its closing `});`. */
function statement(text, opening) {
  const start = text.indexOf(`\n${opening}`);
  assert.notEqual(start, -1, opening);
  return text.slice(start, text.indexOf("\n});", start) + 4);
}

function element() {
  return {
    value: "", hidden: false, disabled: false, textContent: "", children: [], attributes: {},
    focus() { this.focused = true; },
    setAttribute(key, value) { this.attributes[key] = value; },
    replaceChildren(...children) { this.children = children; },
    append(...children) { this.children.push(...children); },
    addEventListener() {},
  };
}

test("the topic hint follows the selected subject in the student's language and preserves their topic", async () => {
  const home = await read("home.js");
  const details = home.slice(home.indexOf("// --- SE00 · Detalles"), home.indexOf("// --- Signing out"));
  for (const language of ["es", "en"]) {
    const fields = new Map(), handlers = {};
    const $ = (id) => {
      if (!fields.has(id)) fields.set(id, element());
      return fields.get(id);
    };
    $("subject").addEventListener = (name, fn) => { handlers[name] = fn; };
    const page = {
      $, words, SUBJECTS, DATED, OWN_SUBJECT, defaultSubject, kindKey, watchField,
      document: { createElement: element }, Option: class {},
      onShow: (name, fn) => { handlers[name] = fn; },
      chosen: { id: "one", subjects: ["ciencia"] }, chosenLanguage: () => language,
      kind: "explore", subjectsKept: () => SUBJECTS, detailsOf: "", usingSheet: false,
      offeredSheet: { id: "sheet", practiceTopic: "1/2 + 1/2" },
    };
    runInNewContext(`${source(home, "writeWords")}\n${details}`, page);
    const show = handlers["a04-details"];
    const topic = $("topic");
    show();
    assert.equal(topic.value, "");
    assert.equal(topic.placeholder, words("topic_example_ciencia", language));
    topic.value = "My own topic";
    const examples = new Set();
    for (const subject of [...SUBJECTS, "other"]) {
      $("subject").value = subject;
      handlers.change();
      assert.equal(topic.placeholder, words(`topic_example_${subject}`, language));
      assert.ok(topic.placeholder);
      examples.add(topic.placeholder);
      show();
      assert.equal(topic.value, "My own topic");
    }
    assert.equal(examples.size, SUBJECTS.length + 1);
    page.usingSheet = true;
    show();
    assert.equal(topic.value, page.offeredSheet.practiceTopic);
    assert.equal(topic.placeholder, words("topic_example_matematica", language));
  }
});

test("a student's first session skips SE00 and starts led by Aule; later ones ask what for", async () => {
  const home = await read("home.js");
  const run = async (id, { latest, kept = ["matematica"], sheet = null, resumable = null, seen = new Map() }) => {
    const went = [], asked = [];
    const page = runInNewContext(
      `let chosen = null, kind, request = null, detailsOf = "", offeredSheet = null, usingSheet = false;
      const resumable = ${JSON.stringify(resumable)};
      const asked = (objective) => ({ student_id: chosen.id, language: chosen.language ?? "es", ...(objective ? { objective } : {}) });
      ${source(home, "latestOf")}
      ${source(home, "study")}
      ({ study, state: () => ({ kind, request }) })`,
      {
        OWN_SUBJECT, sessionZero, sessionsOf: seen,
        getAccount: () => ({ students: [{ id: "k1", language: "es" }] }),
        takePractice: () => sheet,
        subjectsKept: () => kept,
        go: (screen) => went.push(screen),
        call: async (path, body) => {
          asked.push([path, body.student_id]);
          if (latest instanceof Error) throw latest;
          return { sessions: latest };
        },
      },
    );
    await page.study(id);
    return { went, asked, ...page.state() };
  };

  // A student with no session yet: straight to A05, asking for nothing.
  const first = await run("k1", { latest: [] });
  assert.deepEqual(first.went, ["a05"]);
  assert.equal(first.kind, "");
  assert.deepEqual(JSON.parse(JSON.stringify(first.request)), { student_id: "k1", language: "es" });
  assert.deepEqual(first.asked, [["api/student/sessions", "k1"]]);
  // Once they have had one, SE00 asks what the session is for; the home's facts are enough to tell.
  assert.deepEqual((await run("k1", { latest: [{ seconds: 600 }] })).went, ["a04"]);
  const seen = await run("k1", { latest: [], seen: new Map([["k1", [{ seconds: 600 }]]]) });
  assert.deepEqual([seen.went, seen.asked], [["a04"], []]);
  // Unknown is not none, and a sheet the family came with is still offered on SE00.
  assert.deepEqual((await run("k1", { latest: new Error("offline") })).went, ["a04"]);
  assert.deepEqual((await run("k1", { latest: [], sheet: { id: "sheet" } })).went, ["a04"]);
  // Nothing to ask, or a session to carry on: A05 as before.
  assert.deepEqual((await run("k1", { latest: [], kept: null })).went, ["a05"]);
  assert.deepEqual((await run("k1", { latest: [{ seconds: 600 }], resumable: "k1" })).went, ["a05"]);
});

function login(respond, { address = "family@example.test", shown = "es", entryText = (key) => key } = {}) {
  const fields = new Map();
  const $ = (id) => {
    if (!fields.has(id)) fields.set(id, element());
    return fields.get(id);
  };
  $("email-name-field").hidden = true;
  const calls = [], accounts = [], messages = [];
  const page = runInNewContext(`
    let verifying = false, emailAddress = ${JSON.stringify(address)};
    const TOO_MANY = ${signin.match(/\nconst TOO_MANY = ("[^"]+");/)[1]};
    const codeInput = $("email-code");
    const drawDigits = () => {};
    ${["nameError", "codeHelp", "clearCode", "waiting", "verify"].map((name) => source(signin, name)).join("\n")}
    ({ verify, clearCode, forget: () => { emailAddress = ""; } })`, {
    $, codeDigits, entryText, clean,
    language: () => shown,
    say: (message) => messages.push(message),
    entered: (account) => accounts.push(account),
    call: async (path, body) => {
      calls.push({ path, body: JSON.parse(JSON.stringify(body)) });
      return respond(body);
    },
  });
  return { ...page, $, calls, accounts, messages };
}

test("a new account is asked for its name only after a valid code, and submits that code again", async () => {
  const page = login(async ({ code, name }) => {
    if (code !== "123456") throw new Error("wrong_code");
    if (!name) throw new Error("name_needed");
    return { signed_in: true, students: [] };
  });
  page.$("email-code").value = "123456";
  await page.verify();
  assert.equal(page.$("email-name-field").hidden, false);
  assert.equal(page.$("email-name").focused, true);
  assert.equal(page.accounts.length, 0);
  assert.deepEqual(page.calls[0].body, { email: "family@example.test", code: "123456", language: "es" });
  await page.verify();
  assert.equal(page.calls.length, 1, "an empty name never sends another request");
  page.$("email-name").value = "  Example guardian  ";
  await page.verify();
  assert.deepEqual(page.calls[1].body, { email: "family@example.test", code: "123456", language: "es", name: "Example guardian" });
  assert.equal(page.accounts.length, 1);
});

test("a code is checked, and its account made, in the language the page shows", async () => {
  for (const shown of ["es", "en"]) {
    const page = login(async () => ({ signed_in: true, students: [] }), { shown });
    page.$("email-code").value = "123456";
    await page.verify();
    assert.equal(page.calls[0].path, "api/signin/email/verify");
    assert.equal(page.calls[0].body.language, shown);
  }
  // The other requests that mail a code or can make an account say it too: Google's sign-in
  // and «Reenviar» (the first code's request is the entry's test, below).
  for (const shown of ["es", "en"]) {
    const google = googleSignIn(async () => ({ signed_in: true }), shown);
    await google.signIn("credential-1");
    assert.deepEqual(google.calls, [{ path: "api/signin", body: { credential: "credential-1", language: shown } }]);
    assert.equal(google.accounts.length, 1);
    const resend = resending(async () => ({}), shown);
    await resend.press();
    assert.deepEqual(resend.calls, [{ path: "api/signin/email/start", body: { email: "family@example.test", language: shown } }]);
  }
});

/** drawGoogle's sign-in callback, with Google's script and the platform stood in for. */
function googleSignIn(respond, shown = "es") {
  const calls = [], accounts = [], messages = [];
  let callback;
  const page = runInNewContext(`${source(signin, "drawGoogle")}\n({ drawGoogle })`, {
    window: { google: { accounts: { id: { initialize: (options) => { callback = options.callback; } } } } },
    googleReady: false,
    current: () => "home",
    renderGoogle() {},
    entryText: (key) => key,
    language: () => shown,
    say: (message) => messages.push(message),
    entered: (account) => accounts.push(account),
    call: async (path, body) => {
      calls.push({ path, body: JSON.parse(JSON.stringify(body)) });
      return respond(body);
    },
  });
  page.drawGoogle("client-1");
  return { signIn: (credential) => callback({ credential }), calls, accounts, messages };
}

/** «Reenviar» on the code screen, as signin.js wires it, for a code sent to family@example.test. */
function resending(respond, shown = "es") {
  const fields = new Map();
  const handlers = {};
  const $ = (id) => {
    if (!fields.has(id)) fields.set(id, { ...element(), addEventListener: (name, fn) => { handlers[`${id}:${name}`] = fn; } });
    return fields.get(id);
  };
  const calls = [], messages = [];
  runInNewContext(`
    const TOO_MANY = ${signin.match(/\nconst TOO_MANY = ("[^"]+");/)[1]};
    const RESEND_REST_MS = 1;
    let emailAddress = "family@example.test";
    ${statement(signin, '$("code-resend").addEventListener("click"')}`, {
    $, setTimeout: () => 0,
    clearCode() {},
    entryText: (key) => key,
    language: () => shown,
    say: (message) => messages.push(message),
    call: async (path, body) => {
      calls.push({ path, body: JSON.parse(JSON.stringify(body)) });
      return respond(body);
    },
  });
  return { press: () => handlers["code-resend:click"](), calls, messages, $ };
}

test("the code screen says which address the code went to, as text, in the page's language", () => {
  // No space, so the entry's own check lets it through: what a browser would read as markup.
  const address = "<img/src=x/onerror=alert(1)>&amp;@example.test";
  for (const shown of ["es", "en"]) {
    const page = login(async () => ({}), { address, shown, entryText: (key, values) => wordsIn(shown, `entry.${key}`, values) });
    const help = page.$("code-help");
    page.clearCode();
    assert.equal(help.textContent, wordsIn(shown, "entry.code_help_to", { email: address }));
    assert.ok(help.textContent.includes(address), "the address as it was typed, every character");
    // Written as text: the fake element has nothing else to write to, and the page never sets markup here.
    assert.deepEqual(help.children, []);
    assert.equal("innerHTML" in help, false);
    // With no address (the person asked to try another), the line is the plain one.
    page.forget();
    page.clearCode();
    assert.equal(help.textContent, wordsIn(shown, "entry.code_help"));
  }
  assert.equal(wordsIn("es", "entry.code_help_to", { email: "ana@example.test" }), "Lo enviamos a ana@example.test y llega en un minuto. Puedes pegarlo.");
  assert.equal(wordsIn("en", "entry.code_help_to", { email: "ana@example.test" }), "We sent it to ana@example.test and it should arrive within a minute. You can paste it.");
  // A "$" or a brace in an address is written as it is, not read as a place to fill.
  assert.ok(wordsIn("en", "entry.code_help_to", { email: "a$&{email}@example.test" }).includes("a$&{email}@example.test"));
  // Source check kept: what a person typed is never written as markup anywhere in the sign-in;
  // a stand-in cannot prove the absence of a markup write on paths no test drives.
  assert.doesNotMatch(signin, /innerHTML|outerHTML|insertAdjacentHTML/);
  // An address has no spaces: the line breaks inside a long one, so the page keeps to a phone's width.
  // The rule is the stylesheet's, for the code screen's line and for P14's «Lo enviamos a …».
  assert.match(css, /\n\.entry \.question-help \{[^}]*overflow-wrap: anywhere;/);
  assert.match(css, /\n\.sent-to \{[^}]*overflow-wrap: anywhere;/);
  // A language picked on the code screen says the line again, with the address; with the name
  // asked for, the name's help instead.
  for (const asking of [false, true]) {
    const watchers = [];
    const fields = new Map();
    const $ = (id) => {
      if (!fields.has(id)) fields.set(id, element());
      return fields.get(id);
    };
    $("email-name-field").hidden = !asking;
    let shown = "es";
    runInNewContext(`
      let emailAddress = ${JSON.stringify(address)};
      ${source(signin, "codeHelp")}
      ${statement(signin, "onLanguage(() => {")}`, {
      $, onLanguage: (watcher) => watchers.push(watcher),
      entryText: (key, values) => wordsIn(shown, `entry.${key}`, values),
      emailError() {}, current: () => "p03", greeting: () => "", renderGoogle() {},
    });
    shown = "en";
    for (const watcher of watchers) watcher();
    assert.equal($("code-help").textContent, asking ? wordsIn("en", "entry.name_help") : wordsIn("en", "entry.code_help_to", { email: address }));
  }
});

test("a returning account enters without a name, while an incorrect or expired code never enters", async () => {
  const existing = login(async () => ({ signed_in: true, students: [{ id: "one" }] }));
  existing.$("email-code").value = "123456";
  await existing.verify();
  assert.equal(existing.accounts.length, 1);
  assert.equal(existing.$("email-name-field").hidden, true);
  assert.equal("name" in existing.calls[0].body, false);

  const invalid = login(async () => { throw new Error("wrong_code"); });
  invalid.$("email-code").value = "000000";
  await invalid.verify();
  assert.equal(invalid.accounts.length, 0);
  assert.equal(invalid.$("email-name-field").hidden, true);
  assert.equal(invalid.$("email-code").value, "");
  // The name step is not authentication: an expired code must be checked again.
  invalid.$("email-name-field").hidden = false;
  invalid.$("email-name").value = "Example guardian";
  invalid.$("email-code").value = "123456";
  await invalid.verify();
  assert.equal(invalid.accounts.length, 0);
  assert.equal(invalid.$("email-name").value, "");
  assert.equal(invalid.$("code-continue").disabled, false);
});

test("submitting twice while a code is being checked sends only one request", async () => {
  let resolve;
  const page = login(() => new Promise((done) => { resolve = done; }));
  page.$("email-code").value = "123456";
  const first = page.verify();
  await page.verify();
  assert.equal(page.calls.length, 1);
  assert.equal(page.$("code-continue").disabled, true);
  resolve({ signed_in: true });
  await first;
  assert.equal(page.accounts.length, 1);
});

/** The entry's email field and «Enviarme un código», with the words' keys in place of the words. */
function entry(respond) {
  const fields = new Map();
  const $ = (id) => {
    if (!fields.has(id)) fields.set(id, element());
    return fields.get(id);
  };
  $("email-error").hidden = true;
  $("email-start").querySelector = () => $("email-send");
  const calls = [], messages = [], screens = [];
  const page = runInNewContext(`
    let emailAddress = "";
    const EMAIL = ${signin.match(/\nconst EMAIL = (\/.+\/);/)[1]};
    const TOO_MANY = ${signin.match(/\nconst TOO_MANY = ("[^"]+");/)[1]};
    const entryText = (key) => key;
    const clearCode = () => {};
    ${["emailError", "startEmail"].map((name) => source(signin, name)).join("\n")}
    ({ startEmail, address: () => emailAddress })`, {
    $,
    language: () => "en",
    say: (message) => messages.push(message),
    go: (screen) => screens.push(screen),
    call: async (path, body) => {
      calls.push({ path, body: JSON.parse(JSON.stringify(body)) });
      return respond(body);
    },
  });
  const send = () => page.startEmail({ preventDefault() {}, submitter: $("email-send") });
  return { ...page, $, send, calls, messages, screens };
}

test("an empty email is asked for and a malformed one is said, under the field, and neither is sent", async () => {
  const page = entry(async ({ email }) => {
    if (email === "refused@example.test") throw new Error("bad_email");
    return {};
  });
  const field = page.$("email-address"), line = page.$("email-error");

  // Nothing written, or only spaces: an address is required.
  for (const empty of ["", "   "]) {
    field.value = empty;
    field.focused = false;
    await page.send();
    assert.equal(line.hidden, false);
    assert.equal(line.textContent, "email_required");
    assert.equal(field.attributes["aria-invalid"], "true");
    assert.equal(field.focused, true, "the field takes the focus");
  }

  // Something that is not an address: the other line, in the same place.
  field.value = "family.example.test";
  await page.send();
  assert.equal(line.hidden, false);
  assert.equal(line.textContent, "email_invalid");
  assert.equal(field.attributes["aria-invalid"], "true");
  assert.deepEqual(page.calls, [], "nothing was sent");
  assert.deepEqual(page.screens, [], "and the entry stays");

  // An address the platform refuses is said the same way.
  field.value = "refused@example.test";
  await page.send();
  assert.equal(line.textContent, "email_invalid");
  assert.equal(line.hidden, false);
  assert.equal(page.$("email-send").disabled, false, "the button works again");
  assert.deepEqual(page.screens, []);

  // A good one clears the line and goes on to the code, trimmed.
  field.value = "  family@example.test ";
  await page.send();
  assert.equal(line.hidden, true);
  assert.equal(field.attributes["aria-invalid"], "false");
  assert.deepEqual(page.calls.at(-1), { path: "api/signin/email/start", body: { email: "family@example.test", language: "en" } });
  assert.equal(page.address(), "family@example.test");
  assert.deepEqual(page.screens, ["p03"]);
});

test("a client told to wait by the edge reads that, in its language, and keeps what it typed", async () => {
  // Asking for a code: said on the entry, which stays, and not as a wrong address.
  const asking = entry(async () => { throw new Error("too_many_attempts"); });
  asking.$("email-address").value = "family@example.test";
  await asking.send();
  assert.deepEqual(asking.messages.at(-1), "too_many");
  assert.equal(asking.$("email-error").hidden, true);
  assert.deepEqual(asking.screens, []);
  assert.equal(asking.$("email-send").disabled, false, "and the button works again");

  // Trying one: the code was not looked at, so it stays in its boxes for the next try.
  const trying = login(async () => { throw new Error("too_many_attempts"); });
  trying.$("email-code").value = "123456";
  await trying.verify();
  assert.deepEqual(trying.messages.at(-1), "too_many");
  assert.equal(trying.$("email-code").value, "123456");
  assert.equal(trying.accounts.length, 0);
  assert.equal(trying.$("email-name-field").hidden, true);
  assert.equal(trying.$("code-continue").disabled, false);

  // «Reenviar» says the same, and anything else is still «no se pudo enviar».
  // (The edge's Worker answers with this very name: edge-signin-limit.test.mjs.)
  const resend = resending(async () => { throw new Error("too_many_attempts"); });
  await resend.press();
  assert.equal(resend.messages.at(-1), "too_many");
  const failing = resending(async () => { throw new Error("unavailable"); });
  await failing.press();
  assert.equal(failing.messages.at(-1), "not_sent");
  assert.equal(wordsIn("es", "entry.too_many"), "Demasiados intentos seguidos. Espera un minuto y vuelve a intentarlo.");
  assert.equal(wordsIn("en", "entry.too_many"), "Too many attempts in a row. Wait a minute and try again.");
});

/** A row of the card as the script handles it: its attributes, its tag, and whether it shows. */
function way(provider) {
  const tag = { hidden: false };
  const attributes = new Map([["role", "link"], ["aria-disabled", "true"]]);
  return {
    dataset: { provider }, tag, attributes, hidden: false,
    setAttribute: (name, value) => attributes.set(name, value),
    removeAttribute: (name) => attributes.delete(name),
    querySelector: (selector) => (selector === ".provider-soon" ? tag : null),
  };
}

/** The card's rows under the real showWays and offer, for what the server says is set up. */
function ways(account, googleFailed = false) {
  const links = ["github", "apple", "meta"].map(way);
  const google = { hidden: true };
  const fields = new Map();
  const $ = (id) => {
    if (!fields.has(id)) fields.set(id, element());
    return fields.get(id);
  };
  const page = runInNewContext(`
    const CODE_PROVIDERS = ${signin.match(/\nconst CODE_PROVIDERS = (\[.+\]);/)[1]};
    let googleFailed = ${googleFailed};
    ${["showWays", "offer"].map((name) => source(signin, name)).join("\n")}
    ({ showWays })`, {
    $,
    document: { querySelectorAll: (selector) => (selector === "[data-google]" ? [google] : selector === "[data-provider]" ? links : []) },
  });
  page.showWays(account);
  const row = (provider) => links.find((link) => link.dataset.provider === provider);
  return { row, google, or: $("ways-or"), email: $("email-start") };
}

test("a way in the server has is a link, and one it does not have yet stays in its place as «Pronto», no link at all", () => {
  // What production says today: Google and GitHub, and the emailed code.
  const today = ways({ google_client_id: "client-1", providers: ["github", "email"], signed_in: false });
  assert.equal(today.google.hidden, false);
  assert.equal(today.row("github").attributes.get("href"), "api/signin/github/start");
  assert.equal(today.row("github").attributes.has("aria-disabled"), false);
  assert.equal(today.row("github").attributes.has("role"), false, "a link with an address needs no role said");
  assert.equal(today.row("github").tag.hidden, true);
  for (const later of ["apple", "meta"]) {
    const row = today.row(later);
    assert.equal(row.hidden, false, `${later}'s row shows`);
    assert.equal(row.attributes.has("href"), false, `${later}: nothing to follow, and Tab passes it`);
    assert.equal(row.attributes.get("aria-disabled"), "true", later);
    assert.equal(row.attributes.get("role"), "link", later);
    assert.equal(row.tag.hidden, false, `${later} says «Pronto»`);
  }
  assert.equal(today.or.hidden, false);
  assert.equal(today.email.hidden, false);

  // Once the server reports them, Apple and Facebook work as GitHub does.
  const later = ways({ google_client_id: "client-1", providers: ["github", "apple", "meta", "email"], signed_in: false });
  assert.equal(later.row("apple").attributes.get("href"), "api/signin/apple/start");
  assert.equal(later.row("meta").attributes.get("href"), "api/signin/meta/start");
  for (const provider of ["apple", "meta"]) {
    assert.equal(later.row(provider).attributes.has("aria-disabled"), false, provider);
    assert.equal(later.row(provider).tag.hidden, true, provider);
  }

  // No client id, or Google's script did not load: Google's row is not there. The others keep their places.
  const none = ways({ google_client_id: null, providers: ["email"], signed_in: false });
  assert.equal(none.google.hidden, true);
  assert.equal(ways({ google_client_id: "client-1", providers: ["email"], signed_in: false }, true).google.hidden, true);
  for (const provider of ["github", "apple", "meta"]) {
    assert.equal(none.row(provider).hidden, false, provider);
    assert.equal(none.row(provider).attributes.has("href"), false, provider);
  }
  // A provider the page does not know is never made a link, whatever the server says.
  assert.equal(ways({ providers: ["github", "x"], signed_in: false }).row("github").attributes.get("href"), "api/signin/github/start");
});

test("Google's own button is stretched from its corner until it covers its row exactly", () => {
  const { cover } = runInNewContext(`${source(signin, "cover")}\n({ cover })`);
  // A desktop's row is 522 by 54; Google's button is 400 by 40, at the slot's corner.
  assert.equal(cover({ width: 522, height: 54 }, { left: 0, top: 0, width: 400, height: 40 }), "scale(1.305, 1.35) translate(0px, 0px)");
  // A phone's row is as wide as the button asked for: stretched down only.
  assert.equal(cover({ width: 300, height: 54 }, { left: 0, top: 0, width: 300, height: 40 }), "scale(1, 1.35) translate(0px, 0px)");
  // A button laid out away from the corner is brought to it first.
  assert.equal(cover({ width: 400, height: 80 }, { left: 10, top: 2, width: 200, height: 40 }), "scale(2, 2) translate(-10px, -2px)");
  // The fit reads the frame's own place and size and the margins that say where its button is, never a fixed number:
  // a 410 by 50 frame pulled back 5 px each way holds a 400 by 40 button, laid out 10 px in.
  const { fitGoogle } = runInNewContext(`${source(signin, "cover")}\n${source(signin, "fitGoogle")}\n({ fitGoogle })`, {
    getComputedStyle: (box) => box.margins,
  });
  const slot = { style: {}, parentElement: { clientWidth: 522, clientHeight: 54 } };
  const frame = { offsetWidth: 410, offsetHeight: 50, offsetLeft: 10, offsetTop: 0, offsetParent: slot, margins: { marginLeft: "-5px", marginTop: "-5px" } };
  slot.querySelector = (selector) => (selector === "iframe" ? frame : null);
  fitGoogle(slot);
  assert.equal(slot.style.transform, "scale(1.305, 1.35) translate(-15px, -5px)");
  // Before Google's frame is in, whatever it has put in the slot; nothing drawn yet, nothing changed.
  const early = { style: {}, parentElement: { clientWidth: 300, clientHeight: 54 }, querySelector: () => null };
  early.firstElementChild = { offsetWidth: 300, offsetHeight: 40, offsetLeft: 0, offsetTop: 0, offsetParent: early, margins: {} };
  fitGoogle(early);
  assert.equal(early.style.transform, "scale(1, 1.35) translate(0px, 0px)");
  const empty = { style: {}, parentElement: { clientWidth: 300, clientHeight: 54 }, querySelector: () => null, firstElementChild: null };
  fitGoogle(empty);
  assert.equal(empty.style.transform, undefined);
});

// Every word of the entry's four screens, as the page's words have them (words/es.js `entry`).
const WORDS = { es: es.entry, en: en.entry };
const index = await read("index.html");

test("every word of the entry exists in Spanish and in English, under the same key", () => {
  assert.deepEqual(Object.keys(WORDS.en).sort(), Object.keys(WORDS.es).sort());
  for (const [language, words] of Object.entries(WORDS)) {
    for (const [key, text] of Object.entries(words)) {
      assert.equal(typeof text, "string", `${language}.${key}`);
      assert.ok(text.trim() === text && text.length > 0, `${language}.${key} is said, with no space around it`);
    }
  }
  // A few words are the same in both; every other one is translated, not copied.
  const same = Object.keys(WORDS.es).filter((key) => WORDS.es[key] === WORDS.en[key]);
  assert.deepEqual(same, []);
  // The small print, as the owner wrote it in each language.
  assert.equal(`${WORDS.es.privacy_lead} ${WORDS.es.privacy_link}.`, "Al continuar, confirmas que conoces la Política de privacidad de Aule.");
  assert.equal(`${WORDS.en.privacy_lead} ${WORDS.en.privacy_link}.`, "By continuing, you confirm that you are familiar with Aule’s Privacy Policy.");
  assert.equal(WORDS.en.not_sent, "The code could not be sent. Try again in a moment.");
  assert.equal(WORDS.en.not_checked, "The code could not be checked. Try again in a moment.");
  // Source check kept: an inventory of the keys, not of wording. Every key is used, named by an
  // element of the page or said by the script, and the script asks for no key that is not there;
  // only a reading of the script lists every key it can ask for.
  for (const key of Object.keys(WORDS.es)) {
    const named = index.includes(`data-i18n="entry.${key}"`) || index.includes(`:entry.${key}"`);
    assert.ok(named || signin.includes(`"${key}"`), `${key} is used`);
  }
  for (const [, key] of signin.matchAll(/entryText\("(\w+)"/g)) assert.ok(key in WORDS.es, key);
});

/** The four screens of the entry as the page has them: p01, p03, p14 and p15. */
function entryScreens() {
  const start = (id) => index.lastIndexOf("<section", index.indexOf(`data-screen="${id}"`));
  const between = (from, to) => index.slice(start(from), start(to));
  return between("p01", "p04") + between("p14", "home");
}

test("drawn with the page in English, the entry's four screens have no Spanish left in them", () => {
  const screens = entryScreens();
  // Each element that names its words, with the Spanish the page is written in.
  const named = [...screens.matchAll(/<(\w+)\b[^>]*\bdata-i18n="([\w.-]+)"[^>]*>([^<]*)</g)].map(([, , key, text]) => ({ dataset: { i18n: key }, textContent: text }));
  const fields = [...screens.matchAll(/<(?:input|ol)\b[^>]*\b(placeholder|aria-label)="([^"]*)"[^>]*\bdata-i18n-attr="([\w.:-]+)"/g)].map(([, attribute, text, key]) => ({
    dataset: { i18nAttr: key },
    attribute,
    [attribute]: text,
    setAttribute(name, value) { this[name] = value; },
  }));
  assert.ok(named.length >= 30 && fields.length === 4);
  // As written, the page is the Spanish of the words, key by key.
  for (const element of named) assert.equal(element.textContent, wordsIn("es", element.dataset.i18n), element.dataset.i18n);
  for (const field of fields) assert.equal(field[field.attribute], wordsIn("es", field.dataset.i18nAttr.split(":")[1]));
  // The one name with no key is the logo's, once a screen: Aule's name is the same in every language (FIGMA.md D49).
  const names = [...screens.matchAll(/\s(placeholder|aria-label|title|alt)="([^"]+)"/g)].map(([, attribute, text]) => `${attribute}=${text}`);
  assert.equal(names.filter((name) => name === "alt=Aule").length, 4);
  assert.equal(names.filter((name) => name !== "alt=Aule").length, fields.length, "no placeholder or label without its key");

  // The real write() of language.js, with the page in English.
  const root = { lang: "es" };
  const draw = (lang) => runInNewContext(`${source(language, "write")}\nwrite()`, {
    language: () => lang,
    t: (key, values) => wordsIn(lang, key, values),
    document: {
      documentElement: root,
      querySelectorAll: (selector) => (selector === "[data-i18n]" ? named : selector === "[data-i18n-attr]" ? fields : []),
    },
  });
  draw("en");
  assert.equal(root.lang, "en");
  for (const element of named) assert.equal(element.textContent, wordsIn("en", element.dataset.i18n), element.dataset.i18n);
  for (const field of fields) assert.equal(field[field.attribute], wordsIn("en", field.dataset.i18nAttr.split(":")[1]));
  const drawn = [...named.map((element) => element.textContent), ...fields.map((field) => field[field.attribute])];
  // No row says «Continuar con …» or «Pronto»: each reads "Continue with …" and "Soon".
  for (const label of ["google", "github", "apple", "meta"]) assert.ok(drawn.includes(WORDS.en[label]), label);
  assert.equal(drawn.filter((text) => text === "Soon").length, 3);
  assert.ok(!drawn.some((text) => /Continuar con|Pronto/.test(text)));
  // Nothing drawn is a Spanish word of the page.
  const spanish = new Set(Object.values(es).flatMap((group) => Object.values(group)));
  for (const text of drawn) assert.ok(!spanish.has(text), text);

  // And nothing a person reads on these screens is written outside the page's words: with the named
  // elements taken out, what is left is an arrow, a full stop and the support address (the name is the logo's, above).
  const left = screens
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<svg[\s\S]*?<\/svg>/g, "")
    .replace(/(<\w+\b[^>]*\bdata-i18n="[\w.-]+"[^>]*>)[^<]*/g, "$1")
    .replace(/<[^>]+>/g, "\n")
    .split("\n").map((text) => text.trim()).filter(Boolean);
  assert.deepEqual([...new Set(left)].sort(), [".", "support@meetaule.com", "←"].sort());
  // The eyebrow is written by the script over the markup's own: a line of its pool, or "welcome" or "back".
  assert.match(screens, /<p class="question-step" id="entry-greeting" data-i18n="lines\.welcome">Te damos la bienvenida<\/p>/);

  // Back in Spanish it is the page as written.
  draw("es");
  assert.equal(root.lang, "es");
  for (const element of named) assert.equal(element.textContent, wordsIn("es", element.dataset.i18n), element.dataset.i18n);
});

// --- The eyebrow's lines (D47) ---------------------------------------------------

// The pool and its picker, as signin.js has them.
const LINES_SOURCE = signin.match(/\nconst TIMED = [^;]+;[^]*?\nconst RARE = [^;]+;\nconst ENTRY_LINES = \[[^]*?\n\];/)[0];
const drawn = runInNewContext(`
  ${LINES_SOURCE}
  ${["lineHolds", "pickLine"].map((name) => source(signin, name)).join("\n")}
  ({ ENTRY_LINES, pickLine, lineHolds })`);
const { pickLine, lineHolds } = drawn;
// An array of this file's own, so its lists compare with lists made here; each line with its words in
// both languages, as the page's words have them under its key (words/es.js `lines`).
const LINES = [...drawn.ENTRY_LINES].map((line) => ({ ...line, es: es.lines[line.key], en: en.lines[line.key] }));

/** A clock at `hour` on a weekday `day` (0 is Sunday), as the picker reads it. */
const clock = (hour, day) => ({ getHours: () => hour, getDay: () => day });
/** A random source that is always the same sequence (mulberry32). */
function seeded(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
// When each kind of line may come out, said here apart from the pool's own conditions.
const HOURS = { morning: [5, 6, 7, 8, 9, 10, 11], afternoon: [12, 13, 14, 15, 16, 17, 18], evening: [19, 20, 21, 22], night: [23, 0, 1, 2, 3, 4] };
const WHEN = {
  "Buenos días. ¿Tarea temprano?": { hours: HOURS.morning },
  "Con el desayuno entra mejor": { hours: HOURS.morning },
  "Buenas tardes. Hora de la tarea": { hours: HOURS.afternoon },
  "Después del cole, un ratito": { hours: HOURS.afternoon },
  "Buenas noches. ¿Tarea de último minuto?": { hours: HOURS.evening },
  "Todavía hay tiempo antes de dormir": { hours: HOURS.evening },
  "¿Despiertos a esta hora?": { hours: HOURS.night },
  "Shhh… los niños duermen": { hours: HOURS.night },
  "La tarea puede esperar a mañana": { hours: HOURS.night },
  "Lunes. Empezamos bien": { days: [1] },
  "Viernes: última tarea de la semana": { days: [5] },
  "Fin de semana y aquí estás": { days: [0, 6] },
  "Domingo de repaso": { days: [0] },
  "¡Qué bueno que estés de vuelta!": { returning: true },
  "Otra vez por aquí. Bien.": { returning: true },
  "El cuy te estaba esperando": { returning: true },
};
const may = (line, returning, hour, day) => {
  const when = WHEN[line.es] ?? {};
  return (!when.hours || when.hours.includes(hour)) && (!when.days || when.days.includes(day)) && (!when.returning || returning);
};

test("every line of the eyebrow has its English beside its Spanish, and neither is longer than 40 characters", () => {
  assert.ok(LINES.length >= 20);
  for (const line of LINES) {
    for (const language of ["es", "en"]) {
      assert.equal(typeof line[language], "string", JSON.stringify(line));
      assert.ok(line[language].trim() === line[language] && line[language].length > 0, line.es);
      assert.ok([...line[language]].length <= 40, `${line[language]} is ${[...line[language]].length} long`);
    }
    assert.notEqual(line.es, line.en, line.es);
    // A condition is one the picker knows, and well formed.
    for (const key of Object.keys(line)) assert.ok(["key", "es", "en", "who", "from", "to", "days", "weight"].includes(key), `${line.es}: ${key}`);
    if (line.who) assert.ok(["new", "returning"].includes(line.who), line.es);
    assert.equal(line.from === undefined, line.to === undefined, `${line.es}: from and to go together`);
    if (line.days) assert.ok(line.days.length > 0 && line.days.every((day) => Number.isInteger(day) && day >= 0 && day <= 6), line.es);
    assert.ok((line.weight ?? 1) > 0, line.es);
  }
  // No line twice, in either language.
  for (const language of ["es", "en"]) assert.equal(new Set(LINES.map((line) => line[language])).size, LINES.length, language);
  // Every line of the page's words is in the pool, once, and the pool has no other.
  assert.deepEqual(LINES.map((line) => line.key), Object.keys(es.lines));
  assert.deepEqual(Object.keys(en.lines), Object.keys(es.lines));
  // The two lines the eyebrow always had are in the pool and are what it falls back to.
  const of = (key) => LINES.find((line) => line.key === key);
  assert.deepEqual([of("welcome").es, of("welcome").en], ["Te damos la bienvenida", "Welcome"]);
  assert.deepEqual([of("back").es, of("back").en], ["¡Qué bueno que estés de vuelta!", "Good to see you back!"]);
  assert.equal(of("back").who, "returning");
  assert.equal(of("welcome").who, undefined);
  // A line tied to the hour or the day weighs three general ones; a rare one a small part of one.
  for (const line of LINES) {
    if (line.from !== undefined || line.days) assert.equal(line.weight, 3, line.es);
    else assert.ok(line.weight === undefined || line.weight <= 0.2, line.es);
  }
  assert.equal(LINES.filter((line) => line.weight !== undefined && line.weight < 1).length, 3, "three rare lines");
});

test("only a line whose conditions hold can come out, and every such line can", () => {
  for (const returning of [false, true]) {
    for (let hour = 0; hour < 24; hour += 1) {
      for (let day = 0; day < 7; day += 1) {
        const expected = LINES.filter((line) => may(line, returning, hour, day)).map((line) => line.es).sort();
        // The whole of the random source's range, finely: each line that may come out has its share of it.
        const out = new Set();
        for (let step = 0; step < 1000; step += 1) out.add(pickLine(LINES, returning, clock(hour, day), () => (step + 0.5) / 1000).es);
        assert.deepEqual([...out].sort(), expected, `${returning ? "returning" : "new"}, ${hour} h, day ${day}`);
        for (const line of LINES) assert.equal(lineHolds(line, returning, clock(hour, day)), may(line, returning, hour, day), line.es);
      }
    }
  }
  // The ends of the random source's range, and a pool where nothing holds.
  assert.equal(pickLine(LINES, false, clock(10, 3), () => 0).es, LINES[0].es);
  assert.ok(pickLine(LINES, false, clock(10, 3), () => 0.999999999));
  assert.equal(pickLine([{ es: "a", en: "b", who: "returning" }], false, clock(10, 3), () => 0.5), null);
  assert.equal(pickLine([], false, clock(10, 3), () => 0.5), null);
});

test("at two in the morning on a weekday a night line comes out most of the time, not always, and no two loads need agree", () => {
  const night = new Set(LINES.filter((line) => WHEN[line.es]?.hours === HOURS.night).map((line) => line.es));
  assert.equal(night.size, 3);
  for (const returning of [false, true]) {
    const random = seeded(returning ? 7 : 3);
    const draws = Array.from({ length: 2000 }, () => pickLine(LINES, returning, clock(2, 3), random).es);
    const distinct = new Set(draws);
    assert.ok(distinct.size > 1, "more than one line comes out");
    for (const line of night) assert.ok(distinct.has(line), line);
    const share = draws.filter((line) => night.has(line)).length / draws.length;
    assert.ok(share > 0.45 && share < 0.75, `night lines come out ${Math.round(share * 100)} % of the time`);
    // The general lines still come out, and none tied to another hour or day does.
    assert.ok(distinct.has("Te damos la bienvenida"));
    assert.ok(![...distinct].some((line) => /Buenos días|Buenas tardes|Lunes|Viernes|Domingo|Fin de semana/.test(line)));
    // A rare line is rare: together, about one draw in forty.
    const rare = draws.filter((line) => ["El cuy dice hola", "Dos más dos sigue siendo cuatro", "Hecho en Lima, con tarea"].includes(line)).length;
    assert.ok(rare > 0 && rare / draws.length < 0.06, `${rare} rare lines in ${draws.length}`);
  }
});

test("the eyebrow's line is picked with Math.random and the visitor's clock, nothing is kept, and it never goes without words", () => {
  const body = source(signin, "greeting");
  // Picking writes nothing: any storage it reached would throw here, and greeting() would fall
  // back to the line of always, which the first case below would see.
  const untouchable = new Proxy({}, { get: () => assert.fail("the eyebrow's line touched storage") });
  const greet = ({ pick, returning = false, lang = "es" }) => runInNewContext(`
    const ENTRY_LINES = [], RETURNING = "aule.returning", local = () => localStorage;
    let entryLine = null;
    ${body}
    [greeting(), greeting()]`, {
    pickLine: pick, recall: () => (returning ? "1" : null), t: (key, values) => wordsIn(lang, key, values),
    remember: () => assert.fail("the eyebrow's line is kept"), localStorage: untouchable, sessionStorage: untouchable,
  });
  // It is picked with the visitor's clock and a fresh chance each load.
  const asked = [];
  greet({ pick: (lines, returning, now, random) => { asked.push({ returning, time: now.getTime(), random: random() }); return { key: "come_in" }; } });
  assert.equal(asked.length, 1);
  assert.equal(asked[0].returning, false);
  assert.ok(Math.abs(asked[0].time - Date.now()) < 60_000, "the visitor's clock, now");
  assert.ok(asked[0].random >= 0 && asked[0].random < 1);
  // A picked line, in the page's language; one load keeps its line however often the entry shows.
  let picks = 0;
  const pick = () => { picks += 1; return { key: ["come_in", "pencil"][picks - 1] }; };
  assert.deepEqual([...greet({ pick })], ["Pasa, que hay tarea", "Pasa, que hay tarea"]);
  assert.deepEqual([...greet({ pick, lang: "en" })], ["Pencil, notebook and the will to try", "Pencil, notebook and the will to try"]);
  // The picker fails, finds nothing, or hands back a line without words: the two lines of always.
  for (const broken of [() => { throw new Error("no"); }, () => null, () => ({}), () => ({ key: "nope" })]) {
    assert.deepEqual([...greet({ pick: broken })], ["Te damos la bienvenida", "Te damos la bienvenida"]);
    assert.deepEqual([...greet({ pick: broken, returning: true })], ["¡Qué bueno que estés de vuelta!", "¡Qué bueno que estés de vuelta!"]);
    assert.deepEqual([...greet({ pick: broken, returning: true, lang: "en" })], ["Good to see you back!", "Good to see you back!"]);
  }
});

function reader() {
  let account = { signed_in: true, students: [{ id: "one", name: "Example A" }, { id: "two", name: "Example B" }] };
  let screen = "home";
  const fields = new Map(), shown = new Map(), hidden = new Map();
  const requests = [], watchers = [];
  const $ = (id) => {
    if (!fields.has(id)) fields.set(id, element());
    return fields.get(id);
  };
  const page = runInNewContext(`${reviews}\n({ openSummaries, load })`, {
    $, homeWords,
    language: () => "es",
    locale: () => "es-PE",
    document: { createElement: element },
    current: () => screen,
    getAccount: () => account,
    go: (next) => { hidden.get(screen)?.(); screen = next; shown.get(next)?.(); },
    need() {},
    onShow: (id, handler) => shown.set(id, handler),
    onHide: (id, handler) => hidden.set(id, handler),
    onAccount: (handler) => watchers.push(handler),
    call: (path, body) => new Promise((resolve, reject) => requests.push({ path, body, resolve, reject })),
  });
  return {
    $, requests,
    open: (id) => page.openSummaries(account.students.find((one) => one.id === id)),
    leave() { hidden.get(screen)?.(); screen = "home"; },
    signOut() { account = { signed_in: false }; watchers.forEach((watch) => watch(account)); },
    reload: page.load,
  };
}
const tick = () => new Promise((done) => setImmediate(done));
const summary = (text) => ({ sessions: [{ day: "2026-11-25", summary: text, next: "Practise again." }] });

test("late summaries cannot replace another child's, return after leaving, or survive signing out", async () => {
  const page = reader();
  page.open("one");
  page.open("two");
  page.requests[1].resolve({ ...summary("Second child's review"), practice: { revisit: ["Fractions"], ongoing: [] } });
  await tick();
  page.requests[0].resolve({ ...summary("Obsolete review"), practice: { revisit: ["Other skill"], ongoing: ["Other topic"] } });
  await tick();
  assert.equal(page.$("summary-list").children[0].children[1].textContent, "Second child's review");
  assert.equal(page.$("practice-revisit-list").children[0].textContent, "Fractions");
  assert.equal(page.$("practice-revisit").hidden, false);
  assert.equal(page.$("practice-ongoing").hidden, true);
  page.signOut();
  assert.equal(page.$("summary-list").children.length, 0);
  assert.equal(page.$("practice-revisit-list").children.length, 0);
  assert.equal(page.$("practice-revisit").hidden, true);
  assert.equal(page.$("summaries-title").textContent, "");

  const left = reader();
  left.open("one");
  left.leave();
  left.requests[0].resolve(summary("Too late"));
  await tick();
  assert.equal(left.$("summary-list").children.length, 0);
  assert.equal(left.$("summaries-retry").hidden, true);
});

test("named practice can arrive before a written review; clearing or retrying never leaves stale topics", async () => {
  const page = reader();
  const name = "<b>Subtract fractions</b>";
  page.open("one");
  page.requests[0].resolve({ sessions: [], practice: { revisit: [], ongoing: [name] } });
  await tick();
  assert.equal(page.$("practice-revisit").hidden, true);
  assert.equal(page.$("practice-ongoing").hidden, false);
  const item = page.$("practice-ongoing-list").children[0];
  assert.equal(item.textContent, name);
  assert.equal(item.children.length, 0);
  assert.match(page.$("summaries-status").textContent, /Todavía no hay resúmenes/);
  const retry = page.reload();
  assert.equal(page.$("practice-ongoing-list").children.length, 0);
  page.requests[1].reject(new Error("unavailable"));
  await retry;
  assert.equal(page.$("practice-ongoing").hidden, true);
});

test("empty and failed summaries offer a retry; review markup stays text", async () => {
  const page = reader();
  page.open("one");
  page.requests[0].resolve({ sessions: [] });
  await tick();
  assert.match(page.$("summaries-status").textContent, /Todavía no hay resúmenes/);
  assert.equal(page.$("summaries-retry").hidden, false);
  const failed = page.reload();
  page.requests[1].reject(new Error("unavailable"));
  await failed;
  assert.match(page.$("summaries-status").textContent, /No pudimos/);
  const ready = page.reload();
  const markup = '<img src=x onerror="throw 1">';
  page.requests[2].resolve(summary(markup));
  await ready;
  const text = page.$("summary-list").children[0].children[1];
  assert.equal(text.textContent, markup);
  assert.equal(text.children.length, 0);
});
