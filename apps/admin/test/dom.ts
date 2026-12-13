// The console's pages under node --test, as they are built: the page Vite
// wrote (public/index.html) in a happy-dom document, and its script
// (public/main.js) run against it. The test plays everything around the page:
// what the API answers, the browser's address, its dialogs, its timers and its
// WebAuthn. Once the page is loaded the document cannot read HTML from a
// string: a script that tried would throw here, as the pages' Trusted Types
// would refuse it. Run `vite build` first (the package's test script does).

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import { Window } from "happy-dom";
import type { BrowserWindow, Element as DomElement, HTMLButtonElement, HTMLFormElement, HTMLInputElement } from "happy-dom";

type FormState = {
  hidden?: boolean;
  disabled?: boolean;
  readOnly?: boolean;
  open?: boolean;
  value?: string;
  checked?: boolean;
};

type CredentialFixtures = Partial<Record<"create" | "get", (options: unknown) => unknown>>;
type CredentialCall = [operation: "create" | "get" | "signal", options: unknown];
export type ApiReply = { status: number; body?: unknown };
export type ApiAnswer = (path: string, init: RequestInit) => ApiReply | Promise<ApiReply>;
export type Opened = Awaited<ReturnType<typeof open>>;
type OpenOptions = {
  search?: string;
  answer?: ApiAnswer;
  prompts?: string[];
  confirms?: boolean[];
  credentials?: CredentialFixtures | null;
};

const pub = new URL("../public/", import.meta.url);
const page = await readFile(new URL("index.html", pub), "utf8");

/** Waits until the page has done what it does without anyone acting: its requests answered, and React's work drawn. */
export async function settle() {
  for (let round = 0; round < 40; round++) await new Promise((resolve) => setImmediate(resolve));
}

const wrapped = new WeakMap<DomElement, Element>();

/**
 * An element as the tests read it and act on it: its text, its state, its
 * element children as a list, and `fire`, what the browser does when the
 * person acts. A value or a mark is set as the person sets it, past React's
 * own record of it.
 */
export class Element {
  readonly element: DomElement & FormState;

  constructor(element: DomElement) {
    this.element = element;
  }
  get tagName() {
    return this.element.tagName;
  }
  get textContent() {
    return this.element.textContent;
  }
  get children() {
    return [...this.element.children].map(wrap);
  }
  get className() {
    return this.element.className;
  }
  get hidden() {
    return this.element.hidden;
  }
  get disabled() {
    return this.element.disabled;
  }
  get readOnly() {
    return this.element.readOnly;
  }
  get open() {
    return this.element.open;
  }
  /** A link's address as the page wrote it. */
  get href() {
    return this.element.getAttribute("href") ?? "";
  }
  get value() {
    return this.element.value;
  }
  set value(value) {
    native(this.element, "value", value);
  }
  get checked() {
    return this.element.checked;
  }
  set checked(checked) {
    native(this.element, "checked", checked);
  }
  /** Whether the page sent the focus here last. */
  get focused() {
    return this.element.ownerDocument.activeElement === this.element;
  }
  getAttribute(name: string) {
    return this.element.getAttribute(name);
  }
  /**
   * What the browser does when the person acts: a click, a form sent (with
   * the button that sent it, `more.submitter`), a box typed in or a choice
   * changed. Resolves once the page has done what that makes it do.
   */
  async fire(type: string, more: { submitter?: Element | { value: string } } = {}) {
    const { element } = this;
    const window = element.ownerDocument.defaultView;
    assert.ok(window);
    if (type === "click") {
      assert.ok(element instanceof window.HTMLElement);
      element.click();
    } else if (type === "submit") {
      assert.ok(element instanceof window.HTMLFormElement);
      element.requestSubmit(submitter(element, more.submitter));
    }
    else element.dispatchEvent(new window.Event(type, { bubbles: true }));
    await settle();
  }
}

/** The button that sends a form: one of the test's elements, or the form's own button with the value it names. */
function submitter(form: HTMLFormElement, given?: Element | { value: string }): HTMLInputElement | HTMLButtonElement | undefined {
  if (given === undefined) return undefined;
  if (given instanceof Element) {
    const window = form.ownerDocument.defaultView;
    assert.ok(window && (given.element instanceof window.HTMLButtonElement || given.element instanceof window.HTMLInputElement));
    return given.element;
  }
  return [...form.querySelectorAll("button")].find((button) => button.value === given.value);
}

/** Sets a property as the browser does when the person types or marks: React's tracking of the value is left out. */
function native(element: DomElement, name: "value" | "checked", value: string | boolean | undefined) {
  let prototype: object | null = Object.getPrototypeOf(element);
  while (prototype && !Object.getOwnPropertyDescriptor(prototype, name)?.set) prototype = Object.getPrototypeOf(prototype);
  const setter = prototype && Object.getOwnPropertyDescriptor(prototype, name)?.set;
  assert.ok(setter, `native setter for ${name}`);
  setter.call(element, value);
}

function wrap(element: DomElement): Element {
  const known = wrapped.get(element);
  if (known) return known;
  const wrappedElement = new Element(element);
  wrapped.set(element, wrappedElement);
  return wrappedElement;
}

/** Every element under `root`, itself included, in order. */
export function* walk(root: Element): Generator<Element> {
  yield root;
  for (const element of root.element.querySelectorAll("*")) yield wrap(element);
}

/** The rows of a table body, each as the text of its cells. */
export const rows = (body: Element) => body.children.map((row) => row.children.map((cell) => cell.textContent));

// While the harness itself writes the built page into a new document.
let writingPage = false;
const guarded = new WeakSet<object>();

/**
 * Makes every way of reading HTML from a string throw, as the pages' Trusted
 * Types would refuse it; only the harness writes the built page in first.
 */
function refuseHTML(window: BrowserWindow) {
  const refuse = (prototype: object, name: string) => {
    const { get, set, value } = Object.getOwnPropertyDescriptor(prototype, name) ?? {};
    const checked = (write: (...args: never[]) => unknown) =>
      function (this: unknown, ...parts: never[]) {
        if (!writingPage) throw new Error("a page may not make HTML from a string");
        return write.apply(this, parts);
      };
    if (set) Object.defineProperty(prototype, name, { configurable: true, get, set: checked(set) });
    else if (typeof value === "function") Reflect.set(prototype, name, checked(value));
  };
  for (const [prototype, names] of [
    [window.Element.prototype, ["innerHTML", "outerHTML", "insertAdjacentHTML"]],
    [window.Document.prototype, ["write"]],
  ] as const) {
    if (guarded.has(prototype)) continue;
    guarded.add(prototype);
    for (const name of names) refuse(prototype, name);
  }
}

let runs = 0;

/**
 * Stands in for the browser's WebAuthn: `PublicKeyCredential` with its JSON
 * methods and `signalUnknownCredential`, and `navigator.credentials`, whose
 * `create` and `get` are the test's own. Null is a browser without them.
 * Returns what the page asked of them, in order: `[what, options]`, with
 * "signal" for a passkey the page asked the browser to forget.
 */
function webauthn(credentials: CredentialFixtures | null): CredentialCall[] {
  const asked: CredentialCall[] = [];
  if (credentials === null) {
    Reflect.deleteProperty(globalThis, "PublicKeyCredential");
  } else {
    const credentialClass = class PublicKeyCredentialFixture {
      static parseCreationOptionsFromJSON(json: unknown) {
        return { parsed: json };
      }
      static parseRequestOptionsFromJSON(json: unknown) {
        return { parsed: json };
      }
      static async signalUnknownCredential(options: unknown) {
        asked.push(["signal", options]);
      }
      toJSON() {
        return {};
      }
    };
    Reflect.set(globalThis, "PublicKeyCredential", credentialClass);
  }
  const ask = (what: "create" | "get") => async (options: unknown) => {
    asked.push([what, options]);
    const action = credentials?.[what];
    assert.ok(action, `WebAuthn fixture for ${what}`);
    return action(options);
  };
  // Node's own navigator has a getter only, so it is replaced, not assigned.
  const browser = credentials === null ? {} : { credentials: { create: ask("create"), get: ask("get") } };
  Object.defineProperty(globalThis, "navigator", { value: browser, configurable: true, writable: true });
  return asked;
}

/**
 * Opens the console at `address` (a page's path, like "/live"), with `search`
 * as its query. `answer` gives what the API answers to each request:
 * `{status, body}`, or a promise of it to answer late. `credentials` is the
 * browser's WebAuthn (`webauthn`), left as Node has it when it is not given.
 * Returns the document and what the page did: what it asked, where it sent
 * the browser, the address it wrote, its timers, what its dialogs asked and
 * what it asked of WebAuthn.
 */
export async function open(
  address: string,
  { search = "", answer = () => ({ status: 200, body: {} }), prompts = [], confirms = [], credentials }: OpenOptions = {},
) {
  const window = new Window({ url: `https://admin.example.org${address}${search}` });
  const { document } = window;
  refuseHTML(window);
  writingPage = true;
  try {
    document.write(page);
  } finally {
    writingPage = false;
  }
  // Whether the tab is in view: the test says.
  Object.defineProperty(document, "visibilityState", { value: "visible", writable: true, configurable: true });
  const asked: { path: string; method: string; body: string | null }[] = [];
  const moves: string[] = [];
  const addresses: string[] = [];
  const timers: { run: () => void; ms: number; cleared: boolean }[] = [];
  // What each prompt and confirm asked, in order.
  const dialogs: string[] = [];
  Object.assign(window, {
    prompt: (message = "") => {
      dialogs.push(message);
      return prompts.shift() ?? null;
    },
    confirm: (message = "") => {
      dialogs.push(message);
      return confirms.shift() ?? false;
    },
  });
  Object.assign(globalThis, {
    window,
    document,
    location: { pathname: address, search, replace: (to: string) => moves.push(to) },
    history: { replaceState: (_state: unknown, _title: string, to: string) => addresses.push(to) },
    fetch: async (path: string, init: RequestInit = {}) => {
      const sent = init.body ?? null;
      assert.ok(sent === null || typeof sent === "string");
      asked.push({ path, method: init.method ?? "GET", body: sent });
      const { status, body } = await answer(path, init);
      return new Response(body === undefined ? null : JSON.stringify(body), { status });
    },
  });
  // The page's timers are kept, not run: a test runs them by hand. Only the
  // pages call setInterval in these tests' processes.
  Object.assign(globalThis, {
    setInterval: (run: () => void, ms: number) => timers.push({ run, ms, cleared: false }),
    clearInterval: (id: number) => {
      if (timers[id - 1]) timers[id - 1].cleared = true;
    },
  });
  const passkeys = credentials === undefined ? [] : webauthn(credentials);
  // A query of its own makes each run a new instance of the page's script.
  await import(`${new URL("main.js", pub)}?run=${++runs}`);
  await settle();
  const visible = {
    get visibilityState() {
      return document.visibilityState;
    },
    set visibilityState(state: string) {
      Reflect.set(document, "visibilityState", state);
    },
    /** An event the browser sends the page itself, like visibilitychange. */
    async fire(type: string) {
      document.dispatchEvent(new window.Event(type));
      await settle();
    },
  };
  return {
    document: visible,
    window,
    $: (id: string) => {
      const element = document.getElementById(id);
      assert.ok(element, `element #${id}`);
      return wrap(element);
    },
    asked,
    moves,
    addresses,
    timers,
    dialogs,
    passkeys,
  };
}
