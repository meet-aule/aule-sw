// Run the page's authentication and summary transitions with controlled
// responses: no mailbox, real family or tutoring session is involved.
import assert from "node:assert/strict";
import { testWindow } from "./support/dom.ts";
import { functionSource, functionsSource, numberConstant, pageScript } from "./support/page-code.ts";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { DATED, OWN_SUBJECT, codeDigits, defaultSubject, kindKey, sessionZero, startOf } from "../web/src/steps.ts";
import { SUBJECTS, homeWords } from "../web/src/summaries.ts";
import { summaries as initialSummaries } from "../web/src/screens/FamilySummaries/state.ts";
import { store } from "../web/src/store.ts";
import { words } from "../web/src/first-steps.ts";
import { wordsIn } from "../web/src/i18n.ts";
import { clean, watchField } from "../web/src/typed.ts";
import es from "../web/src/words/es.ts";
import en from "../web/src/words/en.ts";

import type { Known } from "../web/src/contracts/student.ts";
import type { Account, Plan, Student } from "../web/src/account.ts";
import { AS_WRITTEN, shownWays } from "../web/src/screens/Entry/opened.ts";
import { type Field, type SignInPage, EMAIL, codeHelp, createSignIn, emailInvalid, providerLink, waysFor } from "../web/src/signin.ts";
import { cover, fitGoogle } from "../web/src/screens/Entry/fit.ts";
import { ENTRY_LINES, greeter, lineHolds, pickLine } from "../web/src/screens/Entry/lines.ts";

// The page's scripts are read from their sources; the page and its stylesheet as the build writes them.
const read = pageScript;
const css = await read("style.css");
const reviews = (await read("reviews.ts")).replace(/^import .*;\n/gm, "").replace(/^export /gm, "");
// The sign-in's own code: its steps, the page's wiring of them, Google's, and its four screens.
const SIGN_IN = ["signin.ts", "signin-page.ts", "screens/Entry/google.ts", "screens/Entry/Entry.tsx", "screens/Code/Code.tsx", "screens/CheckMail/CheckMail.tsx", "screens/WriteUs/WriteUs.tsx"];
const signIns = Object.fromEntries(await Promise.all(SIGN_IN.map(async (name) => [name, await read(name)] as const)));
const lines = await read("screens/Entry/lines.ts");

// What a start runs, from the tap to A05.
const STARTS = ["sayWait", "begin", "hasStudied", "readSessions", "latestOf", "toLobby", "study"];

test("a student's first session skips SE00 and starts led by Aule; later ones ask what for", { timeout: 10_000 }, async () => {
  const home = await read("home.ts");
  type Session = { seconds: number };
  const run = async (id: string, { latest, kept = ["matematica"], sheet = null, resumable = null, seen = new Map(), firstMeeting, plan }: {
    latest: Session[] | Error | "never"; kept?: string[] | null; sheet?: { id: string } | null;
    resumable?: string | null; seen?: Map<string, Session[]>; firstMeeting?: string; plan?: Plan;
  }) => {
    const went: string[] = [], asked: [string, string][] = [];
    const page: { study(id: string): Promise<void>; hasStudied(id: string): boolean; state(): { kind: string; request: unknown } } = runInNewContext(
      `let chosen = null, kind, request = null, detailsOf = "", offeredSheet = null, usingSheet = false, limit, past;
      const resumable = ${JSON.stringify(resumable)};
      const asked = (objective) => ({ student_id: chosen.id, language: chosen.language ?? "es", ...(objective ? { objective } : {}) });
      ${functionsSource(home, STARTS)}
      ({ study, hasStudied, state: () => ({ kind, request }) })`,
      {
        OWN_SUBJECT, sessionZero, startOf, sessionsOf: seen, reading: new Map(), began: new Set(), START_WAIT_MS: 0, setTimeout: () => 0, say() {}, t: () => "", document: { getElementById: () => null },
        current: () => "home", studyChoice: 0,
        getAccount: () => ({ plan, students: [{ id: "k1", language: "es", freeDiagnosis: firstMeeting === "not_started", ...(firstMeeting ? { firstMeeting } : {}) }] }),
        takePractice: () => sheet,
        subjectsKept: () => kept,
        go: (screen: string) => went.push(screen),
        call: async (path: string, body: { student_id: string }) => {
          asked.push([path, body.student_id]);
          if (latest instanceof Error) throw latest;
          if (latest === "never") return new Promise(() => {});
          return { sessions: latest };
        },
      },
    );
    await page.study(id);
    return { went, asked, returning: page.hasStudied(id), ...page.state() };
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
  // A first meeting cut short is taken up at once: no SE00, no objective, no sheet, nothing to wait for.
  for (const sheet of [null, { id: "sheet" }]) {
    const cut = await run("k1", { latest: "never", sheet, firstMeeting: "in_progress" });
    assert.deepEqual([cut.went, cut.kind], [["a05"], ""]);
    assert.deepEqual(JSON.parse(JSON.stringify(cut.request)), { student_id: "k1", language: "es" });
  }
  // One not started, while the plan allows only the free diagnosis, is what starts: nothing is asked that would be ignored.
  const plan = { plan: "diagnosis", free_diagnosis: true, card_trial_days: 7 };
  const free = await run("k1", { latest: [{ seconds: 30 }], sheet: { id: "sheet" }, firstMeeting: "not_started", plan });
  assert.deepEqual([free.went, free.kind], [["a05"], ""]);
  assert.deepEqual((await run("k1", { latest: [{ seconds: 600 }], firstMeeting: "not_started" })).went, ["a04"], "on any other plan SE00 asks, as ever");
  // Once it is over, SE00 asks again.
  for (const firstMeeting of ["finished", "declined"]) {
    assert.deepEqual((await run("k1", { latest: [{ seconds: 600 }], firstMeeting })).went, ["a04"], firstMeeting);
  }

  // A05 asks for a face only who is known to be new (D77), on the ways that skip SE00 too.
  const had = [{ seconds: 600 }];
  assert.equal(first.returning, false);
  assert.equal((await run("k1", { latest: [], kept: null })).returning, false);
  assert.equal((await run("k1", { latest: had, kept: null })).returning, true, "a family that keeps no subjects");
  assert.equal(free.returning, true, "a session before the free diagnosis");
  assert.equal((await run("k1", { latest: had, kept: null, seen: new Map([["k1", []]]) })).returning, true, "one on another device since the home read none");
  assert.equal((await run("k1", { latest: new Error("offline"), kept: null, seen: new Map([["k1", []]]) })).returning, true, "a read that failed says nothing");
  // The list holds only sessions that ended.
  const open = await run("k1", { latest: "never", resumable: "k1" });
  assert.deepEqual([open.went, open.returning], [["a05"], true], "one still open");
  assert.equal((await run("k1", { latest: [], firstMeeting: "in_progress" })).returning, true, "a first meeting cut short");
});

test("a tap before the home has read the student's sessions waits for them, but not for ever, and asks once", { timeout: 10_000 }, async () => {
  const home = await read("home.ts");
  type Sessions = { seconds: number }[];
  const open = () => {
    const answers: PromiseWithResolvers<{ sessions: Sessions }>[] = [], went: string[] = [], said: string[] = [], waits: { run(value: null): void; ms: number }[] = [];
    const student = { id: "synthetic", language: "es" };
    const state = { screen: "home", studyChoice: 0 };
    const reading = new Map<string, Promise<Sessions | null>>(), sessionsOf = new Map<string, Sessions>();
    const page: Record<"startStudy" | "study" | "readSessions", (id: string) => Promise<unknown>> & { hasStudied(id: string): boolean } = runInNewContext(
      `let chosen = null, kind, request, offeredSheet, usingSheet, resumable = null, limit, past;
      ${functionsSource(home, ["startStudy", ...STARTS])}
      ({ startStudy, study, readSessions, hasStudied })`, {
        OWN_SUBJECT, sessionZero, startOf, reading, sessionsOf, began: new Set(), START_WAIT_MS: numberConstant(home, "START_WAIT_MS"),
        recovery: new Promise(() => {}), homeVisit: 1, canStart: () => true, needsQuestions: () => false,
        say: (text: string) => said.push(text), t: (key: string) => key, document: { getElementById: () => null },
        setTimeout: (run: (value: null) => void, ms: number) => waits.push({ run, ms }),
        getAccount: () => ({ students: [student] }), current: () => state.screen, studyChoice: 0,
        takePractice: () => null, subjectsKept: () => null, asked: () => ({ student_id: student.id }),
        go: (to: string) => went.push(state.screen = to),
        call: () => {
          const answer = Promise.withResolvers<{ sessions: Sessions }>();
          answers.push(answer);
          return answer.promise;
        },
      },
    );
    return { page, answers, went, said, waits, state, reading, sessionsOf };
  };
  const settle = () => new Promise((done) => setImmediate(done));

  for (const [sessions, returning] of [[[{ seconds: 600 }], true], [[], false]] as const) {
    const { page, answers, went } = open();
    void page.readSessions("synthetic");
    const start = page.study("synthetic");
    await settle();
    assert.deepEqual(went, [], "A05 does not guess");
    answers[0].resolve({ sessions: [...sessions] });
    await start;
    assert.deepEqual([went, page.hasStudied("synthetic"), answers.length], [["a05"], returning, 1]);
  }

  // Neither that answer nor whether a session is open: one limit for both, said meanwhile, and nobody is asked
  // again for the face they had.
  const slow = open();
  const start = slow.page.startStudy("synthetic");
  await settle();
  assert.deepEqual([slow.went, slow.answers.length, slow.waits.map(({ ms }) => ms)], [[], 1, [5000]]);
  slow.waits[0].run(null);
  await start;
  assert.deepEqual([slow.went, slow.page.hasStudied("synthetic"), slow.waits.length], [["a05"], true, 1]);
  assert.deepEqual([...new Set(slow.said)], ["opening.wait"], "the line stays until the next screen clears it");

  // The family went elsewhere meanwhile: the start does not bring them back.
  const left = open();
  const late = left.page.study("synthetic");
  await settle();
  left.state.screen = "summaries";
  left.answers[0].resolve({ sessions: [] });
  await late;
  assert.deepEqual(left.went, []);

  // Signed out meanwhile: the answer is nobody's here.
  const out = open();
  const read1 = out.page.readSessions("synthetic");
  out.reading.clear();
  out.answers[0].resolve({ sessions: [{ seconds: 600 }] });
  await read1;
  assert.equal(out.sessionsOf.size, 0);
});

// Regression: #671. A late first-session check could pull the family out of another screen
// or overwrite a newer start for the very same student.
test("only the latest study choice can navigate from the screen that made it", async () => {
  const home = await read("home.ts");
  for (const next of ["summaries", "again"]) {
    const delayed = Promise.withResolvers<{ seconds: number }[]>();
    const student = { id: "synthetic", language: "es" };
    const went: string[] = [];
    let screen = "home", calls = 0;
    const study: (id: string) => Promise<void> = runInNewContext(
      "let chosen, kind, request, offeredSheet, usingSheet, resumable, limit, past;\n" + functionsSource(home, ["sayWait", "begin", "study"]) + "\nstudy", {
        START_WAIT_MS: 0, setTimeout: () => 0, say() {}, t: () => "", document: { getElementById: () => null },
        OWN_SUBJECT, sessionZero, getAccount: () => ({ students: [student] }), current: () => screen, studyChoice: 0,
        takePractice: () => null, subjectsKept: () => ["matematica"], asked: () => ({ student_id: student.id }),
        latestOf: () => ++calls === 1 ? delayed.promise : Promise.resolve([{ seconds: 600 }]),
        go: (to: string) => went.push(to),
      },
    );
    const pending = study(student.id);
    if (next === "again") await study(student.id);
    else screen = next;
    delayed.resolve([]);
    await pending;
    assert.deepEqual(went, next === "again" ? ["a04"] : []);
  }
});

/**
 * The sign-in's steps (signin.ts) with the page stood in for: what the platform answers (`respond`), the
 * address the code went to, the language the page shows and the entry's words (their keys, unless
 * `entryText` says them). Its state is what the four screens draw: `asking` is the name field showing,
 * `code` the digits in their boxes, `verifying` the wait and «Continuar» off, `emailError` the line under
 * the email field, and so on. What the page was asked to do is kept, in order.
 */
type SignInBody = { email?: string; code?: string; name?: string; credential?: string; language: string };
type Respond = (body: SignInBody) => Promise<Partial<Account>>;
type SignInOptions = { address?: string; shown?: string; entryText?: SignInPage["entryText"] };

function signIn(respond: Respond, { address = "", shown = "es", entryText = (key) => key }: SignInOptions = {}) {
  const calls: { path: string; body: SignInBody }[] = [], accounts: Account[] = [];
  const messages: string[] = [], screens: string[] = [], focused: Field[] = [];
  const rests: { run(): void; ms: number }[] = [];
  // The page shares the API client with other screens. Only sign-in requests run here.
  const call = async (path: string, body: SignInBody) => {
    calls.push({ path, body: structuredClone(body) });
    return respond(body);
  };
  const steps = createSignIn({
    call: call as SignInPage["call"],
    say: (message) => messages.push(message),
    go: (screen) => screens.push(screen),
    setAccount: (account) => accounts.push(account),
    focus: (field) => focused.push(field),
    language: () => shown,
    entryText,
    clean,
    returning() {},
    later: (run, ms) => rests.push({ run, ms }),
  });
  steps.state.set({ email: address });
  return { ...steps, now: () => steps.state.get(), calls, accounts, messages, screens, focused, rests };
}

/** The code step, for a code sent to family@example.test. */
const login = (respond: Respond, options: SignInOptions = {}) => signIn(respond, { address: "family@example.test", ...options });

test("a new account is asked for its name only after a valid code, and submits that code again", async () => {
  const page = login(async ({ code, name }) => {
    if (code !== "123456") throw new Error("wrong_code");
    if (!name) throw new Error("name_needed");
    return { signed_in: true, students: [] };
  });
  page.state.set({ code: "123456" });
  await page.verify();
  assert.equal(page.now().asking, true, "the name field shows");
  assert.equal(page.focused.at(-1), "email-name", "and takes the focus");
  assert.equal(page.accounts.length, 0);
  assert.deepEqual(page.calls[0].body, { email: "family@example.test", code: "123456", language: "es" });
  await page.verify();
  assert.equal(page.calls.length, 1, "an empty name never sends another request");
  page.typeName("  Example guardian  ");
  await page.verify();
  assert.deepEqual(page.calls[1].body, { email: "family@example.test", code: "123456", language: "es", name: "Example guardian" });
  assert.equal(page.accounts.length, 1);
});

test("a code is checked, and its account made, in the language the page shows", async () => {
  for (const shown of ["es", "en"]) {
    const page = login(async () => ({ signed_in: true, students: [] }), { shown });
    page.state.set({ code: "123456" });
    await page.verify();
    assert.equal(page.calls[0].path, "api/signin/email/verify");
    assert.equal(page.calls[0].body.language, shown);
  }
  // The other requests that mail a code or can make an account say it too: Google's sign-in
  // and «Reenviar» (the first code's request is the entry's test, below).
  for (const shown of ["es", "en"]) {
    const google = signIn(async () => ({ signed_in: true }), { shown });
    await google.google("credential-1");
    assert.deepEqual(google.calls, [{ path: "api/signin", body: { credential: "credential-1", language: shown } }]);
    assert.equal(google.accounts.length, 1);
    const resend = login(async () => ({}), { shown });
    await resend.resend();
    assert.deepEqual(resend.calls, [{ path: "api/signin/email/start", body: { email: "family@example.test", language: shown } }]);
  }
});

test("the code screen says which address the code went to, as text, in the page's language", () => {
  // No space, so the entry's own check lets it through: what a browser would read as markup.
  const address = "<img/src=x/onerror=alert(1)>&amp;@example.test";
  for (const shown of ["es", "en"]) {
    const entryText: SignInPage["entryText"] = (key, values) => wordsIn(shown, `entry.${key}`, values);
    const page = login(async () => ({}), { address, shown, entryText });
    page.clearCode();
    // What the code screen writes under its title (Code.tsx), from what the sign-in holds.
    const help = codeHelp(page.now(), entryText);
    assert.equal(help, wordsIn(shown, "entry.code_help_to", { email: address }));
    assert.ok(help.includes(address), "the address as it was typed, every character");
    // With no address (the person asked to try another), the line is the plain one.
    page.otherEmail();
    assert.equal(codeHelp(page.now(), entryText), wordsIn(shown, "entry.code_help"));
  }
  assert.equal(wordsIn("es", "entry.code_help_to", { email: "ana@example.test" }), "Lo enviamos a ana@example.test y llega en un minuto. Puedes pegarlo.");
  assert.equal(wordsIn("en", "entry.code_help_to", { email: "ana@example.test" }), "We sent it to ana@example.test and it should arrive within a minute. You can paste it.");
  // A "$" or a brace in an address is written as it is, not read as a place to fill.
  assert.ok(wordsIn("en", "entry.code_help_to", { email: "a$&{email}@example.test" }).includes("a$&{email}@example.test"));
  // Source check kept: what a person typed is never written as markup anywhere in the sign-in; Preact
  // writes what a screen says as text, and a stand-in cannot prove the absence of a markup write on
  // paths no test drives.
  for (const [name, text] of Object.entries(signIns)) {
    assert.doesNotMatch(text, /innerHTML|outerHTML|insertAdjacentHTML|dangerouslySetInnerHTML/, name);
  }
  // An address has no spaces: the line breaks inside a long one, so the page keeps to a phone's width.
  // The rule is the stylesheet's, for the code screen's line and for P14's «Lo enviamos a …».
  assert.match(css, /(?:^|}|\*\/)\s*\.entry \.question-help \{[^}]*overflow-wrap: anywhere;/);
  assert.match(css, /(?:^|}|\*\/)\s*\.sent-to \{[^}]*overflow-wrap: anywhere;/);
  // A language picked on the code screen says the line again, with the address; with the name
  // asked for, the name's help instead: the screen draws it from the state, in the page's language.
  for (const asking of [false, true]) {
    const said = codeHelp({ asking, email: address }, (key, values) => wordsIn("en", `entry.${key}`, values));
    assert.equal(said, asking ? wordsIn("en", "entry.name_help") : wordsIn("en", "entry.code_help_to", { email: address }));
  }
});

test("a returning account enters without a name, while an incorrect or expired code never enters", async () => {
  const existing = login(async () => ({ signed_in: true, students: [{ id: "one", name: "Example A" }] }));
  existing.state.set({ code: "123456" });
  await existing.verify();
  assert.equal(existing.accounts.length, 1);
  assert.equal(existing.now().asking, false);
  assert.equal("name" in existing.calls[0].body, false);

  const invalid = login(async () => { throw new Error("wrong_code"); });
  invalid.state.set({ code: "000000" });
  await invalid.verify();
  assert.equal(invalid.accounts.length, 0);
  assert.equal(invalid.now().asking, false);
  assert.equal(invalid.now().code, "");
  // The name step is not authentication: an expired code must be checked again.
  invalid.state.set({ asking: true, name: "Example guardian", code: "123456" });
  await invalid.verify();
  assert.equal(invalid.accounts.length, 0);
  assert.equal(invalid.now().name, "");
  assert.equal(invalid.now().verifying, false, "«Continuar» works again");
});

test("signed in by a code or by Google, a new account goes on to the consent and one with students to them", async () => {
  // With a session the way in is today's: that the consent may now show signed out too (AUL-59) changes nothing here.
  const one: Student = { id: "one", name: "Example A" };
  for (const students of [[], [one]]) {
    const first = students.length ? "home" : "p04";
    const code = login(async () => ({ signed_in: true, students }));
    code.state.set({ code: "123456" });
    await code.verify();
    const google = signIn(async () => ({ signed_in: true, students }));
    await google.google("credential-1");
    assert.deepEqual([code.screens, google.screens], [[first], [first]], first);
  }
});

test("submitting twice while a code is being checked sends only one request", async () => {
  const pending = Promise.withResolvers<Account>();
  const page = login(() => pending.promise);
  page.state.set({ code: "123456" });
  const first = page.verify();
  await page.verify();
  assert.equal(page.calls.length, 1);
  assert.equal(page.now().verifying, true, "«Continuar» is off while it is checked");
  pending.resolve({ signed_in: true });
  await first;
  assert.equal(page.accounts.length, 1);
});

/** The entry's email field and «Enviarme un código», with the words' keys in place of the words. */
function entry(respond: Respond) {
  const page = signIn(respond, { shown: "en" });
  const send = (typed: string) => {
    page.focused.length = 0;
    page.state.set({ typed });
    return page.startEmail();
  };
  return { ...page, send };
}

test("an empty email is asked for and a malformed one is said, under the field, and neither is sent", async () => {
  const page = entry(async ({ email }) => {
    if (email === "refused@example.test") throw new Error("bad_email");
    return {};
  });

  // Nothing written, or only spaces: an address is required.
  for (const empty of ["", "   "]) {
    await page.send(empty);
    assert.equal(page.now().emailError, "email_required", "the line under the field shows, with these words");
    assert.equal(emailInvalid(page.now()), "true");
    assert.deepEqual(page.focused, ["email-address"], "the field takes the focus");
  }

  // Something that is not an address: the other line, in the same place.
  await page.send("family.example.test");
  assert.equal(page.now().emailError, "email_invalid");
  assert.equal(emailInvalid(page.now()), "true");
  assert.deepEqual(page.calls, [], "nothing was sent");
  assert.deepEqual(page.screens, [], "and the entry stays");

  // An address the platform refuses is said the same way.
  await page.send("refused@example.test");
  assert.equal(page.now().emailError, "email_invalid");
  assert.equal(page.now().sending, false, "the button works again");
  assert.deepEqual(page.screens, []);

  // A good one clears the line and goes on to the code, trimmed.
  await page.send("  family@example.test ");
  assert.equal(page.now().emailError, null);
  assert.equal(emailInvalid(page.now()), "false");
  assert.deepEqual(page.calls.at(-1), { path: "api/signin/email/start", body: { email: "family@example.test", language: "en" } });
  assert.equal(page.now().email, "family@example.test");
  assert.deepEqual(page.screens, ["p03"]);
  // The address the entry checks is the one the platform's form takes; the platform checks it properly.
  assert.ok(EMAIL.test("family@example.test") && !EMAIL.test("family.example.test"));
});

test("a client told to wait by the edge reads that, in its language, and keeps what it typed", async () => {
  // Asking for a code: said on the entry, which stays, and not as a wrong address.
  const asking = entry(async () => { throw new Error("too_many_attempts"); });
  await asking.send("family@example.test");
  assert.deepEqual(asking.messages.at(-1), "too_many");
  assert.equal(asking.now().emailError, null);
  assert.deepEqual(asking.screens, []);
  assert.equal(asking.now().sending, false, "and the button works again");

  // Trying one: the code was not looked at, so it stays in its boxes for the next try.
  const trying = login(async () => { throw new Error("too_many_attempts"); });
  trying.state.set({ code: "123456" });
  await trying.verify();
  assert.deepEqual(trying.messages.at(-1), "too_many");
  assert.equal(trying.now().code, "123456");
  assert.equal(trying.accounts.length, 0);
  assert.equal(trying.now().asking, false);
  assert.equal(trying.now().verifying, false);

  // «Reenviar» says the same, and anything else is still «no se pudo enviar».
  // (The edge's Worker answers with this very name: edge-signin-limit.test.ts.)
  const resend = login(async () => { throw new Error("too_many_attempts"); });
  await resend.resend();
  assert.equal(resend.messages.at(-1), "too_many");
  const failing = login(async () => { throw new Error("unavailable"); });
  await failing.resend();
  assert.equal(failing.messages.at(-1), "not_sent");
  // And it rests for a while, whatever the answer.
  assert.equal(failing.now().resting, true);
  failing.rests[0].run();
  assert.equal(failing.now().resting, false);
  assert.equal(wordsIn("es", "entry.too_many"), "Demasiados intentos seguidos. Espera un minuto y vuelve a intentarlo.");
  assert.equal(wordsIn("en", "entry.too_many"), "Too many attempts in a row. Wait a minute and try again.");
});

test("a way in shows once the server has it, and one it does not have yet is not there", () => {
  // Google and GitHub, and the emailed code.
  const today = waysFor({ google_client_id: "client-1", providers: ["github", "email"], signed_in: false }, false);
  assert.deepEqual(today, { google: true, links: { github: true, apple: false, meta: false }, email: true });
  assert.deepEqual(shownWays(today, AS_WRITTEN, ["github", "apple", "meta"]).rows, ["github"]);
  assert.equal(providerLink("github"), "api/signin/github/start");
  // Once the server reports them, Apple and Facebook have theirs, in the entry's order.
  const later = waysFor({ google_client_id: "client-1", providers: ["meta", "apple", "github", "email"], signed_in: false }, false);
  assert.deepEqual(shownWays(later, AS_WRITTEN, ["github", "apple", "meta"]).rows, ["github", "apple", "meta"]);

  // No client id, or Google's script did not load: Google's row is not there; with the email alone, «o» is not either.
  const none = waysFor({ google_client_id: null, providers: ["email"], signed_in: false }, false);
  assert.equal(none.google, false);
  assert.equal(shownWays(none, AS_WRITTEN, ["github", "apple", "meta"]).or, false);
  assert.equal(waysFor({ google_client_id: "client-1", providers: ["email"], signed_in: false }, true).google, false);
  // A provider the page does not know is never a way in, whatever the server says.
  assert.deepEqual(waysFor({ providers: ["github", "x"], signed_in: false }, false).links, { github: true, apple: false, meta: false });
});

test("Google's own button is stretched from its corner until it covers its row exactly", () => {
  // A desktop's row is 522 by 54; Google's button is 400 by 40, at the slot's corner.
  assert.equal(cover({ width: 522, height: 54 }, { left: 0, top: 0, width: 400, height: 40 }), "scale(1.305, 1.35) translate(0px, 0px)");
  // A phone's row is as wide as the button asked for: stretched down only.
  assert.equal(cover({ width: 300, height: 54 }, { left: 0, top: 0, width: 300, height: 40 }), "scale(1, 1.35) translate(0px, 0px)");
  // A button laid out away from the corner is brought to it first.
  assert.equal(cover({ width: 400, height: 80 }, { left: 10, top: 2, width: 200, height: 40 }), "scale(2, 2) translate(-10px, -2px)");
  // The fit reads the frame's own place and size and the margins that say where its button is, never a fixed number:
  // a 410 by 50 frame pulled back 5 px each way holds a 400 by 40 button, laid out 10 px in.
  const before = globalThis.getComputedStyle;
  const { document } = testWindow();
  globalThis.getComputedStyle = (box) => document.defaultView!.getComputedStyle(box);
  const row = (width: number) => {
    const parent = document.createElement("div");
    Object.defineProperties(parent, { clientWidth: { value: width }, clientHeight: { value: 54 } });
    const slot = document.createElement("div");
    parent.append(slot);
    document.body.append(parent);
    return slot;
  };
  const button = (slot: HTMLElement, tag: "div" | "iframe", width: number, height: number, left: number) => {
    const frame = document.createElement(tag);
    Object.defineProperties(frame, {
      offsetWidth: { value: width }, offsetHeight: { value: height }, offsetParent: { value: slot },
      offsetLeft: { value: left }, offsetTop: { value: 0 },
    });
    slot.append(frame);
    return frame;
  };
  try {
    const slot = row(522);
    const frame = button(slot, "iframe", 410, 50, 10);
    frame.style.margin = "-5px";
    fitGoogle(slot);
    assert.equal(slot.style.transform, "scale(1.305, 1.35) translate(-15px, -5px)");
    // Before Google's frame is in, whatever it has put in the slot; nothing drawn yet, nothing changed.
    const early = row(300);
    button(early, "div", 300, 40, 0);
    fitGoogle(early);
    assert.equal(early.style.transform, "scale(1, 1.35) translate(0px, 0px)");
    const empty = row(300);
    fitGoogle(empty);
    assert.equal(empty.style.transform, "");
  } finally {
    globalThis.getComputedStyle = before;
  }
});

// Every word of the entry's four screens, as the page's words have them (words/es.js `entry`).
const WORDS: Record<"es" | "en", Record<string, string>> = { es: es.entry, en: en.entry };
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
  // element of the page or said by the sign-in's code, and that code asks for no key that is not
  // there; only a reading of the code lists every key it can ask for.
  const code = Object.values(signIns).join("\n");
  for (const key of Object.keys(WORDS.es)) {
    const named = index.includes(`data-i18n="entry.${key}"`) || index.includes(`:entry.${key}"`);
    assert.ok(named || code.includes(`"${key}"`) || code.includes(`"entry.${key}"`), `${key} is used`);
  }
  for (const [, key] of code.matchAll(/(?:entryText\("|\bt\("entry\.)(\w+)"/g)) assert.ok(key in WORDS.es, key);
});

/** The four screens of the entry as the page has them: p01, p03, p14 and p15. */
function entryScreens() {
  const start = (id: string) => index.lastIndexOf("<section", index.indexOf(`data-screen="${id}"`));
  const between = (from: string, to: string) => index.slice(start(from), start(to));
  return between("p01", "p04") + between("p14", "home");
}

test("drawn with the page in English, the entry's four screens have no Spanish left in them", async () => {
  const screens = entryScreens();
  // Each element that names its words, with the Spanish the page is written in.
  const namedIn = (markup: string) => [...markup.matchAll(/<(\w+)\b[^>]*\bdata-i18n="([\w.-]+)"[^>]*>([^<]*)</g)].map(([, , key, text]) => ({ key, text }));
  const fieldsIn = (markup: string) => [...markup.matchAll(/<(?:input|ol)\b[^>]*\b(placeholder|aria-label)="([^"]*)"[^>]*\bdata-i18n-attr="([\w.:-]+)"/g)].map(([, attribute, text, key]) => ({
    attribute, text, key: key.split(":")[1],
  }));
  const named = namedIn(screens);
  const fields = fieldsIn(screens);
  assert.ok(named.length >= 30 && fields.length === 4);
  // As written, the page is the Spanish of the words, key by key.
  for (const element of named) assert.equal(element.text, wordsIn("es", element.key), element.key);
  for (const field of fields) assert.equal(field.text, wordsIn("es", field.key));
  // The one name with no key is the logo's, once a screen: Aule's name is the same in every language (FIGMA.md D49).
  const names = [...screens.matchAll(/\s(placeholder|aria-label|title|alt)="([^"]+)"/g)].map(([, attribute, text]) => `${attribute}=${text}`);
  assert.equal(names.filter((name) => name === "alt=Aule").length, 4);
  assert.equal(names.filter((name) => name !== "alt=Aule").length, fields.length, "no placeholder or label without its key");

  // The four screens as Preact draws them with the page in English (the build's prerender, web/src/prerender.tsx).
  const { screens: drawIn }: { screens(language: string): Record<string, string> } =
    await import(new URL("../.prerender/prerender.js", import.meta.url).href);
  const drawnIn = drawIn("en");
  const english = ["p01", "p03", "p14", "p15"].map((id) => drawnIn[id]).join("\n");
  const namedEn = namedIn(english);
  const fieldsEn = fieldsIn(english);
  assert.deepEqual(namedEn.map((element) => element.key), named.map((element) => element.key), "the same elements, by their keys");
  for (const element of namedEn) assert.equal(element.text, wordsIn("en", element.key), element.key);
  for (const field of fieldsEn) assert.equal(field.text, wordsIn("en", field.key));
  const drawn = [...namedEn.map((element) => element.text), ...fieldsEn.map((field) => field.text)];
  // The rows of the providers wait for the server's word; Google's is there, hidden, and in English.
  assert.ok(drawn.includes(WORDS.en.google));
  assert.ok(!drawn.some((text) => /Continuar con/.test(text)));
  // Nothing drawn is a Spanish word of the page.
  const spanish = new Set(Object.values(es).flatMap((group) => Object.values(group)));
  for (const text of drawn) assert.ok(!spanish.has(text), text);

  // And nothing a person reads on these screens is written outside the page's words: with the named
  // elements taken out, what is left is an arrow, a full stop and the support address (the name is the logo's, above).
  const left = (markup: string) => markup
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<svg[\s\S]*?<\/svg>/g, "")
    .replace(/(<\w+\b[^>]*\bdata-i18n="[\w.-]+"[^>]*>)[^<]*/g, "$1")
    .replace(/<[^>]+>/g, "\n")
    .split("\n").map((text) => text.trim()).filter(Boolean);
  for (const markup of [screens, english]) assert.deepEqual([...new Set(left(markup))].sort(), [".", "support@meetaule.com", "←"].sort());
  // The eyebrow is written over the markup's own as the entry shows: a line of its pool, or "welcome" or "back".
  assert.match(screens, /<p class="question-step" id="entry-greeting" data-i18n="lines\.welcome">Te damos la bienvenida<\/p>/);
});

// --- The eyebrow's lines (D47) ---------------------------------------------------

// The pool and its picker (screens/Entry/lines.ts). An array of this file's own, so its lists compare
// with lists made here; each line with its words in both languages, as the page's words have them under
// its key (words/es.js `lines`).
const spanish: Record<string, string> = es.lines;
const english: Record<string, string> = en.lines;
const LINES = ENTRY_LINES.map((line) => ({ ...line, es: spanish[line.key], en: english[line.key] }));

/** A clock at `hour` on a weekday `day` (0 is Sunday), as the picker reads it. */
const clock = (hour: number, day: number) => new Date(2024, 0, 7 + day, hour); // 7 January was a Sunday.
function picked(returning: boolean, now: Date, random: () => number) {
  const line = pickLine(LINES, returning, now, random);
  assert.ok(line);
  return spanish[line.key];
}
/** A random source that is always the same sequence (mulberry32). */
function seeded(seed: number) {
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
const WHEN: Record<string, { hours?: number[]; days?: number[]; returning?: boolean }> = {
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
const may = (line: typeof LINES[number], returning: boolean, hour: number, day: number) => {
  const when = WHEN[line.es] ?? {};
  return (!when.hours || when.hours.includes(hour)) && (!when.days || when.days.includes(day)) && (!when.returning || returning);
};

test("every line of the eyebrow has its English beside its Spanish, and neither is longer than 40 characters", () => {
  assert.ok(LINES.length >= 20);
  for (const line of LINES) {
    for (const language of ["es", "en"] as const) {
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
  for (const language of ["es", "en"] as const) assert.equal(new Set(LINES.map((line) => line[language])).size, LINES.length, language);
  // Every line of the page's words is in the pool, once, and the pool has no other.
  assert.deepEqual(LINES.map((line) => line.key), Object.keys(es.lines));
  assert.deepEqual(Object.keys(en.lines), Object.keys(es.lines));
  // The two lines the eyebrow always had are in the pool and are what it falls back to.
  const of = (key: string) => {
    const line = LINES.find((line) => line.key === key);
    assert.ok(line, key);
    return line;
  };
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
        const out = new Set<string>();
        const now = clock(hour, day);
        for (let step = 0; step < 1000; step += 1) out.add(picked(returning, now, () => (step + 0.5) / 1000));
        assert.deepEqual([...out].sort(), expected, `${returning ? "returning" : "new"}, ${hour} h, day ${day}`);
        for (const line of LINES) assert.equal(lineHolds(line, returning, clock(hour, day)), may(line, returning, hour, day), line.es);
      }
    }
  }
  // The ends of the random source's range, and a pool where nothing holds.
  assert.equal(picked(false, clock(10, 3), () => 0), LINES[0].es);
  assert.ok(pickLine(LINES, false, clock(10, 3), () => 0.999999999));
  assert.equal(pickLine([{ key: "back", who: "returning" }], false, clock(10, 3), () => 0.5), null);
  assert.equal(pickLine([], false, clock(10, 3), () => 0.5), null);
});

test("at two in the morning on a weekday a night line comes out most of the time, not always, and no two loads need agree", () => {
  const night = new Set(LINES.filter((line) => WHEN[line.es]?.hours === HOURS.night).map((line) => line.es));
  assert.equal(night.size, 3);
  for (const returning of [false, true]) {
    const random = seeded(returning ? 7 : 3);
    const draws = Array.from({ length: 2000 }, () => picked(returning, clock(2, 3), random));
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
  // Picking writes nothing: storage is not there to reach (as in a browser that keeps nothing), and
  // greeting() would fall back to the line of always, which the first case below would see.
  const greet = ({ pick, returning = false, lang = "es" }: { pick: typeof pickLine; returning?: boolean; lang?: string }) => {
    const greeting = greeter(pick);
    const t = (key: string) => wordsIn(lang, key);
    return [greeting(returning, t), greeting(returning, t)];
  };
  // It is picked with the visitor's clock and a fresh chance each load.
  const asked: { returning: boolean; time: number; random: number }[] = [];
  greet({ pick: (lines, returning, now, random) => { asked.push({ returning, time: now.getTime(), random: random() }); return { key: "come_in" }; } });
  assert.equal(asked.length, 1);
  assert.equal(asked[0].returning, false);
  assert.ok(Math.abs(asked[0].time - Date.now()) < 60_000, "the visitor's clock, now");
  assert.ok(asked[0].random >= 0 && asked[0].random < 1);
  // A picked line, in the page's language; one load keeps its line however often the entry shows.
  let picks = 0;
  const pick = () => { picks += 1; return { key: ["come_in", "pencil"][picks - 1] }; };
  assert.deepEqual(greet({ pick }), ["Pasa, que hay tarea", "Pasa, que hay tarea"]);
  assert.deepEqual(greet({ pick, lang: "en" }), ["Pencil, notebook and the will to try", "Pencil, notebook and the will to try"]);
  // The picker fails, finds nothing, or hands back a line without words: the two lines of always.
  for (const broken of [() => { throw new Error("no"); }, () => null, () => ({} as NonNullable<ReturnType<typeof pickLine>>), () => ({ key: "nope" })]) {
    assert.deepEqual(greet({ pick: broken }), ["Te damos la bienvenida", "Te damos la bienvenida"]);
    assert.deepEqual(greet({ pick: broken, returning: true }), ["¡Qué bueno que estés de vuelta!", "¡Qué bueno que estés de vuelta!"]);
    assert.deepEqual(greet({ pick: broken, returning: true, lang: "en" }), ["Good to see you back!", "Good to see you back!"]);
  }
  // Source check kept: the line is kept by nothing; its module reaches no storage and no other module.
  assert.doesNotMatch(lines, /Storage|document\.cookie|^import /m);
});

function reader() {
  let account: Account = { signed_in: true, students: [{ id: "one", name: "Example A" }, { id: "two", name: "Example B" }] };
  let screen = "home";
  const shown = new Map<string, () => void>(), hidden = new Map<string, () => void>();
  type Review = Pick<Known, "sessions"> & Partial<Pick<Known, "practice">> & { pending?: boolean | null };
  const requests: PromiseWithResolvers<Review>[] = [];
  const watchers: ((next: Account) => void)[] = [];
  const summaries = store(initialSummaries.initial);
  const visibility = new EventTarget();
  const document = Object.assign(visibility, { hidden: false });
  const timers = new Map<number, () => void>();
  let serial = 0;
  const page: { openSummaries(student: Student): void; load(): Promise<void> } = runInNewContext(`${reviews}\n({ openSummaries, load })`, {
    summaries, document,
    setTimeout(run: () => void) { timers.set(++serial, run); return serial; },
    clearTimeout(id: number) { timers.delete(id); },
    current: () => screen,
    getAccount: () => account,
    go: (next: string) => { hidden.get(screen)?.(); screen = next; shown.get(next)?.(); },
    need() {},
    onShow: (id: string, handler: () => void) => shown.set(id, handler),
    onHide: (id: string, handler: () => void) => hidden.set(id, handler),
    onAccount: (handler: (account: Account) => void) => watchers.push(handler),
    call(path: string, body: { student_id: string }) {
      assert.equal(path, "api/student/known");
      assert.ok(account.students?.some((student) => student.id === body.student_id));
      const request = Promise.withResolvers<Review>();
      requests.push(request);
      return request.promise;
    },
  });
  return {
    state: summaries.get, requests, timers,
    advance() {
      const item = timers.entries().next().value;
      assert.ok(item);
      timers.delete(item[0]);
      item[1]();
    },
    hide(hidden: boolean) { document.hidden = hidden; visibility.dispatchEvent(new Event("visibilitychange")); },
    open(id: string) {
      const student = account.students?.find((one) => one.id === id);
      assert.ok(student, id);
      page.openSummaries(student);
    },
    leave() { hidden.get(screen)?.(); screen = "home"; },
    signOut() { account = { signed_in: false }; watchers.forEach((watch) => watch(account)); },
    reload: page.load,
  };
}
const tick = () => new Promise((done) => setImmediate(done));
const summary = (text: string) => ({ sessions: [{ day: "2026-11-25T15:00:00Z", summary: text, next: "Practise again." }] });

test("late summaries cannot replace another child's, return after leaving, or survive signing out", async () => {
  const page = reader();
  page.open("one");
  page.open("two");
  page.requests[1].resolve({ ...summary("Second child's review"), practice: { reinforce: ["Angles"], revisit: ["Fractions"], ongoing: [] } });
  await tick();
  page.requests[0].resolve({ ...summary("Obsolete review"), practice: { reinforce: ["Other gap"], revisit: ["Other skill"], ongoing: ["Other topic"] } });
  await tick();
  assert.equal(page.state().sessions[0].summary, "Second child's review");
  assert.deepEqual(page.state().reinforce, ["Angles"]);
  assert.equal(page.state().revisit[0], "Fractions");
  assert.equal(!page.state().revisit.length, false);
  assert.equal(!page.state().ongoing.length, true);
  page.signOut();
  assert.equal(page.state().sessions.length, 0);
  assert.equal(page.state().reinforce.length, 0);
  assert.equal(page.state().revisit.length, 0);
  assert.equal(!page.state().revisit.length, true);
  assert.equal(page.state().name, "");

  const left = reader();
  left.open("one");
  left.leave();
  left.requests[0].resolve(summary("Too late"));
  await tick();
  assert.equal(left.state().sessions.length, 0);
  assert.equal(left.state().phase, "idle");
});

test("named practice can arrive before a written review; clearing or retrying never leaves stale topics", async () => {
  const page = reader();
  const name = "<b>Subtract fractions</b>";
  page.open("one");
  page.requests[0].resolve({ sessions: [], practice: { reinforce: [], revisit: [], ongoing: [name] } });
  await tick();
  assert.equal(!page.state().revisit.length, true);
  assert.equal(!page.state().ongoing.length, false);
  assert.equal(page.state().ongoing[0], name);
  assert.equal(page.state().phase, "ready");
  assert.equal(page.state().sessions.length, 0);
  const retry = page.reload();
  assert.equal(page.state().ongoing.length, 0);
  page.requests[1].reject(new Error("unavailable"));
  await retry;
  assert.equal(!page.state().ongoing.length, true);
});

test("empty and failed summaries offer a retry; review markup stays text", async () => {
  const page = reader();
  page.open("one");
  page.requests[0].resolve({ sessions: [] });
  await tick();
  assert.equal(page.state().phase, "ready");
  assert.equal(page.state().sessions.length, 0);
  assert.equal(page.state().phase, "ready");
  const failed = page.reload();
  page.requests[1].reject(new Error("unavailable"));
  await failed;
  assert.equal(page.state().phase, "failed");
  const ready = page.reload();
  const markup = '<img src=x onerror="throw 1">';
  page.requests[2].resolve(summary(markup));
  await ready;
  assert.equal(page.state().sessions[0].summary, markup);
});

// #597: the next summary can arrive after older, reportable summaries.
test("a pending summary updates in place, pauses off-screen and stops when ready", async () => {
  const page = reader();
  page.open("one");
  page.requests[0].resolve({ ...summary("Earlier"), pending: true });
  await tick();
  assert.equal(page.timers.size, 1);
  page.hide(true);
  page.advance();
  assert.equal(page.requests.length, 1);
  page.hide(false);
  assert.equal(page.requests.length, 2);
  assert.equal(page.state().sessions[0].summary, "Earlier");
  assert.equal(page.timers.size, 0, "no overlapping requests");
  page.requests[1].reject(new Error("offline"));
  await tick();
  assert.equal(page.state().sessions[0].summary, "Earlier");
  page.advance();
  page.requests[2].resolve({ ...summary("Just finished"), pending: false });
  await tick();
  assert.equal(page.state().sessions[0].summary, "Just finished");
  assert.equal(page.timers.size, 0);
});

test("waiting stops on exit, sign-out or switch, including a late reply and a hidden tab", async () => {
  for (const action of ["leave", "signOut", "switch", "manual"] as const) {
    const page = reader();
    page.open("one");
    page.requests[0].resolve({ sessions: [], pending: true });
    await tick();
    if (action === "leave") page.hide(true);
    page.advance();
    if (action === "switch") page.open("two");
    else if (action === "manual") void page.reload();
    else page[action]();
    page.hide(false);
    if (action !== "leave") page.requests[1].resolve({ ...summary("Stale"), pending: true });
    await tick();
    assert.equal(page.timers.size, 0);
    assert.equal(page.state().sessions.length, 0);
    if (action === "leave") assert.equal(page.requests.length, 1);
  }
});

test("a slow summary gets bounded retries, a truly empty history gets none", async () => {
  const page = reader();
  page.open("one");
  for (let count = 0; count < 12; count++) {
    page.requests[count].resolve({ sessions: [], pending: true });
    await tick();
    if (!page.timers.size) break;
    page.advance();
  }
  assert.ok(page.requests.length > 1 && page.requests.length < 12);
  assert.equal(page.timers.size, 0);
  const empty = reader();
  empty.open("two");
  empty.requests[0].resolve({ sessions: [], pending: false });
  await tick();
  assert.equal(empty.timers.size, 0);
});

test("a missed status check retries quietly and does not stop a pending summary", async () => {
  const page = reader();
  page.open("one");
  page.requests[0].resolve({ ...summary("Earlier"), pending: null });
  await tick();
  assert.equal(page.state().sessions[0].summary, "Earlier");
  assert.equal(page.state().notice, "");
  assert.equal(page.timers.size, 1);
  page.advance();
  page.requests[1].resolve({ ...summary("Earlier"), pending: true });
  await tick();
  page.advance();
  page.requests[2].resolve({ ...summary("Earlier"), pending: null });
  await tick();
  assert.equal(page.state().notice, "summaries_pending");
  page.advance();
  page.requests[3].resolve({ ...summary("New"), pending: false });
  await tick();
  assert.equal(page.state().notice, "summaries_updated");
  assert.equal(page.state().sessions[0].summary, "New");
  assert.equal(page.timers.size, 0);
});
