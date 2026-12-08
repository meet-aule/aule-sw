// The console's pages under node --test, as they are built: the page Vite
// wrote (public/index.html) in a happy-dom document, and its script
// (public/main.js) run against it. The test plays everything around the page:
// what the API answers, the browser's address, its dialogs, its timers and its
// WebAuthn. Once the page is loaded the document cannot read HTML from a
// string: a script that tried would throw here, as the pages' Trusted Types
// would refuse it. Run `vite build` first (the package's test script does).

import { readFile } from "node:fs/promises";

import { Window } from "happy-dom";

const pub = new URL("../public/", import.meta.url);
const page = await readFile(new URL("index.html", pub), "utf8");

/** Waits until the page has done what it does without anyone acting: its requests answered, and React's work drawn. */
export async function settle() {
  for (let round = 0; round < 40; round++) await new Promise((resolve) => setImmediate(resolve));
}

const wrapped = new WeakMap();

/**
 * An element as the tests read it and act on it: its text, its state, its
 * element children as a list, and `fire`, what the browser does when the
 * person acts. A value or a mark is set as the person sets it, past React's
 * own record of it.
 */
class Element {
  constructor(element) {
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
  getAttribute(name) {
    return this.element.getAttribute(name);
  }
  /**
   * What the browser does when the person acts: a click, a form sent (with
   * the button that sent it, `more.submitter`), a box typed in or a choice
   * changed. Resolves once the page has done what that makes it do.
   */
  async fire(type, more = {}) {
    const { element } = this;
    const window = element.ownerDocument.defaultView;
    if (type === "click") element.click();
    else if (type === "submit") element.requestSubmit(submitter(element, more.submitter));
    else element.dispatchEvent(new window.Event(type, { bubbles: true }));
    await settle();
  }
}

/** The button that sends a form: one of the test's elements, or the form's own button with the value it names. */
function submitter(form, given) {
  if (given === undefined) return undefined;
  if (given instanceof Element) return given.element;
  return [...form.querySelectorAll("button")].find((button) => button.value === given.value);
}

/** Sets a property as the browser does when the person types or marks: React's tracking of the value is left out. */
function native(element, name, value) {
  let prototype = Object.getPrototypeOf(element);
  while (prototype && !Object.getOwnPropertyDescriptor(prototype, name)?.set) prototype = Object.getPrototypeOf(prototype);
  Object.getOwnPropertyDescriptor(prototype, name).set.call(element, value);
}

const wrap = (element) => {
  if (!wrapped.has(element)) wrapped.set(element, new Element(element));
  return wrapped.get(element);
};

/** Every element under `root`, itself included, in order. */
export function* walk(root) {
  yield root;
  for (const element of root.element.querySelectorAll("*")) yield wrap(element);
}

/** The rows of a table body, each as the text of its cells. */
export const rows = (body) => body.children.map((row) => row.children.map((cell) => cell.textContent));

// While the harness itself writes the built page into a new document.
let writingPage = false;
const guarded = new WeakSet();

/**
 * Makes every way of reading HTML from a string throw, as the pages' Trusted
 * Types would refuse it; only the harness writes the built page in first.
 */
function refuseHTML(window) {
  const refuse = (prototype, name) => {
    const { get, set, value } = Object.getOwnPropertyDescriptor(prototype, name) ?? {};
    const checked = (write) =>
      function (...parts) {
        if (!writingPage) throw new Error("a page may not make HTML from a string");
        return write.apply(this, parts);
      };
    if (set) Object.defineProperty(prototype, name, { configurable: true, get, set: checked(set) });
    else if (typeof value === "function") prototype[name] = checked(value);
  };
  for (const [prototype, names] of [
    [window.Element.prototype, ["innerHTML", "outerHTML", "insertAdjacentHTML"]],
    [window.Document.prototype, ["write"]],
  ]) {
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
function webauthn(credentials) {
  const asked = [];
  if (credentials === null) {
    delete globalThis.PublicKeyCredential;
  } else {
    globalThis.PublicKeyCredential = class PublicKeyCredential {
      static parseCreationOptionsFromJSON(json) {
        return { parsed: json };
      }
      static parseRequestOptionsFromJSON(json) {
        return { parsed: json };
      }
      static async signalUnknownCredential(options) {
        asked.push(["signal", options]);
      }
      toJSON() {
        return {};
      }
    };
  }
  const ask = (what) => async (options) => {
    asked.push([what, options]);
    return credentials[what](options);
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
  address,
  { search = "", answer = () => ({ status: 200, body: {} }), prompts = [], confirms = [], credentials } = {},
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
  const asked = [];
  const moves = [];
  const addresses = [];
  const timers = [];
  // What each prompt and confirm asked, in order.
  const dialogs = [];
  window.prompt = (message) => {
    dialogs.push(message);
    return prompts.shift() ?? null;
  };
  window.confirm = (message) => {
    dialogs.push(message);
    return confirms.shift() ?? false;
  };
  Object.assign(globalThis, {
    window,
    document,
    location: { pathname: address, search, replace: (to) => moves.push(to) },
    history: { replaceState: (_state, _title, to) => addresses.push(to) },
    fetch: async (path, init = {}) => {
      asked.push({ path, method: init.method ?? "GET", body: init.body ?? null });
      const { status, body } = await answer(path, init);
      return new Response(body === undefined ? null : JSON.stringify(body), { status });
    },
  });
  // The page's timers are kept, not run: a test runs them by hand. Only the
  // pages call setInterval in these tests' processes.
  globalThis.setInterval = (run, ms) => timers.push({ run, ms, cleared: false });
  globalThis.clearInterval = (id) => {
    if (timers[id - 1]) timers[id - 1].cleared = true;
  };
  const passkeys = credentials === undefined ? [] : webauthn(credentials);
  // A query of its own makes each run a new instance of the page's script.
  await import(`${new URL("main.js", pub)}?run=${++runs}`);
  await settle();
  const visible = {
    get visibilityState() {
      return document.visibilityState;
    },
    set visibilityState(state) {
      document.visibilityState = state;
    },
    /** An event the browser sends the page itself, like visibilitychange. */
    async fire(type) {
      document.dispatchEvent(new window.Event(type));
      await settle();
    },
  };
  return {
    document: visible,
    window,
    $: (id) => {
      const element = document.getElementById(id);
      return element ? wrap(element) : undefined;
    },
    asked,
    moves,
    addresses,
    timers,
    dialogs,
    passkeys,
  };
}
