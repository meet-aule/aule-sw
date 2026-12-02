// The page's scripts are browser code with no exports for most of what they do,
// so a behavioural test takes the functions it needs from the file and runs them
// with node:vm against stand-ins (see lobby-entry.test.mjs, camera-aim.test.mjs).
// Only the function's name and that it is declared at the top level are relied
// on, never the words inside it.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const pub = new URL("../../public/", import.meta.url);

/** A script of public/, as text. */
export const pageScript = (name) => readFile(new URL(name, pub), "utf8");

/** The top-level `function name(…) { … }` (async or not) of a script, as written there. */
export function functionSource(text, name) {
  const found = text.match(new RegExp(`(?:^|\\n)((?:async )?function\\*? ${name}\\([^]*?\\n\\})`))?.[1];
  assert.ok(found, `function ${name}`);
  return found;
}

/** Several top-level functions of a script, joined so they can be run together. */
export const functionsSource = (text, names) => names.map((name) => functionSource(text, name)).join("\n");

/** The value of a top-level `const NAME = <number>;` of a script. */
export function numberConstant(text, name) {
  const found = text.match(new RegExp(`\\nconst ${name} = ([\\d_.]+);`))?.[1];
  assert.ok(found, `const ${name}`);
  return Number(found.replaceAll("_", ""));
}
