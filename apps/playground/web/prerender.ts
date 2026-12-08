// Writes the pages into public/, beside the scripts Vite has built there
// (vite.config.ts): each page of web/ as it is written.

import { readFile, writeFile } from "node:fs/promises";

const web = new URL("./", import.meta.url);
const pub = new URL("../public/", import.meta.url);

for (const page of ["index.html", "docs.html", "resources.html"]) {
  await writeFile(new URL(page, pub), await readFile(new URL(page, web), "utf8"));
}
