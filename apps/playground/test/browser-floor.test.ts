// The oldest browser the page keeps working in is Safari 15.0 (iOS and iPadOS
// 15; README.md, «Browsers»). Playwright cannot run that Safari, so what would
// break there is checked here, in the files themselves: syntax it cannot parse
// (one such line takes its whole module down), calls to what it does not have,
// unless the call is guarded, and CSS it would drop without a fallback.
import assert from "node:assert/strict";
import { pageScript } from "./support/page-code.ts";
import { readdir, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, sep } from "node:path";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

import { type ESTree, parseSync, Visitor } from "vite";

// The page's scripts as the browser receives them: what Vite builds into public/ from web/src/.
const pub = new URL("../public/", import.meta.url);
const require = createRequire(import.meta.url);
const own = (await readdir(pub, { recursive: true }))
  .filter((name) => name.endsWith(".js"))
  .map((name) => name.split(sep).join("/"));
const sources = Object.fromEntries(await Promise.all(own.map(async (name) => [name, await readFile(new URL(name, pub), "utf8")] as const)));
// The two bundles the page loads from packages, as src/server.ts serves them.
const bundles = {
  "livekit-client.js": await readFile(join(dirname(require.resolve("livekit-client")), "livekit-client.umd.js"), "utf8"),
  "wobnimo.js": await readFile(join(dirname(require.resolve("wobnimo/package.json")), "dist", "wobnimo.js"), "utf8"),
};

// Methods and functions newer than Safari 15.0, with the version that has them.
const METHODS: Record<string, string> = {
  at: "15.4", findLast: "15.4", findLastIndex: "15.4", showModal: "15.4",
  toSorted: "16", toReversed: "16", toSpliced: "16", with: "16", requestSubmit: "16",
  isWellFormed: "16.4", toWellFormed: "16.4", fromAsync: "16.4",
  showPopover: "17", hidePopover: "17", togglePopover: "17", canParse: "17",
  groupBy: "17.4", withResolvers: "17.4", checkVisibility: "17.4",
};
const STATICS: Record<string, string> = { "Object.hasOwn": "15.4", "AbortSignal.timeout": "16", "AbortSignal.any": "17.4", "Promise.try": "18.2" };
const FUNCTIONS: Record<string, string> = { structuredClone: "15.4", requestIdleCallback: "none" };
// crypto.randomUUID (15.4) is called by LiveKit, out of reach: app.js gives
// the page one before anything calls it, so any call is covered.
const COVERED = ["randomUUID"] as const;

type Guard = ESTree.IfStatement | ESTree.ConditionalExpression | ESTree.LogicalExpression | ESTree.TryStatement | ESTree.BlockStatement | ESTree.Program;

function leaves(statement: ESTree.Statement) {
  const last = statement.type === "BlockStatement" ? statement.body.at(-1) : statement;
  return last?.type === "ReturnStatement" || last?.type === "ThrowStatement";
}

/** What in `text` Safari 15.0 cannot run, one line each, as "file:line what (Safari version)". */
function breakers(name: string, text: string) {
  const { program, errors } = parseSync(name, text);
  const found: string[] = [];
  const source = (node: ESTree.Node) => text.slice(node.start, node.end);
  const at = (node: ESTree.Node, what: string) => {
    const line = text.slice(0, node.start).split(/\r\n?|[\n\u2028\u2029]/).length;
    found.push(`${name}:${line} ${what}`);
  };
  for (const problem of errors) at(program, `does not parse: ${problem.message}`);
  const pattern = (node: ESTree.Node, expression: string, flags = "") => {
    if (/\(\?<[=!]/.test(expression)) at(node, "a regular expression with lookbehind (Safari 16.4)");
    if (flags.includes("v")) at(node, "a regular expression with the v flag (Safari 17)");
  };
  const literal = (arg?: ESTree.Argument) => {
    if (arg?.type === "Literal" && typeof arg.value === "string") return arg.value;
    if (arg?.type === "TemplateLiteral" && !arg.expressions.length) return arg.quasis[0].value.cooked;
  };
  function regexp(node: ESTree.CallExpression | ESTree.NewExpression) {
    if (source(node.callee) !== "RegExp") return;
    const expression = literal(node.arguments[0]);
    if (expression != null) pattern(node, expression, literal(node.arguments[1]) ?? "");
  }
  // An empty "with {}" also needs a browser that can parse import attributes.
  function attributes(node: ESTree.ImportDeclaration | ESTree.ExportNamedDeclaration | ESTree.ExportAllDeclaration) {
    if (node.source && (node.attributes.length || /^\s*(with|assert)\s*\{/.test(text.slice(node.source.end, node.end)))) {
      at(node, "import attributes (Safari 17.2)");
    }
  }

  // Track only the enclosing statements and expressions that could guard a call:
  // optional calls, a branch that tests the name, an early return or a try with a catch.
  const guards: Guard[] = [];
  const enter = (node: Guard) => { guards.push(node); };
  const exit = () => { guards.pop(); };
  function guarded(call: ESTree.CallExpression, name: string) {
    if (call.optional || (call.callee.type === "MemberExpression" && call.callee.optional)) return true;
    const within = (outer: ESTree.Node) => call.start >= outer.start && call.end <= outer.end;
    return guards.some((parent) => {
      switch (parent.type) {
        case "ConditionalExpression":
        case "IfStatement":
          return !within(parent.test) && source(parent.test).includes(name);
        case "LogicalExpression":
          return within(parent.right) && source(parent.left).includes(name);
        case "TryStatement":
          return parent.handler && within(parent.block);
        case "BlockStatement":
        case "Program":
          return parent.body.some((before) => before.end <= call.start && before.type === "IfStatement" &&
            source(before.test).includes(name) && leaves(before.consequent));
      }
    });
  }

  new Visitor({
    Program: enter, "Program:exit": exit,
    BlockStatement: enter, "BlockStatement:exit": exit,
    IfStatement: enter, "IfStatement:exit": exit,
    ConditionalExpression: enter, "ConditionalExpression:exit": exit,
    LogicalExpression: enter, "LogicalExpression:exit": exit,
    TryStatement: enter, "TryStatement:exit": exit,
    StaticBlock(node) { at(node, "a class static block (Safari 16.4)"); },
    Decorator(node) { at(node, "a decorator (no Safari)"); },
    ImportDeclaration: attributes,
    ExportNamedDeclaration: attributes,
    ExportAllDeclaration: attributes,
    VariableDeclaration(node) {
      if (node.kind === "using" || node.kind === "await using") at(node, "a using declaration (no Safari)");
    },
    Literal(node) {
      if ("regex" in node) pattern(node, node.regex.pattern, node.regex.flags);
    },
    NewExpression: regexp,
    CallExpression(node) {
      regexp(node);
      const callee = node.callee;
      if (callee.type === "Identifier" && Object.hasOwn(FUNCTIONS, callee.name) && !guarded(node, callee.name)) {
        at(node, `${callee.name}() (Safari ${FUNCTIONS[callee.name]})`);
      }
      if (callee.type === "MemberExpression" && !callee.computed && callee.property.type === "Identifier") {
        const method = callee.property.name;
        const whole = `${source(callee.object)}.${method}`;
        if (Object.hasOwn(STATICS, whole) && !guarded(node, method)) at(node, `${whole}() (Safari ${STATICS[whole]})`);
        // this.at() is a class's own method (LiveKit's RTP clock has one), not the array's.
        else if (Object.hasOwn(METHODS, method) && callee.object.type !== "ThisExpression" && !guarded(node, method)) {
          at(node, `.${method}() (Safari ${METHODS[method]})`);
        }
      }
    },
  }).visit(program);
  return found;
}

test("every script the page loads runs on Safari 15.0: no newer syntax, no unguarded newer call", () => {
  const found = [...Object.entries(sources), ...Object.entries(bundles)].flatMap(([name, text]) => breakers(name, text));
  assert.deepEqual(found, []);
});

test("where the browser has no crypto.randomUUID, app.js gives it one that makes version 4 UUIDs", async () => {
  for (const name of COVERED) {
    // The fallback as app.js writes it at its top (web/src/app.js), run against a crypto that lacks the call.
    const app = await pageScript("app.ts");
    const start = app.indexOf(`\nif (typeof crypto.${name} !== "function") {`);
    assert.notEqual(start, -1, `app.js gives ${name} its fallback`);
    const fallback = app.slice(start, app.indexOf("\n}\n", start) + 3);
    const crypto: { randomUUID?: () => string; getRandomValues(bytes: Uint8Array): Uint8Array } = { getRandomValues: (bytes) => bytes.map((_, i) => (i * 37 + 11) % 256) };
    runInNewContext(fallback, { crypto, Uint8Array, Array });
    assert.ok(crypto[name]);
    const made = crypto[name]();
    assert.match(made, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    // And a browser that has its own keeps it.
    const own = { [name]: () => "own", getRandomValues: crypto.getRandomValues };
    runInNewContext(fallback, { crypto: own, Uint8Array, Array });
    assert.equal(own[name](), "own");
  }
});

test("the check finds what would break Safari 15.0, and lets a guarded call through", () => {
  const found = breakers("sample.js", [
    "const later = /(?<=a)b/;",
    "const earlier = new RegExp('(?<!a)b');",
    "class Late { static { this.ready = true; } }",
    "const last = list.at(-1);",
    "const mine = Object.hasOwn(words, key);",
    "const copy = structuredClone(value);",
    "dialog.showModal();",
    "list.findLast((item) => item);",
    "const sorted = list.toSorted();",
    "AbortSignal.timeout(1000);",
    "Promise.withResolvers();",
    "const kept = typeof structuredClone === 'function' ? structuredClone(value) : JSON.parse(JSON.stringify(value));",
    "if (typeof dialog.showModal !== 'function') { confirm('?'); } else { dialog.showModal(); }",
    "function open() { if (typeof dialog.showModal !== 'function') return; dialog.showModal(); }",
    "try { dialog.showModal(); } catch { restore(); }",
    "form.requestSubmit?.();",
    "form?.requestSubmit();",
    "Promise.withResolvers && Promise.withResolvers();",
    "class Clock { read() { return this.at(); } }",
    "import data from './data.json' with { type: 'json' };",
    "export * from './data.json' with {};",
    "using handle = get();",
    "await using another = get();",
    "@decorate class View {}",
    "const set = /[a-z]/v;",
    "RegExp(`[a-z]`, 'v');",
    "if (dialog.showModal()) close();",
    "try { restore(); } catch { dialog.showModal(); }",
  ].join("\n"));
  assert.deepEqual(found, [
    "sample.js:1 a regular expression with lookbehind (Safari 16.4)",
    "sample.js:2 a regular expression with lookbehind (Safari 16.4)",
    "sample.js:3 a class static block (Safari 16.4)",
    "sample.js:4 .at() (Safari 15.4)",
    "sample.js:5 Object.hasOwn() (Safari 15.4)",
    "sample.js:6 structuredClone() (Safari 15.4)",
    "sample.js:7 .showModal() (Safari 15.4)",
    "sample.js:8 .findLast() (Safari 15.4)",
    "sample.js:9 .toSorted() (Safari 16)",
    "sample.js:10 AbortSignal.timeout() (Safari 16)",
    "sample.js:11 .withResolvers() (Safari 17.4)",
    "sample.js:20 import attributes (Safari 17.2)",
    "sample.js:21 import attributes (Safari 17.2)",
    "sample.js:22 a using declaration (no Safari)",
    "sample.js:23 a using declaration (no Safari)",
    "sample.js:24 a decorator (no Safari)",
    "sample.js:25 a regular expression with the v flag (Safari 17)",
    "sample.js:26 a regular expression with the v flag (Safari 17)",
    "sample.js:27 .showModal() (Safari 15.4)",
    "sample.js:28 .showModal() (Safari 15.4)",
  ]);
  assert.match(breakers("sample.js", "const broken = ;").join("\n"), /does not parse/);
});

// Each rule's declarations, with the selector list before it; comments gone.
function rules(css: string) {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  return [...text.matchAll(/([^{};]*)\{([^{}]*)\}/g)].map(([, selectors, body]) => ({
    selectors: selectors.trim(),
    declarations: body.split(";").map((line) => line.trim()).filter(Boolean).map((line) => {
      const colon = line.indexOf(":");
      return { property: line.slice(0, colon).trim(), value: line.slice(colon + 1).trim() };
    }),
  }));
}

/** A selector list split at its own commas, not those inside :is() or :not(). */
function selectorList(selectors: string) {
  const parts = [];
  let depth = 0, start = 0;
  for (let i = 0; i < selectors.length; i++) {
    if (selectors[i] === "(") depth++;
    if (selectors[i] === ")") depth--;
    if (selectors[i] === "," && depth === 0) {
      parts.push(selectors.slice(start, i).trim());
      start = i + 1;
    }
  }
  return [...parts, selectors.slice(start).trim()];
}

test("the style sheets keep working on Safari 15.0: each newer value has an older one before it", async () => {
  const problems = [];
  for (const sheet of ["style.css", "docs.css", "foto.css"]) {
    for (const { selectors, declarations } of rules(await readFile(new URL(sheet, pub), "utf8"))) {
      declarations.forEach(({ property, value }, i) => {
        const before = declarations.slice(0, i);
        // dvh (15.4) and color-mix() (16.2): the declaration is dropped, so the same property comes first without them.
        if (/\d[dsl]vh\b|color-mix\(/.test(value) && !before.some((older) => older.property === property && !/\d[dsl]vh\b|color-mix\(/.test(older.value))) {
          problems.push(`${sheet}: ${selectors} { ${property}: ${value} } has no fallback before it`);
        }
        // Unprefixed mask and appearance are 15.4; before, only the prefixed ones.
        if ((property === "mask" || property === "appearance") && !declarations.some((other) => other.property === `-webkit-${property}`)) {
          problems.push(`${sheet}: ${selectors} { ${property} } without -webkit-${property}`);
        }
      });
      // A list naming :focus-visible (15.4) is dropped whole: the other selectors would go with it.
      const list = selectorList(selectors);
      const focused = list.filter((selector) => selector.includes(":focus-visible"));
      if (focused.length && focused.length < list.length) problems.push(`${sheet}: ${selectors} mixes :focus-visible with selectors that do not need it`);
    }
  }
  assert.deepEqual(problems, []);
});

test("a closed dialog shows nothing where the browser does not know <dialog>", async () => {
  assert.match(await readFile(new URL("style.css", pub), "utf8"), /(?:^|}|\*\/)\s*dialog:not\(\[open\]\) \{\s*display: none;\s*\}/);
  assert.match(await readFile(new URL("docs.css", pub), "utf8"), /\.docs-search-dialog:not\(\[open\]\) \{ display: none; \}/);
});
