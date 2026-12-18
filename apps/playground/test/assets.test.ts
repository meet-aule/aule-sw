import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";

import { fingerprint, keptUntilEdited, loadAssets, rewrite, stillFresh } from "../src/assets.ts";
import { readSettings } from "../src/config.ts";
import { createPlayground } from "../src/server.ts";
import { COMPLETE } from "./fixtures.ts";

const server = createPlayground(readSettings(COMPLETE));
let base = "";

before(async () => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/playground`;
});
after(() => server.close());

const YEAR = "public, max-age=31536000, immutable";
const versionOf = (text: string, name: string) =>
  text.match(new RegExp(`${name.replace(/\./g, "\\.")}\\?v=([0-9a-f]{12})`))?.[1];

// Regression from #618: a reader without JavaScript sees the link's original metadata.
test("the shared card and installation are already in the link's language before scripts run", async () => {
  for (const [tag, locale, card, image, description] of [
    ["EN-gb", "en-GB", "Your child practises maths by voice.", "og-brand-en", "Your AI tutor"],
    ["es", "es-PE", "Tu hijo practica matemática por voz.", "og-brand-es", "Tu tutor con IA"],
    ["unknown", "es-PE", "Tu hijo practica matemática por voz.", "og-brand-es", "Tu tutor con IA"],
  ]) {
    const response = await fetch(`${base}/?lang=${tag}`);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const html = await response.text();
    assert.ok(html.includes(`property="og:description" content="${card}"`), tag);
    assert.ok(html.includes(`property="og:image" content="https://meetaule.com/img/${image}`), tag);
    const href = html.match(/<link rel="manifest" href="([^"]+)"/)?.[1];
    assert.ok(href && /\.webmanifest\?v=[0-9a-f]{12}$/.test(href));
    const download = await fetch(`${base}/${href}`);
    assert.equal(download.headers.get("cache-control"), YEAR);
    const manifest = await download.json();
    assert.equal(manifest.lang, locale);
    assert.ok(manifest.description.startsWith(description));
    assert.ok(versionOf(JSON.stringify(manifest), "icon.svg"));
  }
});

test("a shared activity opens without signing in and includes the editable materials' licence", async () => {
  const query = "?activity=add-fractions&lang=en";
  const redirect = await fetch(new URL("/resources/" + query, base), { redirect: "manual" });
  assert.equal(redirect.status, 308);
  assert.equal(redirect.headers.get("location"), "/playground/resources" + query);
  const page = await fetch(base + "/resources" + query);
  assert.equal(page.status, 200);
  assert.equal(page.headers.get("set-cookie"), null);
  const html = await page.text();
  const code = versionOf(html, "resources.js");
  assert.ok(code);
  const module = await fetch(base + "/resources.js?v=" + code);
  const moduleSource = await module.text();
  const catalog = versionOf(moduleSource, "teaching-resources.js");
  assert.ok(catalog);
  const content = await fetch(base + "/teaching-resources.js?v=" + catalog);
  assert.equal(content.headers.get("cache-control"), YEAR);
  assert.match(await content.text(), /SPDX-License-Identifier: Apache-2.0/);
  const dataHash = versionOf(moduleSource, "teaching-content.js");
  assert.ok(dataHash);
  const data = await fetch(base + "/teaching-content.js?v=" + dataHash);
  assert.equal(data.headers.get("cache-control"), YEAR);
  assert.match(await data.text(), /"id":"add-fractions"/);
  const licence = await fetch(base + "/license.txt");
  assert.equal(await licence.text(), await readFile(new URL("../../../LICENSE", import.meta.url), "utf8"));
});

test("the page points at fingerprinted files, and those are kept for a year", async () => {
  const html = await (await fetch(`${base}/`)).text();

  const css = versionOf(html, "style.css");
  assert.ok(css, "the stylesheet is fingerprinted");
  const style = await fetch(`${base}/style.css?v=${css}`);
  assert.equal(style.status, 200);
  assert.equal(style.headers.get("cache-control"), YEAR);
  const text = await style.text();

  // The page's own fonts are the only files its stylesheet names, with the entry's logo for each palette (FIGMA.md D49).
  for (const name of ["fonts/sans.woff2", "fonts/sans-italic.woff2", "fonts/serif.woff2", "fonts/serif-italic.woff2", "fonts/caveat-semibold-latin.woff2"]) {
    const version = versionOf(text, name);
    assert.ok(version, `${name} is fingerprinted in the stylesheet`);
    const file = await fetch(`${base}/${name}?v=${version}`);
    assert.equal(file.headers.get("cache-control"), YEAR, name);
    assert.equal(fingerprint(Buffer.from(await file.arrayBuffer())), version, `${name}'s version is its hash`);
  }
  for (const name of ["aule-logo.svg", "aule-logo-dark.svg"]) {
    const version = versionOf(text, name);
    assert.ok(version, `${name} is fingerprinted in the stylesheet`);
    const file = await fetch(`${base}/${name}?v=${version}`);
    assert.equal(file.headers.get("cache-control"), YEAR, name);
    assert.equal(file.headers.get("content-type"), "image/svg+xml", name);
    assert.equal(fingerprint(Buffer.from(await file.arrayBuffer())), version, `${name}'s version is its hash`);
  }
  // The logo has one address, in the page's wordmarks and in the stylesheet, so it is fetched once.
  assert.equal(versionOf(html, "aule-logo.svg"), versionOf(text, "aule-logo.svg"));
  assert.equal(html.split("aule-logo.svg?v=").length - 1, html.split('class="wordmark"').length - 1, "every wordmark names the fingerprinted logo");
  for (const name of ["session-client.js", "wobnimo.js", "icon.svg", "apple-touch-icon.png", "manifest.webmanifest"]) {
    assert.ok(versionOf(html, name), `${name} is fingerprinted in the page`);
  }
});

test("a module has one address wherever it is named, so it runs once", async () => {
  const html = await (await fetch(`${base}/`)).text();
  // The page's chunks, as Vite builds them (vite.config.ts): the page names each one it loads or preloads.
  const version = Object.fromEntries(
    ["main.js", "language.js", "family.js", "app.js", "wobnimo.js"].map((name) => [name, versionOf(html, name)]),
  );
  for (const [name, hash] of Object.entries(version)) assert.ok(hash, `${name} is fingerprinted in the page`);
  // Each chunk names the others at the same address the page does, statically or as a dynamic import.
  const imports = {
    "main.js": ["language.js", "family.js", "app.js", "wobnimo.js"],
    "app.js": ["language.js", "family.js"],
    "family.js": ["language.js"],
  };
  for (const [name, wanted] of Object.entries(imports)) {
    const text = await (await fetch(`${base}/${name}?v=${version[name]}`)).text();
    for (const other of wanted) {
      assert.match(text, new RegExp(`["'\`]\\./${other.replace(".", "\\.")}\\?v=${version[other]}["'\`]`), `${name} imports ${other}`);
    }
  }
  const familyText = await (await fetch(`${base}/family.js?v=${version["family.js"]}`)).text();
  const content = versionOf(familyText, "teaching-content.js");
  assert.ok(content, "family.js imports the installation's activities at their fingerprint");
  const contentFile = await fetch(`${base}/teaching-content.js?v=${content}`);
  assert.equal(contentFile.headers.get("cache-control"), YEAR);
  await contentFile.arrayBuffer();

  const manifest = await (await fetch(`${base}/manifest.webmanifest?v=${versionOf(html, "manifest.webmanifest")}`)).text();
  assert.ok(versionOf(manifest, "icon.svg"), "the manifest's icon is fingerprinted");
});

test("without the right version a file is checked every time, and a match is a 304", async () => {
  const plain = await fetch(`${base}/style.css`);
  assert.equal(plain.headers.get("cache-control"), "no-cache");
  const etag = plain.headers.get("etag");
  assert.ok(etag);
  await plain.arrayBuffer();

  // An old page asking for an old version gets today's file, not kept.
  const stale = await fetch(`${base}/style.css?v=000000000000`);
  assert.equal(stale.headers.get("cache-control"), "no-cache");
  await stale.arrayBuffer();

  const again = await fetch(`${base}/style.css`, { headers: { "If-None-Match": etag } });
  assert.equal(again.status, 304);
  assert.match(again.headers.get("content-security-policy") ?? "", /default-src 'none'/);
  assert.equal(await again.text(), "");
});

test("every first-party module dependency is served at one fingerprinted address", async () => {
  const pending: URL[] = [];
  for (const page of ["/", "/docs", "/resources", "/foto"]) {
    const response = await fetch(base + page);
    assert.equal(response.status, 200);
    const html = await response.text();
    for (const [, path] of html.matchAll(/<script[^>]*type="module"[^>]*src="([^"]+)"/g)) {
      pending.push(new URL(path!, response.url));
    }
  }
  const visited = new Map<string, string>();
  while (pending.length) {
    const url = pending.pop()!;
    const hash = url.searchParams.get("v");
    assert.match(hash ?? "", /^[0-9a-f]{12}$/, `${url.pathname} has a fingerprint`);
    if (visited.has(url.pathname)) {
      assert.equal(hash, visited.get(url.pathname), `${url.pathname} runs only once`);
      continue;
    }
    visited.set(url.pathname, hash!);
    const response = await fetch(url);
    assert.equal(response.status, 200, url.pathname);
    assert.match(response.headers.get("content-type") ?? "", /javascript/);
    assert.equal(response.headers.get("cache-control"), YEAR, url.pathname);
    const body = await response.text();
    assert.equal(fingerprint(Buffer.from(body)), hash, url.pathname);
    // Imports as the build writes them: `from"./x.js"`, `import"./x.js"` and a dynamic `import(\`./x.js\`)`.
    for (const [, dependency] of body.matchAll(/\b(?:from|import)\s*\(?\s*["'`](\.\.?\/[^"'`\s]+\.js(?:\?[^"'`\s]*)?)["'`]/g)) {
      // The face's engine is the wobnimo package's bundle, served byte for byte (asserted above).
      if (!dependency!.startsWith("./wobnimo.js")) pending.push(new URL(dependency!, url));
    }
  }
  // Every chunk the build writes is reached from a page, the session's included.
  for (const chunk of ["main.js", "family.js", "app.js", "language.js", "teaching-resources.js", "teaching-content.js", "docs.js", "resources.js", "foto.js", "capture.js"]) {
    assert.ok(visited.has(new URL(`${base}/${chunk}`).pathname), `${chunk} is reachable from a page`);
  }
});

test("a page is never kept, not even asked for at its own hash", async () => {
  // Kept, Back after signing out would bring the signed-in page back whole,
  // and an address with the page's hash would pin it for a year.
  for (const path of ["/", "/guia"]) {
    const page = await fetch(`${base}${path}`);
    assert.equal(page.headers.get("cache-control"), "no-store", path);
    assert.equal(page.headers.get("etag"), null, path);
    const hash = fingerprint(Buffer.from(await page.arrayBuffer()));
    const pinned = await fetch(`${base}${path}?v=${hash}`);
    assert.equal(pinned.headers.get("cache-control"), "no-store", `${path}?v=<its hash>`);
    await pinned.arrayBuffer();
    const checked = await fetch(`${base}${path}`, { headers: { "If-None-Match": `"${hash}"` } });
    assert.equal(checked.status, 200, `${path} is sent whole`);
    await checked.arrayBuffer();
  }
});

test("answers about people are never kept", async () => {
  const account = await fetch(`${base}/api/account`);
  assert.equal(account.headers.get("cache-control"), "no-store");
  await account.arrayBuffer();
  const missing = await fetch(`${base}/nothing.png`);
  assert.equal(missing.status, 404);
  await missing.arrayBuffer();
});

test("rewrite versions whole names in quotes and url(), and nothing else", () => {
  const versions = new Map([
    ["app.js", "aaa"],
    ["paper.png", "bbb"],
  ]);
  assert.equal(rewrite(`<script src="app.js"></script>`, versions), `<script src="app.js?v=aaa"></script>`);
  assert.equal(rewrite(`import { x } from "./app.js";`, versions), `import { x } from "./app.js?v=aaa";`);
  assert.equal(rewrite("import(`./app.js`)", versions), "import(`./app.js?v=aaa`)");
  assert.equal(rewrite(`background: url("paper.png");`, versions), `background: url("paper.png?v=bbb");`);
  assert.equal(
    rewrite(`url(paper.png) url(./paper.png) url('paper.png')`, versions),
    `url(paper.png?v=bbb) url(./paper.png?v=bbb) url('paper.png?v=bbb')`,
  );
  assert.equal(rewrite(`"myapp.js" 'app.json' "app.jsx"`, versions), `"myapp.js" 'app.json' "app.jsx"`);
  assert.equal(rewrite(`// It stays at the bottom (app.js).`, versions), `// It stays at the bottom (app.js).`);
});

test("a script that names the stylesheet in a comment keeps its address when only the stylesheet changes", async () => {
  const dir = await mkdtemp(join(tmpdir(), "aule-assets-"));
  try {
    const sources = {
      "/app.js": { file: join(dir, "app.js"), type: "text/javascript; charset=utf-8" },
      "/style.css": { file: join(dir, "style.css"), type: "text/css; charset=utf-8" },
    };
    const own = new Set(["/app.js"]);
    const script = "// On a phone the button then stays at the bottom of the screen (style.css).\n";
    await writeFile(join(dir, "app.js"), script);
    await writeFile(join(dir, "style.css"), "main { color: black }\n");
    const first = await loadAssets(sources, own);
    await writeFile(join(dir, "style.css"), "main { color: brown }\n");
    const second = await loadAssets(sources, own);

    assert.notEqual(second.get("/style.css")?.hash, first.get("/style.css")?.hash);
    assert.equal(second.get("/app.js")?.hash, first.get("/app.js")?.hash, "families keep the script they have");
    assert.equal(second.get("/app.js")?.body.toString(), script);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("the files are read once, and again after an edit in their folder", async () => {
  const dir = await mkdtemp(join(tmpdir(), "aule-assets-"));
  const file = join(dir, "style.css");
  await writeFile(file, "black");
  let reads = 0;
  const kept = keptUntilEdited(dir, () => {
    reads += 1;
    return readFile(file, "utf8");
  });
  try {
    assert.equal(kept.get(), kept.get(), "asked twice, read once");
    assert.equal(await kept.get(), "black");
    assert.equal(reads, 1);

    await writeFile(file, "brown");
    // The system tells of the edit a moment later.
    let seen = await kept.get();
    for (let wait = 0; seen !== "brown" && wait < 150; wait += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      seen = await kept.get();
    }
    assert.equal(seen, "brown");
  } finally {
    kept.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("an ETag still matches when Cloudflare has marked it weak, or among others", () => {
  assert.equal(stillFresh('"abc"', '"abc"'), true);
  assert.equal(stillFresh('W/"abc"', '"abc"'), true);
  assert.equal(stillFresh('"x", W/"abc"', '"abc"'), true);
  assert.equal(stillFresh("*", '"abc"'), true);
  assert.equal(stillFresh('"abd"', '"abc"'), false);
  assert.equal(stillFresh(undefined, '"abc"'), false);
});
