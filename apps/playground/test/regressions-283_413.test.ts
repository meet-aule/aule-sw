// Regression tests for fix PRs 283-413 of the playground that had no test of
// their own left on main. The page's scripts are run with node:vm against
// stand-ins (support/page-code.ts); the style sheet is the page's data.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

import { noTeacher, functionsSource, pageScript, statementSource } from "./support/page-code.ts";
import { words } from "../web/src/first-steps.ts";
import { t } from "../web/src/i18n.ts";

const app = await pageScript("app.ts");
const css = await readFile(new URL("../public/style.css", import.meta.url), "utf8");

/** The rules inside every `@media <query>` block of the style sheet, as [selector, body] pairs. */
function mediaRules(query: string) {
  const found: [string, string][] = [];
  const opening = `@media ${query} {`;
  for (let at = css.indexOf(opening); at !== -1; at = css.indexOf(opening, at + 1)) {
    const start = css.indexOf("{", at);
    let depth = 0;
    for (let i = start; i < css.length; i++) {
      if (css[i] === "{") depth += 1;
      if (css[i] === "}" && --depth === 0) {
        const body = css.slice(start + 1, i).replace(/\/\*[\s\S]*?\*\//g, "");
        for (const [, selector, rule] of body.matchAll(/([^{}]+)\{([^{}]*)\}/g)) found.push([selector.trim(), rule]);
        break;
      }
    }
  }
  return found;
}

// Regression: #288, the conversation stays readable on short phones
test("a short phone held upright tightens the session's gaps and keeps its buttons a finger's height", () => {
  const rules = mediaRules("(max-width: 559px) and (max-height: 700px)");
  assert.ok(rules.length > 0, "the short-phone block exists");
  const rule = (selector: string) => rules.filter(([found]) => found === selector).map(([, body]) => body).join("\n");
  // Since D55 the conversation keeps a row of the screen's own; the gaps around it are the smallest.
  assert.match(rule('.screen[data-screen="session"]'), /gap: 6px;/);
  // Since D58 the bar's height is the screen's own measure: 56 px here, where a taller phone has 64.
  assert.match(rule('.screen[data-screen="session"]'), /--bar: 56px;/);
  assert.match(css.replace(/\/\*[\s\S]*?\*\//g, "").match(/(?:^|\})\s*\.talk \{([^}]*)\}/)?.[1] ?? "", /min-height: var\(--bar\);/);
  // The camera's «Cancelar», on the board, keeps a finger's height at every size.
  assert.match(css.replace(/\/\*[\s\S]*?\*\//g, "").match(/\.stage > \.ink-link \{([^}]*)\}/)?.[1] ?? "", /min-height: 44px;/);
});

/** The page's `offline` and `online` listeners, run against a stand-in window and room. */
function network() {
  const listeners: Record<string, () => void> = {};
  const said: string[] = [];
  const state = {
    window: { addEventListener: (type: string, listener: () => void) => { listeners[type] = listener; } },
    room: null as { state: string } | null,
    connectionLost: false,
    ConnectionState: { Connected: "connected", Reconnecting: "reconnecting" },
    showConnection: (lost: boolean) => {
      state.connectionLost = lost;
      said.push(lost ? "waiting" : "back");
    },
    sessionLanguage: () => "es",
    words,
    showPassingMessage: (text: string, language: string) => said.push(`${language}: ${text}`),
  };
  runInNewContext(
    [statementSource(app, 'window.addEventListener("offline"'), statementSource(app, 'window.addEventListener("online"')].join("\n"),
    state,
  );
  return { state, listeners, said };
}

// Regression: #405, the device having no internet is said at once in a session
test("a session that loses the network waits and says so at once, and carries on if the room never noticed", () => {
  const { state, listeners, said } = network();
  listeners.offline();
  assert.deepEqual(said, [], "no session, nothing to say");
  state.room = { state: "connected" };
  listeners.offline();
  assert.deepEqual(said, ["waiting", `es: ${words("offline", "es")}`]);
  listeners.offline();
  assert.equal(said.length, 2, "said once while it lasts");
  listeners.online();
  assert.deepEqual(said.slice(2), ["back"]);
  // A room that noticed is LiveKit's to bring back: the page does not end the wait itself.
  listeners.offline();
  state.room.state = "reconnecting";
  said.length = 0;
  listeners.online();
  assert.deepEqual(said, []);
  assert.equal(state.connectionLost, true);
});

// Regression: #405, starting a session with no internet says so instead of a generic failure
test("a session started with no internet says there is no connection", async () => {
  for (const onLine of [false, true]) {
    const failed: string[] = [];
    const element = () => ({ textContent: "", replaceChildren() {} });
    const elements = new Map<string, ReturnType<typeof element>>();
    const state = {
      $: (id: string) => elements.get(id) ?? elements.set(id, element()).get(id),
      following: false, lines: new Set(), recoverable: null,
      purposeAsked: () => true, go: () => assert.fail("A04 was not needed"),
      CLOSING_NOTE_MS: 1, setTimeout, clearTimeout, closing: async () => undefined,
      write: (target: ReturnType<typeof element>, text: string) => { target.textContent = text; }, recoveryText: (key: string) => key,
      fetch: async () => { throw new TypeError("Failed to fetch"); },
      browserNote: () => "test", sessionRequest: () => ({ student_id: "student" }), worn: "cuy", startError: () => undefined, t,
      stopPreview() {}, join: async () => assert.fail("no room without a session"),
      joinFailed: (line: string) => failed.push(line), navigator: { onLine },
      sessionAction: async () => ({}), showMessage() {}, sessionLanguage: () => "es",
    };
    const startSession = runInNewContext(`${functionsSource(app, ["errorText", "startSession"])}\nstartSession`, state);
    await startSession(new AbortController().signal);
    // #273, #405. An online network failure also has words in the reader's language.
    assert.deepEqual(failed, [onLine ? t("session.start_failed") : t("session.offline")], String(onLine));
  }
});

// Regression: #405, every press of the talk button starts the tutor's audio again (iPhone/iPad)
test("every press of the talk button asks the room to start its audio, even when the browser refuses", async () => {
  let started = 0;
  const room = {
    startAudio: async () => {
      started += 1;
      throw new DOMException("not allowed", "NotAllowedError");
    },
    localParticipant: { setMicrophoneEnabled: async () => undefined },
  };
  const state = {
    ...noTeacher,
    room, manualTurns: true, talking: false, wanted: { mic: true }, tutorReady: true, tutorIdentity: "tutor",
    connectionLost: false, closingTurn: false, progressiveBoard: null, sounds: null, turnGeneration: 0, heldAt: 0,
    performance: { now: () => 0 }, talkVoice: null, heldLines: [], talkStarted: null,
    showTalk() {}, turn: async () => undefined, startTalkMeter() {}, stopTalkMeter() {},
    ensureMicrophone: async () => undefined,
    sessionLanguage: () => "es", showMessage() {}, showPassingMessage() {}, words,
  };
  const startTalking = runInNewContext(`${functionsSource(app, ["startTalking"])}\nstartTalking`, state);
  await startTalking();
  assert.equal(state.talking, true);
  state.talking = false; // let go
  await startTalking();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(started, 2);
});
