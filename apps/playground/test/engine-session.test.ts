// A session the engine runs, as the page shows it: its route (D39) and the
// exercise on its card (D40). The page's own functions, run against a stand-in
// for the few elements they touch.
import assert from "node:assert/strict";
import { functionSource, pageScript } from "./support/page-code.ts";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

import type { Visual } from "../web/src/board-types.ts";
import { count, t } from "../web/src/i18n.ts";
import { cardNotices } from "../web/src/notices.ts";

const app = await pageScript("app.ts");
// The rule that writes a space between two sentences that came joined, as written in app.js.
const spacedSource = app.match(/\nconst spaced = [^\n]*;/)?.[0];
const html = await readFile(new URL("../public/index.html", import.meta.url), "utf8");

const source = (name: string) => functionSource(app, name);

type RouteNode = string | RouteElement;

/** An element of the stand-in page: what it holds, its attributes and whether it is hidden. */
class RouteElement {
  tagName: string;
  className = "";
  hidden = false;
  attributes: Record<string, string> = {};
  nodes: RouteNode[] = [];

  constructor(tagName: string) {
    this.tagName = tagName.toUpperCase();
  }
  set textContent(text: string) {
    this.nodes = [String(text)];
  }
  get textContent(): string {
    return this.nodes.map((node) => (typeof node === "string" ? node : node.textContent)).join("");
  }
  append(...nodes: RouteNode[]) {
    this.nodes.push(...nodes);
  }
  replaceChildren(...nodes: RouteNode[]) {
    this.nodes = nodes;
  }
  setAttribute(name: string, value: string) {
    this.attributes[name] = String(value);
  }
}

/** The words a person sees: none of a screen reader's own, nor of what is hidden from it. */
const seen = (node: RouteNode): string =>
  typeof node === "string"
    ? node
    : node.className === "sr-only"
      ? ""
      : node.nodes.map(seen).join("");
/** The words a screen reader says: none of what is hidden from it. */
const said = (node: RouteNode): string => (typeof node === "string" ? node : node.attributes["aria-hidden"] === "true" ? "" : node.nodes.map(said).join(""));
const dots = (node: RouteElement) =>
  node.nodes.filter((child) => typeof child !== "string").find((child) => child.className === "route-done")?.nodes.length ?? 0;

function route(stops: { name: string; detail?: string; state: string }[]) {
  const line = new RouteElement("p");
  const document = { createElement: (tag: string) => new RouteElement(tag) };
  // The route's own words are the page's, as i18n.js says them: Spanish, the language the tests run in.
  const showRoute = runInNewContext(`${source("showRoute")}\nshowRoute`, { $: () => line, document, count, t });
  showRoute(stops);
  return line;
}

const FIRST_SESSION = [
  { name: "Calentamiento", detail: "5 preguntas", state: "done" },
  { name: "Descubrimiento", detail: "Nivel 2", state: "done" },
  { name: "Refuerzo", detail: "Nivel 2", state: "current" },
  { name: "Descubrimiento", detail: "Nivel 3", state: "pending" },
  { name: "Refuerzo", detail: "Nivel 3", state: "pending" },
  { name: "Tarea", detail: "5 ejercicios", state: "pending" },
];

test("the route shows only the stop in hand, after a dot for each stop done, and nothing still to come (D39)", () => {
  const line = route(FIRST_SESSION);
  assert.equal(line.hidden, false);
  assert.equal(seen(line), "Refuerzo Nivel 2");
  assert.equal(dots(line), 2);
  for (const ahead of ["Nivel 3", "Tarea", "5 ejercicios"]) assert.ok(!line.textContent.includes(ahead), ahead);
  // A screen reader hears where the child is and how much is done, never what is left.
  assert.equal(said(line), "Ahora: Refuerzo Nivel 2. Ya hiciste 2 partes.");
});

test("the route's first stop has no dots, one stop done is said in the singular, and a stop without detail reads cleanly", () => {
  const first = route([{ name: "Calentamiento", detail: "5 preguntas", state: "current" }, ...FIRST_SESSION.slice(3)]);
  assert.equal(seen(first), "Calentamiento 5 preguntas");
  assert.equal(dots(first), 0);
  assert.equal(said(first), "Ahora: Calentamiento 5 preguntas.");
  const second = route([{ name: "Calentamiento", detail: "5 preguntas", state: "done" }, { name: "Descubrimiento", detail: "", state: "current" }]);
  assert.equal(said(second), "Ahora: Descubrimiento. Ya hiciste 1 parte.");
});

test("with no stop in hand the route hides and keeps nothing", () => {
  const before = route(FIRST_SESSION.slice(3).map((stop) => ({ ...stop })));
  assert.equal(before.hidden, true);
  assert.equal(before.textContent, "");
  assert.equal(route([]).hidden, true);
});

test("the route is one line of the session, not a list of every stop", () => {
  const session = html.slice(html.indexOf('<section class="screen" data-screen="session"'), html.indexOf('data-screen="session-end"'));
  assert.match(session, /<p id="route" class="route" hidden><\/p>/);
  // As drawn: no list of stops, and no stop marked as the current one of several.
  const nodes = (node: RouteNode): RouteElement[] => (typeof node === "string" ? [] : [node, ...node.nodes.flatMap(nodes)]);
  for (const node of nodes(route(FIRST_SESSION))) {
    assert.ok(!["UL", "OL", "LI"].includes(node.tagName), node.tagName);
    assert.equal(node.attributes["aria-current"], undefined);
  }
});

// --- the card: the exercise Aule posed (D40) ---------------------------------

/**
 * The card's functions with a stand-in board: `drawn` is every visual the board drew. The board's
 * refresh button (refreshBoard) runs on them too, with the platform's step as `next` says it, `asked` each
 * session it was asked for, `redrawn` each frame drawn again and `followed` each step left.
 */
function cardPage() {
  const elements = new Map<string, { id: string; hidden: boolean; textContent: string; value: string; dataset: { state?: string }; replaceChildren(): void }>();
  const $ = (id: string) => {
    if (!elements.has(id)) elements.set(id, { id, hidden: true, textContent: "", value: "", dataset: {}, replaceChildren() {} });
    return elements.get(id)!;
  };
  const drawn: Visual[] = [];
  const student = { speaking: false };
  // How many times what scrolls was brought back to its top (D30).
  const toTheTop = { count: 0 };
  const asked: string[] = [];
  const redrawn: unknown[] = [];
  const followed = { count: 0 };
  // What the tutor was asked for the board, by the drawing the page said it has.
  const askedTutor: string[] = [];
  const constant = (name: string) => {
    const found = app.match(new RegExp(`\\nconst ${name} = [^\\n]*;`))?.[0];
    assert.ok(found, name);
    return found;
  };
  const functions = ["shownAs", "drawingKey", "exerciseKey", "cardKey", "saysStatement", "posedCard", "aulePosed", "showCard", "presentCard",
    "clearCardDrawing", "boardToCard", "cardOwn", "displayVisual", "onVisual", "refreshBoard"].map(source);
  const page: {
    showCard(card: (Omit<typeof PIZZA, "visual"> & { visual: Visual | null; mode?: string }) | null): void;
    show(visual: Visual): Promise<void>;
    say(text: string): void;
    reply(): void;
    resumed(): void;
    reload(): Promise<{ note: string; found: string | null }>;
    tutorAnswers(answer: string | null): void;
    next(card: typeof PIZZA | null, unanswered?: boolean): void;
    review(): void;
    live(visual: Visual): void;
    tutorSession(): void;
  } = runInNewContext(
    `let stepOnCue, cardShown = "", cardOnScreen = null, cardWaiting = null, lately = [], trustCard = false;
    const boardHistory = { selected: null, live: null, record() {}, follow() { followed.count += 1; this.selected = null; } };
    const progressiveBoard = { canApply: () => !student.speaking, reset() {}, held: "the last" };
    const room = { localParticipant: {} }, tutorIdentity = "tutor";
    let tutorSays = null;
    const askForTheBoard = async (ask, held) => { askedTutor.push(held); return tutorSays; };
    let boardQuestion = null, boardShows = null, boardControls;
    const boardAnswers = { drawn() {} };
    let closingTurn = false, connectionLost = false;
    let sessionId = "s1", engineBoard = true, step = null, unanswered = false;
    async function showStep(id) {
      asked.push(id);
      if (unanswered) throw new Error("step");
      showCard(step);
    }
    function drawBoardFrame(frame) { redrawn.push(frame.visual); }
    ${constant("plain")}
    ${constant("LATELY_KEPT")}
    function showStage() {}
    function updateBoardPlayback() {}
    function showFromTheTop() { toTheTop.count += 1; }
    function draw(visual) {
      drawn.push(visual);
      boardHistory.live = { visual };
      $("board").hidden = false;
      boardShows = visual.kind;
    }
    ${functions.join("\n")}
    ({
      showCard,
      show: (visual) => onVisual({ readAll: async () => JSON.stringify(visual) }),
      // As onTranscription hands over a line of Aule's.
      say: (text) => aulePosed(\`voice:\${plain(text)}\`),
      reply: () => { lately = []; },
      resumed: () => { trustCard = true; },
      reload: () => refreshBoard(),
      tutorAnswers: (answer) => { tutorSays = answer; },
      next: (card, failing = false) => { step = card; unanswered = failing; },
      review: () => { boardHistory.selected = {}; },
      live: (visual) => { boardHistory.live = { visual }; },
      tutorSession: () => { engineBoard = false; },
    })`,
    { $, drawn, student, toTheTop, asked, redrawn, followed, askedTutor },
  );
  return {
    ...page,
    $,
    student,
    // Copies made here: a visual parsed in the page's context has that context's prototypes.
    get drawn(): Visual[] {
      return JSON.parse(JSON.stringify(drawn));
    },
    statement: () => ($("card").hidden ? null : $("card-statement").textContent),
    toTheTop,
    asked,
    get redrawn(): Visual[] {
      return JSON.parse(JSON.stringify(redrawn));
    },
    followed,
    askedTutor,
  };
}

test("lesson captions accept a completed tutor segment and leave student audio, partial text and other publishers out", async () => {
  const live = { narration: "" };
  const captions: [typeof live, string][] = [];
  const cues: string[] = [];
  // Every line the conversation was given, as written.
  const written: { dataset: Record<string, string>; textContent?: string }[] = [];
  const track = (sid: string) => new Map([[sid, { trackSid: sid }]]);
  const app = {
    room: {
      localParticipant: { identity: "student", trackPublications: track("mic") },
      remoteParticipants: new Map([["teacher", { trackPublications: track("teacher-voice") }]]),
    },
    document: { createElement() { return written[written.push({ dataset: {} }) - 1]; } },
    $: () => ({ append() {} }), lines: new Map(), heldLines: [], manualTurns: false,
    boardQuestion: null, answeredChatOffer: null,
    closeChoices() {}, followTranscript() {}, writeOnce() {}, sessionLanguage: () => "en", words() {}, aulePosed(what: string) { cues.push(what); }, plain: (s: string) => s,
    notices: cardNotices(),
    boardHistory: { steps: [live], narrate: (step: typeof live, text: string) => captions.push([step, text]) },
  };
  assert.ok(spacedSource, "spaced");
  const transcribe = runInNewContext(`${spacedSource}\n${source("nextTutorQuestion")}\n${source("onTranscription")}\nonTranscription`, app);
  async function say(identity: string, sid: string, text: string, final = "true", pieces = [text]) {
    const reader = {
      info: { id: text, attributes: { "lk.transcribed_track_id": sid, "lk.transcription_final": final } },
      async *[Symbol.asyncIterator]() { yield* pieces; },
    };
    await transcribe(reader, { identity }, (id: string) => id === "teacher");
  }
  await say("teacher", "teacher-voice", "A square has four equal sides.");
  await say("teacher", "teacher-voice", "A square has four equal sides.");
  await say("student", "mic", "My answer");
  await say("teacher", "mic", "Transcribed by the agent from the pupil's microphone");
  await say("teacher", "unknown", "Unattributed audio");
  await say("other", "other-track", "Someone else");
  await say("teacher", "teacher-voice", "Interim", "false");
  assert.deepEqual(captions, [[live, "A square has four equal sides."]]);
  assert.deepEqual(cues, ["voice:A square has four equal sides."], "only the same trusted, final speech can advance a card");
  // A reply that reaches the page as pieces with nothing between them: its two sentences are
  // written with a space, in the conversation and in the lesson's caption. Whatever piece the
  // seam falls in, and only for the tutor: the student's words are theirs as they came.
  const joined = "Respira hondo para relajarte.Volvamos a la tarea.";
  for (const pieces of [[joined], ["Respira hondo para relajarte.", "Volvamos a la tarea."], ["Respira hondo para relajarte.V", "olvamos a la tarea."]]) {
    written.length = 0;
    captions.length = 0;
    app.lines.clear();
    await say("teacher", "teacher-voice", joined, "true", pieces);
    assert.equal(written.at(-1)?.textContent, "Respira hondo para relajarte. Volvamos a la tarea.");
    assert.deepEqual(captions, [[live, "Respira hondo para relajarte. Volvamos a la tarea."]]);
  }
  written.length = 0;
  await say("student", "mic", "Vivo en Lima.Tengo 9");
  assert.equal(written.at(-1)?.textContent, "Vivo en Lima.Tengo 9");
});

test("a space goes only where one sentence ends against the next: abbreviations, numbers and line breaks stay", () => {
  const spaced = runInNewContext(`${spacedSource}\nspaced`);
  for (const [came, written] of [
    ["para relajarte.Volvamos a la tarea.", "para relajarte. Volvamos a la tarea."],
    ["¿Listo?¡Vamos!", "¿Listo? ¡Vamos!"],
    ["Mmm...Veamos", "Mmm... Veamos"],
    ["Dijo «¿seguimos?»Sí", "Dijo «¿seguimos?» Sí"],
    ["1.Suma 2.Resta", "1. Suma 2. Resta"],
  ]) {
    assert.equal(spaced(came), written);
    assert.equal(spaced(written), written, "and once is enough");
  }
  for (const kept of ["Vive en EE.UU. desde 2020", "3.5 y 4.25", "a las 3 p.m. en punto", "Ya está. Bien.", "fin.\nOtra línea", "print(a.b)", "U.S.A."]) {
    assert.equal(spaced(kept), kept);
  }
});

const PIZZA = {
  title: "Etapa 2: Refuerzo · Ejercicio 1 de 5",
  statement: "Ana comió 2/8 de una pizza y Beto comió 3/8. ¿Qué fracción de la pizza comieron entre los dos?",
  visual: null,
  asks_answer: true,
  asks_explanation: false,
};
// The engine's line that presents it carries its statement, wrapped to the screen's lines (card_line).
const PIZZA_SHOWN: Visual = { kind: "exercise", lines: ["Ana comió 2/8 de una pizza y Beto comió 3/8. ¿Qué", "fracción de la pizza comieron entre los dos?"] };
const CAKE = { ...PIZZA, title: "Etapa 2: Refuerzo · Ejercicio 2 de 5", statement: "Una torta se corta en 6 partes iguales. Si comes 2, ¿qué fracción comiste?" };
// What the tutor shows to explain a word, with other numbers (the engine's rules for talk).
const EXAMPLE: Visual = { kind: "exercise", lines: ["Por ejemplo: 4/10 = 2/5"] };

// Regression: #672. Synthetic first-meeting steps have no answer form. What the child reads can
// differ from what the tutor says. Either the poll or the drawing can arrive first.
test("screening exercises stay on the board in either delivery order and clear when the exercise ends", async () => {
  const page = cardPage();
  const first: Visual = { kind: "exercise", lines: ["32 + 15 = ?"] };
  const second: Visual = { kind: "exercise", lines: ["18 − 9 = ?"] };
  const card = { ...PIZZA, title: "", mode: "tamizaje", asks_answer: false, statement: first.lines[0], visual: first };
  page.showCard(card);
  await page.show(first);
  assert.equal(page.$("board").hidden, false);
  assert.equal(page.$("card").hidden, true, "no empty form or duplicate statement");
  await page.show(second);
  page.showCard({ ...card, statement: second.lines[0], visual: second });
  assert.equal(page.$("board").hidden, false);
  assert.deepEqual(page.drawn, [first, second], "only one frame per drawing");
  page.showCard(null);
  assert.equal(page.$("board").hidden, true);
  await page.show(EXAMPLE);
  page.showCard(null);
  assert.equal(page.$("board").hidden, false, "an empty poll leaves an independent example alone");
});

// Regression: #672. The exercise drawing can be the only copy of a question.
test("a step without statement text still draws its exercise above the form", () => {
  const page = cardPage();
  const visual: Visual = { kind: "exercise", lines: ["72 ÷ 9 = ?"] };
  page.showCard({ ...PIZZA, statement: "", visual });
  assert.deepEqual(page.drawn, [visual]);
  assert.equal(page.$("answer").hidden, false);
  page.showCard(null);
  assert.equal(page.$("board").hidden, true);
});

// Regression: #672. The title and statement can stay exactly the same across different drawings.
test("a changed picture gets its own answer, an unchanged poll preserves a draft, and leaving clears it", async () => {
  const page = cardPage();
  const bars = (numerator: number): Visual => ({ kind: "fraction_bars", fractions: [{ numerator, denominator: 8, labelled: false }] });
  const card = { ...PIZZA, statement: "¿Qué fracción está marcada?", visual: bars(3) };
  await page.show(card.visual);
  page.showCard(card);
  page.$("answer-text").value = "3/8";
  page.showCard({ ...card, visual: { fractions: [{ denominator: 8, labelled: false, numerator: 3 }], kind: "fraction_bars" } });
  assert.equal(page.$("answer-text").value, "3/8");
  page.showCard({ ...card, visual: bars(5) });
  await page.show(bars(5));
  assert.equal(page.$("answer-text").value, "");
  assert.deepEqual(page.drawn.at(-1), bars(5));
  page.$("answer-text").value = "5/8";
  page.showCard(null);
  assert.equal(page.$("board").hidden, true);
  assert.equal(page.$("answer-text").value, "");
  assert.equal(page.$("card-statement").textContent, "");
});

// Regression: #672. A spoken question can use words where the screen has digits.
test("the current step recovers a missed question once both the tutor and the student finish speaking", async () => {
  const page = cardPage();
  page.showCard(PIZZA);
  await page.show(PIZZA_SHOWN);
  page.$("tutor").dataset.state = "speaking";
  page.showCard(CAKE);
  page.say("Prueba ahora con dos sextos.");
  page.showCard(CAKE);
  assert.equal(page.statement(), PIZZA.statement);
  assert.equal(page.$("answer").hidden, true);
  page.$("tutor").dataset.state = "listening";
  page.student.speaking = true;
  page.showCard(CAKE);
  assert.equal(page.statement(), PIZZA.statement, "the student is speaking into an open microphone");
  page.student.speaking = false;
  page.showCard(CAKE);
  assert.equal(page.statement(), CAKE.statement);
  assert.equal(page.$("answer").hidden, false);
});

// Regression: #672. A new tutor example can reach the page before the engine retires the card.
test("leaving an exercise keeps a newer drawing the tutor sent independently", async () => {
  const page = cardPage();
  page.showCard(PIZZA);
  await page.show(PIZZA_SHOWN);
  await page.show(EXAMPLE);
  page.showCard(null);
  assert.equal(page.$("board").hidden, false);
  assert.deepEqual(page.drawn.at(-1), EXAMPLE);
});

// Regression: #672. The digits alone cannot identify the exercise. Long first-meeting
// prompts may also have no visual, so the statement itself must stay readable.
test("a different operation cannot pose the next question, and text alone is never hidden", async () => {
  const page = cardPage();
  const card = { ...PIZZA, mode: "tamizaje", asks_answer: false, statement: "8 − 2 = ?" };
  page.showCard(card);
  await page.show({ kind: "exercise", lines: ["8 + 2 = ?"] });
  assert.equal(page.statement(), null);
  page.say("8 - 2 = ?");
  assert.equal(page.statement(), card.statement);
  assert.equal(page.$("card-statement").hidden, false);
  assert.equal(page.$("answer").hidden, true);
  assert.equal(page.$("board").hidden, true, "the earlier example is gone");
});

// #646, #662: the voice-only screening hides the form. Its expression must stay
// on the board, independently of which channel got to the page first.
test("a screening visual survives both orders of arrival, once, without an empty form", async () => {
  const visual: Visual = { kind: "exercise", lines: ["12 + 8 = ?"] };
  const screening = { ...PIZZA, mode: "tamizaje", title: "", statement: "12 + 8 = ?", visual, asks_answer: false };
  for (const first of ["step", "board"]) {
    const page = cardPage();
    if (first === "step") {
      page.showCard(screening);
      assert.equal(page.$("board").hidden, true, "the engine cannot pose it by itself");
    }
    await page.show(visual);
    page.showCard(screening);
    page.say("¿Cuánto es doce más ocho?");
    assert.equal(page.$("board").hidden, false, first);
    assert.equal(page.$("card").hidden, true, "no duplicate words or form");
    assert.deepEqual(page.drawn, [visual], "a later poll does not replace the drawing");
  }
});

test("retiring a diagnostic card clears only its own expression, never a newer example", async () => {
  const card = { ...PIZZA, visual: PIZZA_SHOWN, mode: "tamizaje", asks_answer: false };
  for (const example of [false, true]) {
    const page = cardPage();
    page.showCard(card);
    await page.show(PIZZA_SHOWN);
    if (example) await page.show(EXAMPLE);
    page.showCard(null);
    assert.equal(page.$("board").hidden, !example);
  }
});

// #662: the tutor can finish a statement across consecutive transcript segments.
test("the card follows a split question in either order, without crossing a student turn", () => {
  for (const first of ["step", "voice"]) {
    const page = cardPage();
    if (first === "step") page.showCard(CAKE);
    page.say("Una torta se corta en 6 partes iguales.");
    assert.equal(page.statement(), null);
    page.say("Si comes 2, ¿qué fracción comiste?");
    if (first === "voice") page.showCard(CAKE);
    assert.equal(page.statement(), CAKE.statement, first);
  }
  const page = cardPage();
  page.showCard(CAKE);
  page.say("Una torta se corta en 6 partes iguales.");
  page.reply();
  page.say("Si comes 2, ¿qué fracción comiste?");
  assert.equal(page.statement(), null);
});

test("the card distinguishes operators, fractions, decimals and whole numbers", () => {
  for (const [statement, other] of [["8 + 3", "8 − 3"], ["1/2", "12"], ["2 + 3", "12 + 3"], ["1,2", "12"]]) {
    const page = cardPage();
    page.showCard({ ...PIZZA, statement });
    page.say(other);
    assert.equal(page.statement(), null, other);
    page.say("Ahora, " + statement.replaceAll(" ", "") + ".");
    assert.equal(page.statement(), statement);
  }
});

// #646: a worked example can contain the next exercise as a subexpression.
test("an example containing the same numbers is not the next exercise", async () => {
  const page = cardPage();
  page.showCard({ ...PIZZA, statement: "2/5" });
  await page.show(EXAMPLE);
  assert.equal(page.statement(), null);
  assert.deepEqual(page.drawn, [EXAMPLE]);
  page.say("Por ejemplo, 4/10 = 2/5.");
  page.say("Ahora compara 2/5 + 1/5.");
  assert.equal(page.statement(), null);
  page.say("Ahora, 2/5.");
  assert.equal(page.statement(), "2/5");
});

test("repeated wording with a different diagram waits for the new diagram and unlocks its answer", async () => {
  const bar = (numerator: number): Visual => ({ kind: "fraction_bars", fractions: [{ numerator, denominator: 4, labelled: false }] });
  const page = cardPage();
  const card = { ...PIZZA, statement: "¿Qué parte está pintada?", visual: bar(1) };
  page.showCard(card);
  await page.show(bar(1));
  page.say(card.statement);
  page.$("answer-text").value = "1";
  page.showCard({ ...card, visual: bar(3) });
  assert.equal(page.$("answer").hidden, true);
  await page.show(bar(3));
  assert.equal(page.$("answer").hidden, false);
  assert.equal(page.$("answer-text").value, "");
  assert.deepEqual(page.drawn, [bar(1), bar(3)]);
});

test("the engine's next exercise is not on the card until Aule poses it, and then the card shows it whole (D40)", async () => {
  const page = cardPage();
  page.showCard(PIZZA);
  assert.equal(page.statement(), null, "the engine reached it; Aule has not said it");
  await page.show(PIZZA_SHOWN);
  assert.equal(page.statement(), PIZZA.statement);
  assert.equal(page.$("card-title").textContent, PIZZA.title);
  assert.equal(page.$("answer").hidden, false);
  assert.deepEqual(page.drawn, [], "the card's words are not written on the board as well");
});

// AUL-9: keep the question on the board, without a second copy beside the form.
test("a screening question with a form is drawn once above the boxes to answer it", async () => {
  const page = cardPage();
  const screening = { ...PIZZA, mode: "tamizaje", title: "Calentamiento · Pregunta 1 de 5", asks_explanation: true };
  page.showCard(screening);
  page.say(screening.statement);
  assert.equal(page.$("card").hidden, false);
  assert.equal(page.$("card-title").hidden, true);
  assert.equal(page.$("card-statement").hidden, true);
  assert.deepEqual(page.drawn, [{ kind: "exercise", lines: [screening.statement] }]);
  assert.equal(page.$("answer").hidden, false);
  assert.equal(page.$("explanation-line").hidden, false);
  // The engine's next stage brings its exercise back onto the card, whole.
  page.showCard({ ...CAKE, mode: "etapa2" });
  page.say(CAKE.statement);
  assert.equal(page.$("card-title").hidden, false);
  assert.equal(page.$("card-statement").hidden, false);
  assert.equal(page.statement(), CAKE.statement);
});

test("a new exercise brings what scrolls back to its top, and the same one put up again does not (D30)", async () => {
  const page = cardPage();
  page.showCard(PIZZA);
  assert.equal(page.toTheTop.count, 0, "nothing moves for an exercise Aule has not posed");
  await page.show(PIZZA_SHOWN);
  assert.equal(page.toTheTop.count, 1);
  // The engine's next step of the same exercise (its title changed): the student is where they read it.
  page.showCard({ ...PIZZA, title: "Inténtalo otra vez" });
  assert.equal(page.statement(), PIZZA.statement);
  assert.equal(page.toTheTop.count, 1);
  page.showCard(CAKE);
  page.say(CAKE.statement);
  assert.equal(page.toTheTop.count, 2);
});

test("an exercise Aule showed before the page asked the engine is on the card as soon as the engine says it", async () => {
  const page = cardPage();
  await page.show(PIZZA_SHOWN);
  assert.deepEqual(page.drawn, [PIZZA_SHOWN], "with no card, the board shows it");
  page.showCard(PIZZA);
  assert.equal(page.statement(), PIZZA.statement);
  assert.equal(page.$("board").hidden, true, "the card has its words now");
});

test("while the engine's next exercise waits for Aule, the card keeps the one Aule posed, without its answer box", async () => {
  const page = cardPage();
  page.showCard(PIZZA);
  await page.show(PIZZA_SHOWN);
  page.showCard(CAKE);
  assert.equal(page.statement(), PIZZA.statement);
  assert.equal(page.$("answer").hidden, true, "a typed answer would be checked against the engine's next exercise");
  page.say(`¡Muy bien! ${CAKE.statement}`);
  assert.equal(page.statement(), CAKE.statement, "saying it poses it too");
  assert.equal(page.$("answer").hidden, false);
});

test("an exercise Aule shows that is not the card's is drawn next to the card, and the card's own brings the board back", async () => {
  const page = cardPage();
  page.showCard(PIZZA);
  await page.show(PIZZA_SHOWN);
  await page.show(EXAMPLE);
  assert.deepEqual(page.drawn, [EXAMPLE], "the tutor's example is on the board, where it was dropped before");
  assert.equal(page.statement(), PIZZA.statement, "the exercise in hand stays on the card");
  assert.equal(page.$("answer").hidden, false);
  // «¿Me repites?»: the engine says the statement again, with its words for the screen.
  await page.show(PIZZA_SHOWN);
  assert.equal(page.$("board").hidden, true, "the board goes back to the exercise in hand");
  assert.deepEqual(page.drawn, [EXAMPLE], "and the card's words are not written on it");
});

test("the card's drawing poses its exercise, whatever the order of its description's keys", async () => {
  const page = cardPage();
  const bars: Visual = { kind: "fraction_bars", fractions: [{ numerator: 3, denominator: 4, labelled: false }] };
  const card = { ...PIZZA, statement: "¿Qué fracción de la barra está sombreada?", visual: bars };
  page.showCard(card);
  assert.equal(page.statement(), null);
  await page.show({ fractions: [{ labelled: false, denominator: 4, numerator: 3 }], kind: "fraction_bars" });
  assert.equal(page.statement(), card.statement);
  assert.deepEqual(page.drawn, [bars], "the board draws it once, from the card");
});

test("a session carried on after a reload shows the card it is on, and the steps of one exercise never wait again", async () => {
  const page = cardPage();
  page.resumed();
  page.showCard(PIZZA);
  assert.equal(page.statement(), PIZZA.statement, "Aule posed it before the reload");
  page.showCard(CAKE);
  assert.equal(page.statement(), PIZZA.statement, "only the card it was on is taken on trust");
  // A guided example keeps its statement from one step to the next: the new step shows at once.
  const guided = cardPage();
  guided.showCard({ ...CAKE, title: "Paso 1 de 3" });
  guided.say(CAKE.statement);
  guided.showCard({ ...CAKE, title: "Paso 2 de 3" });
  assert.equal(guided.$("card-title").textContent, "Paso 2 de 3");
  guided.showCard(null);
  assert.equal(guided.statement(), null, "no card from the engine, no card on the screen");
});

// Sometimes the board does not follow the tutor to a new exercise by itself (app.ts, refreshBoard).
// "Actualizar pizarra" brings it up to date from what the page holds, and by asking.
test("Actualizar pizarra asks the engine for its step now and puts its exercise on the card, heard posed or not", async () => {
  const page = cardPage();
  page.showCard(PIZZA);
  await page.show(PIZZA_SHOWN);
  // The engine moved on, and Aule posed the next exercise in words the page does not find it in.
  page.showCard(CAKE);
  page.say("Vamos con otra de fracciones.");
  assert.equal(page.statement(), PIZZA.statement, "the board stays on the exercise before");
  page.next(CAKE);
  const reload = async () => ({ ...await page.reload() });
  assert.deepEqual(await reload(), { note: "board reload; engine; reviewing no; card waited yes", found: "sent" });
  assert.deepEqual(page.asked, ["s1"]);
  assert.equal(page.statement(), CAKE.statement);
  assert.equal(page.$("answer").hidden, false, "with its answer box, checked against the exercise shown");
  // With nothing waiting, the card stays as it is, a half-written answer too.
  page.$("answer-text").value = "1/3";
  assert.deepEqual(await reload(), { note: "board reload; engine; reviewing no; card waited no", found: "current" });
  assert.equal(page.statement(), CAKE.statement);
  assert.equal(page.$("answer-text").value, "1/3");
  // The platform does not answer: the card stays, and the child is told to try again.
  page.next(null, true);
  assert.deepEqual(await reload(), { note: "board reload; engine; reviewing no; step failed", found: "unavailable" });
  assert.equal(page.statement(), CAKE.statement);
  assert.deepEqual(page.drawn, [], "no drawing is made up for the card");
  assert.deepEqual(page.askedTutor, [], "the engine's exercise is the platform's to give");
});

test("Actualizar pizarra leaves a step being gone over for the newest drawing, draws the newest again otherwise, and then asks the tutor", async () => {
  const page = cardPage();
  page.tutorSession();
  page.review();
  // A tutor that does not know the call: as before there was one, and nothing to tell the child.
  const reload = async () => ({ ...await page.reload() });
  assert.deepEqual(await reload(), { note: "board reload; tutor; reviewing yes; answer none", found: null });
  assert.equal(page.followed.count, 1, "as Volver al directo does");
  assert.deepEqual(page.redrawn, []);
  page.live(EXAMPLE);
  page.tutorAnswers("current");
  assert.deepEqual(await reload(), { note: "board reload; tutor; reviewing no; answer current", found: "current" });
  assert.deepEqual(page.askedTutor, ["the last", "the last"]);
  assert.deepEqual(page.redrawn, [EXAMPLE]);
  assert.equal(page.followed.count, 1);
  // A session the engine does not run has no step to ask for.
  assert.deepEqual(page.asked, []);
});

test("the landscape follows the activity, stays through pauses and returns to the mountains for correction", () => {
  const card = { dataset: {} as { landscape?: string } };
  const show = runInNewContext(`${source("showLandscape")}\nshowLandscape`, { $: () => card });
  for (const [stage, scene] of [
    ["rapport", "dawn"], ["t1", "forest"], ["ready", "forest"], ["t2", "river"], ["finished", "river"],
    ["etapa1:2:teoria", undefined], ["tamizaje:3", "river"], ["etapa2:3:1", undefined],
    ["simulacion:1", "night"], ["pausa", "night"], ["simulacion:2", "night"], ["correccion:1", undefined],
  ]) {
    show(stage);
    assert.equal(card.dataset.landscape, scene, stage);
  }
});

// Regression: #672. Neither a late poll nor a closed step may bring back a stale exercise.
test("a look at the step that arrives after a later one is not shown: the card never steps back", async () => {
  // Every look the page was given, by the card's title, and each request for the step still open.
  const shown: (string | null)[] = [];
  const asked: ((step: { card: typeof PIZZA | null; stage?: string } | null) => void)[] = [];
  const avatar = { dataset: {} as { landscape?: string } };
  const showStep = runInNewContext(
    `let sessionId = "s1", stepAsked = 0, stepShown = 0, firstMeeting = false, engineBoard = true;
    const FIRST_MEETING = new Set();
    const engineCall = () => new Promise((resolve) => asked.push(resolve));
    function showRoute() {}
    function restoreChoices() {}
    function stopSteps() { shown.push("stopped"); }
    const tutorGone = { check() { shown.push("platform asked"); } };
    function showCard(card) { shown.push(card?.title ?? null); }
    ${source("showLandscape")}
    ${source("showStep")}
    showStep`,
    { shown, asked, $: () => avatar },
  );
  // A poll asked for while PIZZA is on the card, still on its way when the answer typed on the
  // card comes back with the next exercise.
  const late = showStep("s1");
  await showStep("s1", { card: CAKE, stage: "simulacion:1" });
  assert.deepEqual(shown, [CAKE.title]);
  asked.shift()!({ card: PIZZA, stage: "tamizaje:2" });
  await late;
  assert.equal(avatar.dataset.landscape, "night");
  assert.deepEqual(shown, [CAKE.title], "the exercise already answered does not come back");
  // The looks that follow are shown as before, the end of the engine's session too.
  const next = showStep("s1");
  asked.shift()!({ card: null });
  await next;
  await showStep("s1", { closed: true, card: PIZZA });
  assert.deepEqual(shown, [CAKE.title, null, null]);
  const over = showStep("s1");
  asked.shift()!(null);
  await over;
  // The engine's session is over: the platform is asked whether the session ended, and why.
  assert.deepEqual(shown, [CAKE.title, null, null, "stopped", "platform asked"]);
  // And a look of another session, as always, is not.
  await showStep("s0", { card: PIZZA });
  assert.deepEqual(shown, [CAKE.title, null, null, "stopped", "platform asked"]);
});

test("Aule's lines, and only Aule's, reach the card", async () => {
  const posed: string[] = [];
  const mic = new Map([["mic", { trackSid: "mic" }]]);
  const page = {
    room: {
      localParticipant: { identity: "student", trackPublications: mic },
      remoteParticipants: new Map([["teacher", { trackPublications: new Map([["voice", { trackSid: "voice" }]]) }]]),
    },
    document: { createElement: () => ({ dataset: {} }) },
    $: () => ({ append() {} }), lines: new Map(), heldLines: [], manualTurns: false,
    boardQuestion: null, answeredChatOffer: null,
    closeChoices() {}, followTranscript() {}, writeOnce() {}, sessionLanguage: () => "es", words() {},
    aulePosed: (what: string) => posed.push(what),
    notices: cardNotices(),
    boardHistory: { steps: [], narrate() {} },
  };
  const plainSource = app.match(/\nconst plain = [^\n]*;/)?.[0];
  assert.ok(plainSource, "plain");
  const transcribe = runInNewContext(`${spacedSource}\n${plainSource}\n${source("nextTutorQuestion")}\n${source("onTranscription")}\nonTranscription`, page);
  const say = (identity: string, sid: string, text: string) =>
    transcribe(
      { info: { id: `${identity}:${text}`, attributes: { "lk.transcribed_track_id": sid } }, async *[Symbol.asyncIterator]() { yield text; } },
      { identity },
      (id: string) => id === "teacher",
    );
  await say("teacher", "voice", "¿Cuánto es 3/4?");
  assert.deepEqual(posed, ["voice:cuánto es 3 / 4"]);
  await say("student", "mic", "Tres cuartos");
  await say("teacher", "mic", "Tres cuartos, transcrito del micrófono del alumno");
  assert.deepEqual(posed, ["voice:cuánto es 3 / 4"], "the student's own words never pose an exercise");
});

test("following a session's steps trusts the card on screen only for a session carried on after a reload", () => {
  for (const resumed of [false, true, undefined]) {
    const page = { trustCard: true, stepTimer: null, STEP_POLL_MS: 3000, stopped: 0 };
    const followSteps = runInNewContext(
      `function stopSteps() { stopped += 1; trustCard = false; }
      const showStep = () => Promise.resolve();
      let stepOnCue;
      const setTimeout = () => 7;
      function clearTimeout() {}
      ${source("followSteps")}
      followSteps`,
      page,
    );
    followSteps("s1", resumed);
    assert.equal(page.stopped, 1, "what the last session followed stops first");
    assert.equal(page.trustCard, resumed === true);
  }
});

// #662: quick reads triggered by a burst of cues must not overlap or revive a stopped session.
test("step reads coalesce tutor cues, keep a periodic fallback and stop on leave", async () => {
  const reads: (() => void)[] = [];
  const timers = new Map<number, () => void>();
  const avatar = { dataset: {} as { landscape?: string } };
  const page = {
    presentCard: (card: unknown) => assert.equal(card, null),
    showStep: () => new Promise<void>(resolve => reads.push(resolve)),
    STEP_POLL_MS: 3000,
    setTimeout: (ask: () => void, ms: number) => { timers.set(ms, ask); return ms; },
    clearTimeout: (ms: number) => timers.delete(ms),
    $: (id: string) => id === "avatar-card" ? avatar : { hidden: false },
  };
  const control = runInNewContext(`
    let stepOnCue, stepTimer, stepAsked = 0, stepShown = 0;
    ${source("stopSteps")}
    ${source("followSteps")}
    followSteps("s1");
    ({ cue: () => stepOnCue?.(), stop: stopSteps })
  `, page);
  control.cue();
  control.cue();
  assert.equal(reads.length, 1);
  assert.equal(timers.size, 0);
  reads.shift()!();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual([...timers.keys()], [200]);
  timers.get(200)!();
  reads.shift()!();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual([...timers.keys()], [3000]);
  control.cue();
  control.cue();
  assert.deepEqual([...timers.keys()], [200]);
  timers.get(200)!();
  avatar.dataset.landscape = "night";
  control.stop();
  assert.equal(avatar.dataset.landscape, undefined);
  reads.shift()!();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(timers.size, 0);
  assert.equal(reads.length, 0);
});
