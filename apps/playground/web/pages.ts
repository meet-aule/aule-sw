// How the build writes the pages into public/ (vite.config.ts): each page of
// web/ as it is written, with the markup of the screens Preact draws in their
// sections. That markup is rendered in Node from web/src/prerender.tsx, which
// a second build makes into .prerender/prerender.js; the browser then hydrates it.

import { readFile, writeFile } from "node:fs/promises";

// Use the page's existing HTML spelling for empty fields and void elements.
function asHtml(markup: string): string {
  return markup
    .replace(/<(input|textarea)\b([^>]*?) value(?=\s|\/?>)/g, "<$1$2")
    .replace(/(?<! )\/>/g, " />");
}

/**
 * Writes each page of `web` into `out`, with the markup `drawn` gives for each screen Preact draws at its
 * place (<!--app:id--> inside the screen's section). Fails if a place has no screen or a screen no place.
 */
export async function writePages(web: URL, out: URL, pages: readonly string[], drawn: Record<string, string>) {
  const placed = new Set<string>();
  for (const page of pages) {
    const html = (await readFile(new URL(page, web), "utf8")).replace(/<!--app:([\w-]+)-->/g, (_, id: string) => {
      const markup = drawn[id];
      if (markup === undefined) throw new Error(`${page} has a place for ${id}, a screen Preact does not draw`);
      placed.add(id);
      return asHtml(markup);
    });
    await writeFile(new URL(page, out), html);
  }
  for (const id of Object.keys(drawn)) if (!placed.has(id)) throw new Error(`${id} is drawn by Preact and has no place in a page`);
}
