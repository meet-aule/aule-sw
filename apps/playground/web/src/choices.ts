// Answers the student can tap under Aule's question (contracts/choices,
// FIGMA.md D44). The tutor sends them on their own topic once it has said the
// question, and the page draws them as buttons under that line, in the
// conversation. Tapping one is the student's turn: its words go to the tutor as
// typed words do (`send`), so they pass its input gates like anything typed.
// Where several may be marked, «Listo» sends them as one turn, joined by
// commas, in the order they were offered. Once answered, or once the
// conversation has moved on, the buttons cannot be pressed: the page takes them
// out of the conversation, and on the board they stay to be read (app.js).
// In the conversation each is a tile with a colour and a shape by its place
// (D82); the style sheet draws them, from what `layoutOf` reckons of their words.
// The option that skips the question (`skip`) is not an answer: it comes after
// them, as quiet words.
// Nothing here reaches the network by itself, and nothing is kept.

import type { Visual } from "./board-types.ts";
import { wordsIn } from "./i18n.ts";
import { textWidth } from "./visuals/design.ts";

/** `skip` is the place in `options` of the one that skips the question, where one does. */
export type Choices = { options: string[]; multiple: boolean; skip?: number };

export const TOPIC = "aule.choices";

// The contract's limits: what is outside them is not drawn.
const MOST = 4;
const LONGEST = 40;

/** The choices in what the tutor sent, or null when they are not choices a screen can offer. */
export function choicesOf(value: unknown): Choices | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  if (Object.keys(value).some((key) => key !== "options" && key !== "multiple" && key !== "skip")) return null;
  const options: unknown = "options" in value ? value.options : undefined;
  const multiple = "multiple" in value && value.multiple !== undefined ? value.multiple : false;
  const skip: unknown = "skip" in value ? value.skip : undefined;
  if (!Array.isArray(options) || options.length < 1 || options.length > MOST || typeof multiple !== "boolean") return null;
  const fits = (option: unknown): option is string => typeof option === "string" && option.trim() !== "" && [...option].length <= LONGEST;
  if (!options.every(fits) || new Set(options).size !== options.length) return null;
  if (skip === undefined) return { options: [...options], multiple };
  // The one that skips is one of the options, by its place: anything else is not an offer.
  if (typeof skip !== "number" || !Number.isInteger(skip) || skip < 0 || skip >= options.length) return null;
  return { options: [...options], multiple, skip };
}

/**
 * What tells one set of choices from another: the same options offered the same way. Which of
 * them skips the question does not make it another question.
 */
export const keyOf = (choices: Choices | null | undefined) => (choices ? JSON.stringify([choices.options, choices.multiple]) : "");

/** Older tutors can prefix a complete, ordered list with "Option A:", "Opción 1:" or "A)". */
function labelledTail(lines: string[]) {
  const marked = lines.map(line => /^(?:(?:opci[oó]n|option)\s+([a-d1-4])\s*[:.)]|([a-d])\))\s*(.+)$/iu.exec(line.trim()));
  const first = marked.findIndex(match => match && ["1", "A"].includes((match[1] ?? match[2]).toUpperCase()));
  if (first < 0) return null;
  const sequence = marked[first]?.[1] === "1" ? "1234" : "ABCD";
  const labels = marked.slice(first).map((match, i) =>
    match && (match[1] ?? match[2]).toUpperCase() === sequence[i] ? match[3].trim() : null);
  return labels.length >= 2 && labels.every((label): label is string => Boolean(label)) ? { first, labels } : null;
}

/** The same board and chat offer can differ only in how their alternatives are numbered. */
export function boardOfferKey(choices: Choices | null | undefined) {
  if (!choices) return "";
  const tail = labelledTail(choices.options);
  return keyOf(tail?.first === 0 ? { ...choices, options: tail.labels } : choices);
}

/**
 * Interactive exercise choices, including older boards that explicitly
 * labelled their last lines; «None of the above» last, in `language`, when
 * the exercise offers it.
 */
export function exerciseChoices(visual: Visual | null | undefined, language?: string) {
  if (visual?.kind !== "exercise" || !Array.isArray(visual.lines)) return null;
  const { lines } = visual;
  const labelled = labelledTail(lines)?.labels;
  const offered = visual.options && visual.noneOfTheAbove
    ? [...visual.options, wordsIn(language, "session.answer_none_above")]
    : visual.options;
  const choices = choicesOf({ options: offered ?? labelled });
  if (!choices || choices.options.length < 2) return null;
  // A newer tutor may keep the labels in its lines as well as declaring its options.
  const repeated = labelled?.length === choices.options.length && labelled.every((label, i) => label === choices.options[i]);
  const tail = lines.slice(-choices.options.length);
  const unlabelled = tail.length === choices.options.length && tail.every((line, i) => line.trim() === choices.options[i]);
  return { choices, lines: repeated || unlabelled ? lines.slice(0, -choices.options.length) : lines };
}

/**
 * Whether the answers to tap that the engine's step carries are drawn from it.
 * The tutor sends them once it has said its question, but a page that was
 * reloaded, or that missed that message, has none. They are drawn when the
 * same question has waited for two looks at the step (`looks`), Aule is
 * listening (`state`), nothing to tap is showing, and they were not already
 * drawn on this page (`drawn`): a question answered a moment ago still shows
 * in the step until the engine has heard the answer.
 */
export function restores({ key, looks, showing, drawn, state }: { key: string; looks: number; showing: boolean; drawn: string; state: string | undefined }) {
  return key !== "" && looks >= 2 && !showing && key !== drawn && state === "listening";
}

/** The turn a selection sends: what was marked, in the order it was offered, joined by commas. */
export function turnOf(options: string[], marked: ReadonlySet<string>) {
  return options.filter((option) => marked.has(option)).join(", ");
}

// What the conversation's tiles need to know of their words (LiveSession.module.css, FIGMA.md
// D82), which a style sheet cannot read: an answer is long past this many letters, and a narrow
// column then lists the answers one under another.
const LONG = 14;

// How wide the page's font draws a word in a tile, in hundredths of an em, and never under it.
// Each character by the board's table of widths (textWidth in visuals/design.ts: Source Serif 4,
// the widest of its weights, and one em for what it does not list) and a hundredth of an em
// more: that table is rounded to the nearest hundredth, half of one under at most, and the other
// half is for what one browser's drawing of the font differs from another's. And what the font
// sets a few pairs further apart than the two characters by themselves, for each character such
// a pair needs: an f before a capital, a closing sign or a raised number (under a tenth of an
// em), and a j after an opening sign, a stop, a g or a q (under half a tenth). Measured in
// Chromium at the tiles' weight, 600, from the font the page serves: every character of the
// font's Latin, and every pair of the ones the table lists.
const MARGIN = 1;
const APART = new Map([["f", 10], ["j", 4], ["J", 4]]);
const widthOf = (word: string) =>
  [...word].reduce((sum, character) => sum + Math.round(textWidth(character, 1) * 100) + MARGIN + (APART.get(character) ?? 0), 0);

// Where a line can end inside an answer: at a space that is not one of the kind that holds its
// neighbours together (as between the thousands of a number), and after a hyphen between two
// letters. Where it is not sure that one can, the word is reckoned whole.
const BREAK = /(?:(?![\u00a0\u2007\u202f\ufeff])\s)+/u;
const HYPHEN = /(\p{L})-(?=\p{L})/gu;

/**
 * How `labels` are laid out as tiles: `word`, how wide their widest word is drawn, in ems, which
 * a tile never breaks where half the column can hold it, and `long`, whether one of them is more
 * than a few words. Reckoned from the letters, never measured on the page: nothing is laid out to
 * find it, and the style sheet, which knows the column's width, decides.
 */
export function layoutOf(labels: readonly string[]) {
  const words = labels.flatMap((label) => label.replace(HYPHEN, "$1- ").split(BREAK));
  return { word: Math.max(0, ...words.map(widthOf)) / 100, long: labels.some((label) => [...label.trim()].length > LONG) };
}

// Each list of several says how it works in a line of its own, which its group names.
let notes = 0;

/**
 * The buttons for `choices`, as an item of the conversation (`item`), and
 * `close` for when the conversation moves on. `send(text)` sends the student's
 * turn and resolves true once it has gone: from the tap until then the buttons
 * cannot be pressed, and if it did not go they can be again. `say(key)` gives
 * the page's words (first-steps.js) in the session's `language`.
 */
export function choicesItem(document: Document, choices: Choices, { language, say, send }: {
  language: string; say: (key: string) => string; send: (text: string) => Promise<boolean>;
}) {
  const item = document.createElement("li");
  item.className = "choices";
  item.lang = language;
  const group = document.createElement("div");
  group.className = "choices-options";
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", say("choices_label"));
  const marked = new Set<string>();
  // "open", "sending" while a tap is on its way, then "closed".
  let state = "open";
  let done: HTMLButtonElement | null = null;

  let labels = choices.options;
  // The option that skips the question is not an answer: never one of several to mark, and one
  // tap sends its words alone.
  const skips = (i: number) => i === choices.skip;
  const marks = (i: number) => choices.multiple && !skips(i);
  const buttons = labels.map((option, i) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = skips(i) ? "choice-option choice-skip" : "choice-option";
    button.textContent = option;
    if (marks(i)) button.setAttribute("aria-pressed", "false");
    button.addEventListener("click", () => (marks(i) ? toggle(option, button) : answer(new Set([labels[i]]))));
    return button;
  });
  // The answers in the order offered, and after them the one that skips: in the place an odd
  // number of answers leaves free beside the last, or under an even number, in a row of its own
  // (D82). The style sheet lays the answers out from their own words alone.
  const answers = buttons.filter((_, i) => !skips(i));
  const skip = choices.skip === undefined ? null : buttons[choices.skip];
  const beside = answers.length % 2 === 1;
  group.append(...answers, ...(skip && beside ? [skip] : []));
  const fit = () => {
    const { word, long } = layoutOf(labels.filter((_, i) => !skips(i)));
    group.style.setProperty("--tile-word", String(word));
    group.toggleAttribute("data-long", long);
  };
  fit();

  if (choices.multiple) {
    const note = document.createElement("p");
    note.className = "choices-note";
    note.id = `choices-note-${++notes}`;
    note.textContent = say("choices_several");
    group.setAttribute("aria-describedby", note.id);
    // Botón/Negro «Listo», as the camera's: it sends what is marked, once something is.
    done = document.createElement("button");
    done.type = "button";
    done.className = "ink-button send choices-done";
    done.textContent = say("choices_done");
    done.disabled = true;
    done.addEventListener("click", () => answer(marked));
    item.append(note, group, done);
  } else {
    item.append(group);
  }
  if (skip && !beside) group.after(skip);

  function toggle(option: string, button: HTMLButtonElement) {
    if (state !== "open") return;
    if (marked.has(option)) marked.delete(option);
    else marked.add(option);
    button.setAttribute("aria-pressed", String(marked.has(option)));
    if (done) done.disabled = marked.size === 0;
  }

  function lock() {
    for (const button of buttons) button.disabled = true;
    if (done) done.disabled = true;
  }

  async function answer(chosen: ReadonlySet<string>) {
    if (state !== "open" || chosen.size === 0) return;
    state = "sending";
    lock();
    // What was chosen stays marked, as a tile of SE00 does.
    buttons.forEach((button, i) => button.setAttribute("aria-pressed", String(chosen.has(labels[i]))));
    const sent = await send(turnOf(labels, chosen));
    if (sent || state !== "sending") {
      state = "closed";
      return;
    }
    // It did not go: the buttons can be pressed again, as they were.
    state = "open";
    buttons.forEach((button, i) => {
      button.disabled = false;
      if (marks(i)) button.setAttribute("aria-pressed", String(marked.has(choices.options[i])));
      else button.removeAttribute("aria-pressed");
    });
    if (done) done.disabled = marked.size === 0;
  }

  return {
    item,
    key: keyOf(choices),
    boardKey: boardOfferKey(choices),
    /** Moving a matching single-choice offer onto its board uses the board's exact wording. */
    useBoardLabels(options: string[]) {
      labels = options;
      buttons.forEach((button, i) => { button.textContent = options[i]; });
      fit();
    },
    /** Whether a tap can still answer. */
    get open() {
      return state === "open";
    },
    get closed() {
      return state === "closed";
    },
    /** The conversation moved on: the buttons cannot be pressed. */
    close() {
      state = "closed";
      lock();
    },
  };
}
