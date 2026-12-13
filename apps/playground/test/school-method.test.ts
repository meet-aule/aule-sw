// How the student's school teaches, in Configurar (AUL-19, FIGMA.md D54): the list
// students.js builds for each subject the platform has methods for, its label and
// its help in both languages, what is chosen at first and what is saved. The
// methods here are invented. test/browser/school-method.spec.ts runs it in browsers.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

import { wordsIn } from "../web/src/i18n.ts";
import { functionsSource, pageScript } from "./support/page-code.ts";

const [editor, html] = await Promise.all([pageScript("students.ts"), pageScript("index.html")]);

const MATHS = {
  subject: "math",
  family_subject: "matematica",
  methods: [
    { id: "minedu", name: "Currículo nacional (ejemplo)", for_families: "Texto inventado para las familias, número uno." },
    { id: "fichas", name: "Método de las fichas (ejemplo)", for_families: "Texto inventado para las familias, número dos." },
  ],
};

/** A stand-in for an element of the page: what the editor sets on it, and the listeners it adds. */
function element(tag: string) {
  const listeners: Record<string, () => void> = {};
  return {
    tag,
    children: [] as object[],
    dataset: {},
    attributes: {} as Record<string, string>,
    setAttribute(name: string, value: string) {
      this.attributes[name] = value;
    },
    addEventListener(type: string, handler: () => void) {
      listeners[type] = handler;
    },
    fire(type: string) {
      listeners[type]?.();
    },
    append(...nodes: object[]) {
      this.children.push(...nodes);
    },
    replaceChildren(...nodes: object[]) {
      this.children = nodes;
    },
  };
}

type Selection = { value: string; dataset: { subject: string } };
type Field = Omit<ReturnType<typeof element>, "children"> & {
  id: string;
  htmlFor: string;
  textContent: string;
  value: string;
  dataset: Record<string, string>;
  children: { text: string; value: string }[];
};
interface Methods {
  methodsOffered(): (typeof MATHS)[];
  methodsChosen(): Record<string, string> | null;
  methodField(subject: typeof MATHS, value?: string): { tag: string; children: Field[] };
}

/** students.ts's fields for the school's method, run with stand-ins for the page, its words and the account. */
function page({ language = "es", offered = [MATHS], lists = [] }: { language?: string; offered?: unknown; lists?: Selection[] } = {}) {
  const context = {
    document: { createElement: element, querySelectorAll: (selector: string) => (selector === 'select[name="school-method"]' ? lists : []) },
    Option: class {
      constructor(text: string, value: string) {
        Object.assign(this, { text, value });
      }
    },
    t: (key: string, places?: Parameters<typeof wordsIn>[2]) => wordsIn(language, key, places),
    getAccount: () => ({ school_methods: offered }),
  };
  const names = ["methodsOffered", "methodField", "methodsChosen"];
  const methods: Methods = runInNewContext(`${functionsSource(editor, names)}\n({ ${names.join(", ")} })`, context);
  return methods;
}

const WORDS = {
  es: {
    label: "¿Cómo enseñan Matemática en su colegio?",
    unknown: "No lo sé",
    help: "Si no lo sabes, Aule le preguntará cómo lo hace su profesor. No necesitamos saber qué colegio es.",
  },
  en: {
    label: "How does their school teach Maths?",
    unknown: "I don't know",
    help: "If you don't know, Aule will ask them how their teacher does it. We don't need to know which school it is.",
  },
};

for (const language of ["es", "en"] as const) {
  test(`in ${language}, the school's method is a labelled list of the platform's methods, with «No lo sé» first and chosen`, () => {
    const { methodField } = page({ language });
    const field = methodField(MATHS, undefined);
    const [label, list, help] = field.children;
    assert.deepEqual([field.tag, label.tag, list.tag, help.tag], ["div", "label", "select", "p"]);
    // The list has its own label, by its id, and the help under it describes it.
    assert.equal(label.textContent, WORDS[language].label);
    assert.equal(list.id, "student-method-math");
    assert.equal(label.htmlFor, list.id);
    assert.equal(list.attributes["aria-describedby"], help.id);
    assert.equal(list.dataset.subject, "math");
    // «No lo sé» first, then each method by the name the platform gives it.
    assert.deepEqual(
      list.children.map((option) => [option.text, option.value]),
      [[WORDS[language].unknown, ""], ["Currículo nacional (ejemplo)", "minedu"], ["Método de las fichas (ejemplo)", "fichas"]],
    );
    assert.equal(list.value, "", "nothing is chosen for the family");
    assert.equal(help.textContent, WORDS[language].help);
    // Choosing a method says what it is like, in the platform's line for families; «No lo sé» says the first line again.
    list.value = "fichas";
    list.fire("change");
    assert.equal(help.textContent, "Texto inventado para las familias, número dos.");
    list.value = "";
    list.fire("change");
    assert.equal(help.textContent, WORDS[language].help);
  });
}

test("what the family chose before shows chosen, and a method the platform no longer has is «No lo sé»", () => {
  const { methodField } = page();
  const [, chosen, help] = methodField(MATHS, "minedu").children;
  assert.equal(chosen.value, "minedu");
  assert.equal(help.textContent, "Texto inventado para las familias, número uno.");
  assert.equal(methodField(MATHS, "retirado").children[1].value, "");
  // A subject the page has no word for is named as the platform names it.
  const [label] = methodField({ ...MATHS, family_subject: "robotica" }, undefined).children;
  assert.equal(label.textContent, "¿Cómo enseñan robotica en su colegio?");
});

test("the lists are the subjects the account says have methods, and none otherwise", () => {
  assert.deepEqual(page().methodsOffered(), [MATHS]);
  const partly = [MATHS, { subject: "ciencia", methods: [] }, { methods: MATHS.methods }, { subject: "arte" }];
  assert.deepEqual(page({ offered: partly }).methodsOffered(), [MATHS]);
  for (const none of [null, [], "minedu", {}, [null, "minedu"]]) {
    assert.deepEqual([...page({ offered: none }).methodsOffered()], [], JSON.stringify(none));
  }
});

test("what is saved is each subject's method by its id, and null when «No lo sé» is all there is", () => {
  const list = (subject: string, value: string) => ({ value, dataset: { subject } });
  const chosen = (lists: Selection[]) => page({ lists }).methodsChosen();
  assert.deepEqual({ ...chosen([list("math", "fichas")]) }, { math: "fichas" });
  assert.deepEqual({ ...chosen([list("math", "fichas"), list("ciencia", "")]) }, { math: "fichas" });
  assert.equal(chosen([list("math", "")]), null);
  assert.equal(chosen([]), null);
});

test("Configurar has the place for the lists, hidden until there are methods, and no box to write a school in", () => {
  const form = html.slice(html.indexOf('id="student-editor"'), html.indexOf('data-screen="a02"'));
  assert.match(form, /<div id="student-methods" class="controls editor-fields" hidden><\/div>/);
  assert.ok(form.indexOf('id="subjects-field"') < form.indexOf('id="student-methods"'), "after the subjects");
  // The boxes a family can write in are the name, another interest and the note: none is for a school.
  const boxes = [...form.matchAll(/<(?:input|textarea)\b[^>]*>/g)].map(([tag]) => tag).filter((tag) => !/type="(?:checkbox|radio)"/.test(tag));
  assert.deepEqual(
    boxes.map((tag) => tag.match(/\bid="([^"]+)"/)?.[1]),
    ["student-name", "interest-new", "student-note"],
  );
});
