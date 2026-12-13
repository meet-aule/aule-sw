// A synthetic drawing with the same answer controller and schema as the page.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { BoardAnswers, type AnswerEnvelope, type AnswerReply } from "../../web/src/board-answer.ts";
import type { Visual } from "../../web/src/board-types.ts";
import { wordsIn } from "../../web/src/i18n.ts";
import { renderVisual } from "../../web/src/visuals.ts";
import { testWindow } from "./dom.ts";

// The contract's own validator, from the workspace's contracts package: no new dependency.
const contracts = new URL("../../../../contracts/", import.meta.url);
const Ajv2020 = createRequire(new URL("package.json", contracts))("ajv/dist/2020.js").default;
export const schema: { oneOf: { $ref: string }[] } = JSON.parse(readFileSync(new URL("board/answer.v1.schema.json", contracts), "utf8"));
const validate = new Ajv2020({ allErrors: true, strict: true }).compile(schema);

export function example<T extends Visual>(name: string): T {
  const path = new URL(`board/answers/${name}.json`, contracts);
  const { answer, rationales, ...visual } = JSON.parse(readFileSync(path, "utf8")).visual;
  return visual;
}

export const REVISION = "6f1c2a4e-8b3d-4c5a-9e7f-0a1b2c3d4e5f";

export function valid(answer: unknown): AnswerEnvelope {
  assert.ok(validate(answer), JSON.stringify([answer, validate.errors]));
  return answer as AnswerEnvelope;
}

/** A board on a page of its own, as app.ts puts it up: the drawing, then its widget. */
export function answerPage(visual: Visual, { replies = [], language = "es", interactive = () => true }: {
  replies?: (AnswerReply | null)[];
  language?: string;
  interactive?: () => boolean;
} = {}) {
  const window = testWindow();
  const { document } = window;
  const element = document.createElement("div");
  element.id = "board-drawing";
  document.body.append(element);
  const sent: AnswerEnvelope[] = [];
  let revision = REVISION;
  const answers = new BoardAnswers({
    enabled: () => true,
    interactive,
    language: () => language,
    say: (key, values) => wordsIn(language, key, values),
    revision: () => revision,
    send: async (answer) => {
      sent.push(valid(answer));
      return replies.length ? replies.shift()! : { accepted: true, open: true };
    },
  });
  answers.drawn(visual);
  const draw = (live = true) => {
    element.innerHTML = renderVisual(visual, undefined, language);
    answers.shown(element, visual, live);
  };
  draw();
  const key = (target: Element | null, name: string) => {
    assert.ok(target);
    const event = new window.KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true });
    target.dispatchEvent(event);
    return event;
  };
  return {
    window, document, element, answers, sent, draw, key,
    setRevision: (next: string) => { revision = next; },
    done: () => element.querySelector<HTMLButtonElement>(".board-answer-done"),
    note: () => element.querySelector<HTMLElement>(".board-answer-note"),
    layer: () => element.querySelector(".board-answer-line"),
    options: () => [...element.querySelectorAll<HTMLButtonElement>(".choice-option")],
    state: () => answers.response()?.state ?? null,
  };
}
