// The oldest browser the page keeps working in is Safari 15.0 (iOS and iPadOS
// 15; README.md, «Browsers»). Playwright cannot run that Safari, so what would
// break there is checked here, in the files themselves: syntax it cannot parse
// (one such line takes its whole module down), calls to what it does not have,
// unless the call is guarded, and CSS it would drop without a fallback.
import assert from "node:assert/strict";
import { pageScript } from "./support/page-code.mjs";
import { readdir, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, sep } from "node:path";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

import ts from "typescript";

// The page's scripts as the browser receives them: what Vite builds into public/ from web/src/.
const pub = new URL("../public/", import.meta.url);
const require = createRequire(import.meta.url);
const own = (await readdir(pub, { recursive: true }))
  .filter((name) => name.endsWith(".js"))
  .map((name) => name.split(sep).join("/"));
const sources = Object.fromEntries(await Promise.all(own.map(async (name) => [name, await readFile(new URL(name, pub), "utf8")])));
// The two bundles the page loads from packages, as src/server.ts serves them.
const bundles = {
  "livekit-client.js": await readFile(join(dirname(require.resolve("livekit-client")), "livekit-client.umd.js"), "utf8"),
  "wobnimo.js": await readFile(join(dirname(require.resolve("wobnimo/package.json")), "dist", "wobnimo.js"), "utf8"),
};

// Methods and functions newer than Safari 15.0, with the version that has them.
const METHODS = {
  at: "15.4", findLast: "15.4", findLastIndex: "15.4", showModal: "15.4",
  toSorted: "16", toReversed: "16", toSpliced: "16", with: "16", requestSubmit: "16",
  isWellFormed: "16.4", toWellFormed: "16.4", fromAsync: "16.4",
  showPopover: "17", hidePopover: "17", togglePopover: "17", canParse: "17",
  groupBy: "17.4", withResolvers: "17.4", checkVisibility: "17.4",
};
const STATICS = { "Object.hasOwn": "15.4", "AbortSignal.timeout": "16", "AbortSignal.any": "17.4", "Promise.try": "18.2" };
const FUNCTIONS = { structuredClone: "15.4", requestIdleCallback: "none" };
// crypto.randomUUID (15.4) is called by LiveKit, out of reach: app.js gives
// the page one before anything calls it, so any call is covered.
const COVERED = ["randomUUID"];

const mentions = (node, name, file) => node.getText(file).includes(name);
const within = (node, outer) => outer && node.pos >= outer.pos && node.end <= outer.end;
const leaves = (statement) => {
  const last = ts.isBlock(statement) ? statement.statements[statement.statements.length - 1] : statement;
  return Boolean(last && (ts.isReturnStatement(last) || ts.isThrowStatement(last)));
};

/**
 * Whether a call of `name` cannot run where `name` is missing: it is optional
 * (?.), sits on the side of a test that names it, follows an if that names it
 * and leaves, or sits in a try that catches.
 */
function guarded(call, name, file) {
  if (call.questionDotToken || (ts.isPropertyAccessExpression(call.expression) && call.expression.questionDotToken)) return true;
  for (let node = call, parent = call.parent; parent; node = parent, parent = parent.parent) {
    if (ts.isConditionalExpression(parent) && node !== parent.condition && mentions(parent.condition, name, file)) return true;
    if (ts.isIfStatement(parent) && node !== parent.expression && mentions(parent.expression, name, file)) return true;
    if (ts.isBinaryExpression(parent) && node === parent.right && mentions(parent.left, name, file) &&
        [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(parent.operatorToken.kind)) return true;
    if (ts.isTryStatement(parent) && parent.catchClause && within(node, parent.tryBlock)) return true;
    if (ts.isBlock(parent) || ts.isSourceFile(parent)) {
      const before = parent.statements.slice(0, parent.statements.indexOf(node));
      if (before.some((statement) => ts.isIfStatement(statement) && mentions(statement.expression, name, file) && leaves(statement.thenStatement))) return true;
    }
  }
  return false;
}

/** What in `text` Safari 15.0 cannot run, one line each, as "file:line what (Safari version)". */
function breakers(name, text) {
  const file = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const found = [];
  const at = (node, what) => found.push(`${name}:${file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1} ${what}`);
  for (const problem of file.parseDiagnostics) at(file, `does not parse: ${ts.flattenDiagnosticMessageText(problem.messageText, " ")}`);
  const pattern = (node, source, flags = "") => {
    if (/\(\?<[=!]/.test(source)) at(node, "a regular expression with lookbehind (Safari 16.4)");
    if (flags.includes("v")) at(node, "a regular expression with the v flag (Safari 17)");
  };
  (function visit(node) {
    if (ts.isClassStaticBlockDeclaration(node)) at(node, "a class static block (Safari 16.4)");
    if (ts.isDecorator(node)) at(node, "a decorator (no Safari)");
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.attributes) at(node, "import attributes (Safari 17.2)");
    // AwaitUsing is Const | Using: the kind is the whole of the block-scoped bits.
    if (ts.isVariableDeclarationList(node) && [ts.NodeFlags.Using, ts.NodeFlags.AwaitUsing].includes(node.flags & ts.NodeFlags.BlockScoped)) {
      at(node, "a using declaration (no Safari)");
    }
    if (ts.isRegularExpressionLiteral(node)) {
      const slash = node.text.lastIndexOf("/");
      pattern(node, node.text.slice(1, slash), node.text.slice(slash + 1));
    }
    if ((ts.isNewExpression(node) || ts.isCallExpression(node)) && node.expression.getText(file) === "RegExp" && node.arguments?.[0] && ts.isStringLiteralLike(node.arguments[0])) {
      const flags = node.arguments[1] && ts.isStringLiteralLike(node.arguments[1]) ? node.arguments[1].text : "";
      pattern(node, node.arguments[0].text, flags);
    }
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      if (ts.isIdentifier(callee) && Object.hasOwn(FUNCTIONS, callee.text) && !guarded(node, callee.text, file)) {
        at(node, `${callee.text}() (Safari ${FUNCTIONS[callee.text]})`);
      }
      if (ts.isPropertyAccessExpression(callee)) {
        const method = callee.name.text;
        const whole = `${callee.expression.getText(file)}.${method}`;
        if (Object.hasOwn(STATICS, whole) && !guarded(node, method, file)) at(node, `${whole}() (Safari ${STATICS[whole]})`);
        // this.at() is a class's own method (LiveKit's RTP clock has one), not the array's.
        else if (Object.hasOwn(METHODS, method) && callee.expression.kind !== ts.SyntaxKind.ThisKeyword && !guarded(node, method, file)) {
          at(node, `.${method}() (Safari ${METHODS[method]})`);
        }
      }
    }
    ts.forEachChild(node, visit);
  })(file);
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
    const crypto = { getRandomValues: (bytes) => bytes.map((_, i) => (i * 37 + 11) % 256) };
    runInNewContext(fallback, { crypto, Uint8Array, Array });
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
  ]);
});

// Each rule's declarations, with the selector list before it; comments gone.
function rules(css) {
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
function selectorList(selectors) {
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
  for (const sheet of ["style.css", "docs.css"]) {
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
