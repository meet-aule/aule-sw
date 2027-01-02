// The page's scripts are browser code with no exports for most of what they do,
// so a behavioural test takes the functions it needs from the file and runs them
// with node:vm against stand-ins (see lobby-entry.test.ts, camera-aim.test.ts).
// Only the function's name and that it is declared at the top level are relied
// on, never the words inside it.
import assert from "node:assert/strict";
import { stripTypeScriptTypes } from "node:module";
import { readFile } from "node:fs/promises";

const pub = new URL("../../public/", import.meta.url);
const src = new URL("../../web/src/", import.meta.url);

/** The authored source, or a built public document or stylesheet. */
export const pageSource = (name: string) => readFile(new URL(name, /\.tsx?$/.test(name) ? src : pub), "utf8");

/** Erase browser TypeScript for VM fixtures, retaining source layout for extracting individual handlers. */
export async function pageScript(name: string) {
  const source = await pageSource(name);
  return name.endsWith(".ts") ? stripTypeScriptTypes(source) : source;
}

/** The top-level `function name(…) { … }` (async, exported or not) of a script, as written there, without `export`. */
export function functionSource(text: string, name: string) {
  const found = text.match(new RegExp(`(?:^|\\n)(?:export )?((?:async )?function\\*? ${name}\\s*\\([^]*?\\n\\})`))?.[1];
  assert.ok(found, `function ${name}`);
  return found;
}

/** Several top-level functions of a script, joined so they can be run together. */
export const functionsSource = (text: string, names: readonly string[]) => names.map((name) => functionSource(text, name)).join("\n");

/** The value of a top-level `const NAME = <number>;` of a script. */
export function numberConstant(text: string, name: string) {
  const found = text.match(new RegExp(`\\nconst ${name} = ([\\d_.]+);`))?.[1];
  assert.ok(found, `const ${name}`);
  return Number(found.replaceAll("_", ""));
}

/**
 * The top-level statement of a script that starts a line with `opening` (such as
 * `$("mic-retry").addEventListener("click"`), to its end: a `;` outside any
 * bracket, or the brace that closes it when no `catch`, `finally`, `else` or call
 * follows. With `near`, the last such statement that starts before that text.
 * Strings and line comments are skipped; a regular-expression literal is not
 * understood, so the statement must not hold one with a bracket in it.
 */
export function statementSource(text: string, opening: string, near?: string) {
  const before = near === undefined ? text.length : text.indexOf(near);
  assert.notEqual(before, -1, near);
  const start = near === undefined ? text.indexOf(`\n${opening}`) : text.lastIndexOf(`\n${opening}`, before);
  assert.notEqual(start, -1, opening);
  let depth = 0;
  for (let i = start + 1; i < text.length; i++) {
    const c = text[i];
    if (c === "/" && text[i + 1] === "/") {
      i = text.indexOf("\n", i);
      if (i === -1) break;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      for (i += 1; i < text.length && text[i] !== c; i++) if (text[i] === "\\") i += 1;
      continue;
    }
    if ("({[".includes(c)) depth += 1;
    else if (")}]".includes(c)) {
      depth -= 1;
      if (depth === 0 && c === "}" && !/^\s*(?:catch\b|finally\b|else\b|[.)(;,])/.test(text.slice(i + 1, i + 40))) {
        return text.slice(start + 1, i + 1);
      }
    } else if (c === ";" && depth === 0) return text.slice(start + 1, i + 1);
  }
  assert.fail(`the end of ${opening}`);
}

/** A top-level `import … from "…";` line removed, so a module runs as a script with its imports as stand-ins. */
export const withoutImports = (text: string) => text.replace(/^import [^;]*;$/gm, "");

/** A synthetic room with only the learner and the AI, for handler fixtures. */
export const noTeacher = {
  TEACHER: "aule.teacher",
  teacherTimer: 0,
  handoff: { active: false, changing: false, pending: false, turn: "", update() {}, disconnect() {}, reset() {} },
  replies: { expect() {}, hold() {}, heard() {} },
  tutorHeard() {},
  stopClip() {},
};
