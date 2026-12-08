// How the build writes the pages into public/ (vite.config.ts): each page of
// web/ as it is written, with the markup of the screens React draws in their
// sections. That markup is rendered in Node from web/src/prerender.tsx, which
// a second build makes into .prerender/prerender.js; the browser then hydrates it.

import { readFile, writeFile } from "node:fs/promises";

// React writes a screen's markup as JSX names it; the page's is written as HTML
// writes it, and each is the same to a browser: an attribute by its HTML name
// (novalidate, not noValidate), a true boolean or an empty data-* attribute bare
// (hidden, not hidden=""), an input that holds nothing with no value, and a
// void tag closed with " />". React also puts a preload of each image it draws
// before a screen's markup; the page's head already says what it loads first.
const HTML_NAMES = [
  "noValidate", "autoComplete", "inputMode", "enterKeyHint", "spellCheck", "maxLength", "minLength", "readOnly",
  "autoCapitalize", "autoCorrect", "formNoValidate", "contentEditable", "accessKey", "encType", "dateTime", "colSpan", "rowSpan",
];
const BOOLEAN = /\s(hidden|disabled|checked|selected|open|required|multiple|readonly|novalidate|inert|autofocus)=""/g;

/** React's markup of a screen, as the page's HTML writes it. */
export function asHtml(markup: string): string {
  return markup
    .replace(/<link rel="preload" as="image" href="[^"]*"\/>/g, "")
    .replace(new RegExp(`\\s(${HTML_NAMES.join("|")})=`, "g"), (_, name: string) => ` ${name.toLowerCase()}=`)
    .replace(BOOLEAN, " $1")
    .replace(/\s(data-[\w-]+)=""/g, " $1")
    .replace(/<(input|textarea)\b([^>]*?) value=""/g, "<$1$2")
    .replace(/(?<! )\/>/g, " />");
}

/**
 * Writes each page of `web` into `out`, with the markup `drawn` gives for each screen React draws at its
 * place (<!--app:id--> inside the screen's section). Fails if a place has no screen or a screen no place.
 */
export async function writePages(web: URL, out: URL, pages: readonly string[], drawn: Record<string, string>) {
  const placed = new Set<string>();
  for (const page of pages) {
    const html = (await readFile(new URL(page, web), "utf8")).replace(/<!--app:([\w-]+)-->/g, (_, id: string) => {
      const markup = drawn[id];
      if (markup === undefined) throw new Error(`${page} has a place for ${id}, a screen React does not draw`);
      placed.add(id);
      return asHtml(markup);
    });
    await writeFile(new URL(page, out), html);
  }
  for (const id of Object.keys(drawn)) if (!placed.has(id)) throw new Error(`${id} is drawn by React and has no place in a page`);
}
