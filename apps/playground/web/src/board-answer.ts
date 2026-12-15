// How a student answers on the board (contracts/board/answer.v1.schema.json).
// A drawing the tutor sent with `respond` (and never its `answer`, which the
// tutor keeps) gets a widget of its kind and mode (widgets/index.ts): it adds
// its own layer to the board, works by pointer and by keyboard, and keeps the
// state. The controller here gives every widget the same «Listo», sends the
// answer with the tutor's RPC `board_answer`, and puts it in every board view
// (board.ts), so the tutor can read it at any turn: «ya lo puse», said aloud,
// works as well as the button. The tutor judges it in code; nothing here knows
// what is right. On the device, and in the team's ink preview, nothing here is
// drawn: the child answers by voice.

import { exerciseChoices } from "./choices.ts";
import { statementOf } from "./visuals/blanks.ts";
import { WIDGETS } from "./widgets/index.ts";

import type { Visual } from "./board-types.ts";

export const RPC = "board_answer";

export type AnswerState = Record<string, unknown>;

/** The contract's envelope: what the student has answered on the drawing put up at `revision`. */
export type AnswerEnvelope = { revision: string; kind: string; mode: string; state: AnswerState; submitted: boolean };

/**
 * What the tutor answers to `board_answer`: whether it took it, and whether the
 * drawing still takes another; with what its family lets the page show of an
 * answer it took (Perseus's review): `rationales`, why each option of an
 * exercise is right or not, once it was answered right. They are the tutor's
 * words, read by its gate on what it says when the drawing was shown.
 */
export type AnswerReply = {
  accepted: boolean;
  open: boolean;
  reason?: "malformed" | "stale" | "closed";
  rationales?: string[];
};

const REASONS = ["malformed", "stale", "closed"];

/** The tutor's reply to `board_answer` as this page takes it, or null when it is not one. */
export function replyOf(raw: string): AnswerReply | null {
  let reply: unknown;
  try {
    reply = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!reply || typeof reply !== "object" || Array.isArray(reply)) return null;
  const { accepted, open, reason, rationales } = reply as Record<string, unknown>;
  if (typeof accepted !== "boolean" || typeof open !== "boolean") return null;
  const taken: AnswerReply = { accepted, open };
  if (typeof reason === "string" && REASONS.includes(reason)) taken.reason = reason as AnswerReply["reason"];
  if (Array.isArray(rationales) && rationales.length <= 4 && rationales.every((line) => typeof line === "string")) {
    taken.rationales = rationales;
  }
  return taken;
}

/** What a widget is given when it attaches to a drawing. */
export interface AnswerHost {
  /** The drawing as the tutor sent it: its kind's fields and `respond`, never `answer`. */
  visual: Visual;
  /** The board's drawing on the page, when it is an SVG: the widget adds its own layer to it. */
  svg: SVGSVGElement | null;
  /** Where a widget puts controls of its own. The controller's «Listo» is under it: in a session, in the figure's own row. */
  panel: HTMLElement;
  /** The state to start from: null for a drawing just put up, the student's own when the board is drawn again. */
  state: AnswerState | null;
  /** The session's language, and the page's words in it (words/, "group.name"). */
  language: string;
  say: (key: string, values?: Record<string, string | number>) => string;
  /** Call after every change the student makes: the controller reads `state()` again. */
  changed: () => void;
  /** The student asked to send what they have (Enter): the same as tapping «Listo». */
  submit: () => void;
}

/** One kind and mode of answer on the board: a file of widgets/ and a line of its index. */
export interface AnswerWidget {
  /** The contract's `state` for what the student has done, or null before they have done anything. */
  state(): AnswerState | null;
  /** While an answer is on its way, and once it was found right, nothing can be changed. */
  lock(locked: boolean): void;
  /** Takes its layer and its listeners off the page. */
  destroy(): void;
  /** Shows what the tutor's reply to an answer it took lets the page show, if the family has any. */
  review?(reply: AnswerReply): void;
}

export type MountWidget = (host: AnswerHost) => AnswerWidget;

/** The families this page takes, as the board says in its acknowledgement («number_line.point»). */
export const TAKES: readonly string[] = Object.freeze(Object.keys(WIDGETS));

/** The family a drawing asks for, when this page takes it; null for a drawing to answer by voice. */
export function familyOf(visual: Visual | null | undefined) {
  const respond = visual && "respond" in visual ? visual.respond : undefined;
  const name = visual && typeof respond?.mode === "string" ? `${visual.kind}.${respond.mode}` : "";
  return Object.prototype.hasOwnProperty.call(WIDGETS, name) ? name : null;
}

type Phase = "open" | "sending" | "closed";

/**
 * The answer to one drawing, from the moment it is put up until another
 * replaces it. It lives on while the board shows something else (a step of
 * its history): `attach` puts the widget on the drawing each time the drawing
 * is shown, `detach` takes it off and keeps the state. `revision` gives the
 * board revision the drawing went up with: the tutor takes an answer only for
 * the drawing it put up. `send` calls the tutor and resolves to its reply, or
 * null when the call did not go through, and the student can send again.
 */
export class BoardAnswer {
  readonly family: string;
  readonly visual: Visual;
  readonly #language: string;
  readonly #say: AnswerHost["say"];
  readonly #revision: () => string;
  readonly #send: (answer: AnswerEnvelope) => Promise<AnswerReply | null>;
  readonly #changed: () => void;
  #widget: AnswerWidget | null = null;
  #controls: { done: HTMLButtonElement; note: HTMLElement; page: HTMLElement } | null = null;
  #kept: AnswerState | null = null;
  #phase: Phase = "open";
  // The state the tutor last took with «Listo»: unchanged since, it is still the one sent.
  #sent: string | null = null;
  #note = "";
  // The last reply that took an answer, shown again when the drawing is.
  #reviewed: AnswerReply | null = null;

  constructor(family: string, { visual, language, say, revision, send, changed = () => {} }: {
    visual: Visual;
    language: string;
    say: AnswerHost["say"];
    revision: () => string;
    send: (answer: AnswerEnvelope) => Promise<AnswerReply | null>;
    changed?: () => void;
  }) {
    if (!Object.prototype.hasOwnProperty.call(WIDGETS, family)) throw new Error(`no widget for ${family}`);
    this.family = family;
    this.visual = visual;
    this.#language = language;
    this.#say = say;
    this.#revision = revision;
    this.#send = send;
    this.#changed = changed;
  }

  /** Puts the widget on the drawing as it is now on the page, with the student's state. */
  attach(svg: SVGSVGElement | null, panel: HTMLElement) {
    this.detach();
    const document = panel.ownerDocument;
    const done = document.createElement("button");
    done.type = "button";
    // Botón/Negro «Listo», as the camera's and the choices'.
    done.className = "ink-button send board-answer-done";
    // Its own width, centred, in the question card's grid too.
    done.style.justifySelf = "center";
    done.textContent = this.#say("session.answer_done");
    done.lang = this.#language;
    done.addEventListener("click", () => void this.submit());
    const note = document.createElement("p");
    note.className = "board-answer-note";
    note.setAttribute("role", "status");
    this.#widget = WIDGETS[this.family]({
      visual: this.visual, svg, panel, state: this.#kept, language: this.#language, say: this.#say,
      changed: () => this.#update(),
      submit: () => void this.submit(),
    });
    // In a session the figure gives «Listo» a row below the scrolling drawing and its controls, and
    // what a send that failed has to say stands over it: at the panel's end it was under the keys,
    // out of sight, and «Listo» seemed to do nothing. A standalone widget has just its own panel.
    (panel.closest("figure") ?? panel).append(note, done);
    // While a widget is on the board, the page says so: on a phone the board then takes the room the
    // conversation can give, as it does for the camera (Whiteboard.module.css). An attribute, not
    // :has(), which Safari 15.0 to 15.3 lack.
    const page = document.documentElement;
    page.toggleAttribute("data-answering", true);
    this.#controls = { done, note, page };
    this.#widget.lock(this.#phase !== "open");
    if (this.#reviewed) this.#widget.review?.(this.#reviewed);
    this.#update(false);
  }

  /** Takes the widget off the page and keeps what the student did. */
  detach() {
    if (this.#widget) this.#kept = this.#widget.state();
    this.#widget?.destroy();
    this.#widget = null;
    this.#controls?.done.remove();
    this.#controls?.note.remove();
    this.#controls?.page.removeAttribute("data-answering");
    this.#controls = null;
  }

  get attached() {
    return this.#widget !== null;
  }

  get closed() {
    return this.#phase === "closed";
  }

  /** What the student has answered, as the board view carries it; null before they have done anything. */
  response(): AnswerEnvelope | null {
    const state = this.#widget ? this.#widget.state() : this.#kept;
    if (!state) return null;
    const [kind, mode] = this.family.split(".");
    return { revision: this.#revision(), kind, mode, state, submitted: this.#sent === JSON.stringify(state) };
  }

  /** «Listo»: sends what the student has, once there is something and nothing is on its way. */
  async submit() {
    const answer = this.response();
    if (this.#phase !== "open" || !answer || answer.submitted) return false;
    this.#phase = "sending";
    this.#widget?.lock(true);
    this.#note = "";
    this.#update(false);
    const reply = await this.#send({ ...answer, submitted: true }).catch(() => null);
    if (this.#phase !== "sending") return false;
    if (reply?.accepted) {
      this.#sent = JSON.stringify(answer.state);
      this.#reviewed = reply;
      this.#widget?.review?.(reply);
    }
    // Right, or the drawing takes no more: it stays as it is, to be read.
    this.#phase = reply && !reply.open ? "closed" : "open";
    this.#widget?.lock(this.#phase !== "open");
    if (!reply || (!reply.accepted && reply.reason !== "closed")) this.#note = this.#say("session.answer_again");
    this.#update(false);
    return Boolean(reply?.accepted);
  }

  /** The tutor did not take what it read of this drawing at `revision`: the student can send it again. */
  refused(revision: string) {
    if (revision !== this.#revision() || this.#phase === "closed") return;
    this.#sent = null;
    this.#update(false);
  }

  /** The drawing was replaced: nothing more is sent for it. */
  destroy() {
    this.#phase = "closed";
    this.detach();
  }

  #update(changed = true) {
    const answer = this.response();
    if (changed) this.#note = "";
    if (this.#controls) {
      this.#controls.done.disabled = this.#phase !== "open" || !answer || answer.submitted;
      this.#controls.note.textContent = this.#note;
      this.#controls.note.hidden = !this.#note;
    }
    if (changed) this.#changed();
  }
}

/**
 * The answer to the drawing up, for a session: `drawn` with each drawing the
 * board puts up, `shown` each time the page draws a frame (the live drawing,
 * or a step of the history, which takes no answer), `response` for the board
 * view. `enabled` says whether this board takes answers: not one the session
 * engine runs. `interactive` says whether widgets are drawn now: not in the
 * team's ink preview of the device, which has nothing to answer on.
 */
type SessionOptions = {
  enabled: () => boolean;
  interactive: () => boolean;
  language: () => string;
  say: AnswerHost["say"];
  revision: () => string;
  send: (answer: AnswerEnvelope) => Promise<AnswerReply | null>;
};

export class BoardAnswers {
  #current: BoardAnswer | null = null;
  #drawn = "";
  readonly #options: SessionOptions;

  constructor(options: SessionOptions) {
    this.#options = options;
  }

  get current() {
    return this.#current;
  }

  /** A new drawing went up: its answer, when it takes one this page takes. */
  drawn(visual: Visual | null) {
    this.#current?.destroy();
    this.#current = null;
    this.#drawn = visual ? JSON.stringify(visual) : "";
    const family = familyOf(visual);
    if (!visual || !family || !this.#options.enabled()) return;
    const { language, say, revision, send } = this.#options;
    this.#current = new BoardAnswer(family, { visual, language: language(), say, revision, send });
  }

  /**
   * The board drew `visual` in `element` (#board-drawing). The live drawing
   * gets its widget: over the SVG, with its controls in a caption under it;
   * an exercise as the card the board shows a question with options in
   * (.board-question), its options the widget's. Any other frame has none.
   */
  shown(element: HTMLElement, visual: Visual, live: boolean) {
    const answer = this.#current;
    if (!answer) return;
    if (!live || !this.#options.interactive() || JSON.stringify(visual) !== this.#drawn) return answer.detach();
    const first = !answer.attached;
    const document = element.ownerDocument;
    const language = this.#options.language();
    if (visual.kind === "exercise") {
      const card = document.createElement("section");
      card.className = "board-question";
      card.lang = language;
      if (visual.title) {
        const heading = document.createElement("h3");
        heading.textContent = visual.title;
        card.append(heading);
      }
      for (const line of exerciseChoices(visual)?.lines ?? visual.lines) {
        const prompt = document.createElement("p");
        // Its words as text, and any gap a place its widget fills (visuals/blanks.ts).
        prompt.append(...statementOf(document, line, visual, language));
        card.append(prompt);
      }
      element.replaceChildren(card);
      answer.attach(null, card);
    } else {
      const svg = element.querySelector("svg");
      const panel = document.createElement("figcaption");
      panel.className = "board-answer";
      panel.lang = language;
      element.append(panel);
      answer.attach(svg, panel);
    }
    // Each new exercise starts at its prompt. The drawing becomes a scroll box on attachment.
    if (first) element.scrollTop = 0;
  }

  response() {
    return this.#current?.response() ?? null;
  }

  refused(revision: string) {
    this.#current?.refused(revision);
  }
}
