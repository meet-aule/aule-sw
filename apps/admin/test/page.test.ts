// The console's pages: the one page Vite builds (public/), the sources it is
// built from (web/src) and what each screen draws. How they look is checked in
// a browser; what they must never do (inline code, a script or a font from
// elsewhere, HTML from a string, a log line, a way to send someone to an
// address of the request's choosing) is checked here, for the page, its
// stylesheet, every source and every screen.
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { test } from "node:test";

import type { HTMLElement, HTMLSelectElement } from "happy-dom";
import { open } from "./dom.ts";

const built = new URL("../public/", import.meta.url);
const web = new URL("../web/", import.meta.url);
const read = (dir: URL, name: string) => readFile(new URL(name, dir), "utf8");
const page = await read(built, "index.html");
const script = await read(built, "main.js");
const css = await read(built, "style.css");
const shell = await read(web, "index.html");
// Every source of the pages, by its path under web/src: TypeScript, TSX and CSS.
const sources = Object.fromEntries(
  await Promise.all(
    (await readdir(new URL("src/", web), { recursive: true }))
      .filter((name) => /\.(tsx?|css)$/.test(name))
      .map(async (name) => [name, await read(new URL("src/", web), name)] as const),
  ),
);
const code = Object.fromEntries(Object.entries(sources).filter(([name]) => /\.tsx?$/.test(name)));
/** A source as it runs: its comments, which speak of the console in prose, left out. */
const running = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
const styles = Object.fromEntries(Object.entries(sources).filter(([name]) => name.endsWith(".css")));

// The pages a person moves between, in the header's order: [its address, its link's words].
const NAVIGATION = [
  ["/", "Resumen"],
  ["/live", "En vivo"],
  ["/tutoring", "Tutorías"],
  ["/families", "Familias"],
  ["/plans", "Planes"],
  ["/orders", "Pedidos"],
  ["/passkeys", "Passkeys"],
];
// A family's page has the same header, with no link of its own.
const HEADED = [...NAVIGATION.map(([address]) => address), "/family"];
const ADDRESSES = [...HEADED, "/signin"];
/** A screen as it is drawn, with every request answered with an empty object. */
const drawn = (address: string) => open(address, { answer: () => ({ status: 200, body: {} }) });

test("the console is one page and its script, its stylesheet and its two drawings, and a screen for each address", async () => {
  assert.deepEqual((await readdir(built)).sort(), ["aule-logo.svg", "icon.svg", "index.html", "main.js", "style.css", "teacher-mic.js"]);
  assert.deepEqual((await readdir(new URL("src/screens/", web))).sort(), ["Families", "Family", "Live", "Orders", "Overview", "Passkeys", "Plans", "SignIn", "Tutoring"]);
  // Each address draws its own screen, named by its title; no other address draws anything.
  const titles: Record<string, string> = {};
  for (const address of [...ADDRESSES, "/nothing"]) titles[address] = (await drawn(address)).window.document.title;
  assert.deepEqual(titles, {
    "/": "Aule · Panel del equipo",
    "/live": "Aule · Panel del equipo · En vivo",
    "/tutoring": "Aule · Panel del equipo · Tutorías",
    "/families": "Aule · Panel del equipo · Familias",
    "/plans": "Aule · Panel del equipo · Planes",
    "/orders": "Aule · Panel del equipo · Pedidos",
    "/passkeys": "Aule · Panel del equipo · Passkeys",
    "/family": "Aule · Panel del equipo · Familia",
    "/signin": "Aule · Panel del equipo · Entrar",
    "/nothing": "Aule · Panel del equipo",
  });
  assert.equal((await drawn("/nothing")).window.document.getElementById("root")!.children.length, 0);
});

test("no inline script, style or handler in the page or in what a screen draws, and exactly one module of its own", async () => {
  for (const [name, html] of [["public/index.html", page], ["web/index.html", shell]]) {
    assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/, `${name}: inline script`);
    assert.doesNotMatch(html, /<style\b/, `${name}: style element`);
    assert.doesNotMatch(html, /\sstyle="/, `${name}: style attribute`);
    assert.doesNotMatch(html, /\son[a-z]+=/i, `${name}: inline handler`);
    assert.doesNotMatch(html, /<(base|iframe|object|embed|frame)\b/i, name);
    assert.doesNotMatch(html, /\saction=/, `${name}: a form goes nowhere`);
    assert.match(html, /<meta name="robots" content="noindex, nofollow" \/>/, `${name}: robots`);
    assert.match(html, /<html lang="es">/, name);
  }
  const loaded = [...page.matchAll(/<script([^>]*)>/g)].map(([, attributes]) => attributes);
  assert.deepEqual(loaded, [' type="module" crossorigin src="./main.js"'], "one module of its own, by a relative name");
  // React sets no style and no handler as an attribute; neither does a screen.
  for (const address of ADDRESSES) {
    for (const element of (await drawn(address)).window.document.querySelectorAll("*")) {
      const named = [...element.attributes].map(({ name }) => name);
      assert.ok(!named.some((name) => name === "style" || name.startsWith("on")), `${address}: ${element.tagName} ${named}`);
    }
  }
});

test("every reference is the console's own: no address of another site in the page, the stylesheet, a source or a screen", async () => {
  for (const [name, text] of [["index.html", page], ["style.css", css], ...Object.entries(sources)]) {
    assert.doesNotMatch(text, /\b(https?:|wss?:)|\/\/[a-z0-9.-]+\.[a-z]{2,}/i, name);
    assert.doesNotMatch(text, /@import|fonts\.googleapis|fonts\.gstatic|googletagmanager|posthog|analytics/i, name);
  }
  // The script's only addresses are React's: the names of the XML namespaces it draws in, and where its errors are explained.
  const addresses = new Set(script.match(/\b(?:https?|wss?):\/\/[^\s"'`)]*/g));
  assert.deepEqual([...addresses].sort(), [
    "http://www.w3.org/1998/Math/MathML",
    "http://www.w3.org/1999/xlink",
    "http://www.w3.org/2000/svg",
    "http://www.w3.org/XML/1998/namespace",
    "https://react.dev/errors/",
  ]);
  assert.doesNotMatch(script, /@import|fonts\.googleapis|fonts\.gstatic|googletagmanager|posthog|analytics/i);
  for (const [, reference] of page.matchAll(/\b(?:href|src)="([^"]*)"/g)) assert.match(reference, /^\.\/[a-z-]+\.(css|js|svg)$/, reference);
  const urls = [...css.matchAll(/url\(\s*["']?([^"')]+)/g)].map(([, url]) => url);
  assert.deepEqual(urls, ["fonts/serif.woff2", "fonts/sans.woff2"]);
  // What a screen links to is the console's own: one of its pages, or a family's page by its id.
  const links = new Set(NAVIGATION.map(([address]) => address));
  for (const address of ADDRESSES) {
    for (const element of (await drawn(address)).window.document.getElementById("root")!.querySelectorAll("[href], [src]")) {
      const reference = element.getAttribute("href") ?? element.getAttribute("src")!;
      assert.ok(links.has(reference) || reference === "?lang=en" || reference === "aule-logo.svg" || /^\/family\?id=[0-9a-f-]{36}$/.test(reference), `${address}: ${reference}`);
    }
  }
});

test("no source makes HTML from a string, runs a string as code, or logs", () => {
  for (const [name, text] of Object.entries(code).map(([name, text]) => [name, running(text)])) {
    for (const sink of [/\.innerHTML\b/, /\.outerHTML\b/, /insertAdjacentHTML/, /document\.write/, /\beval\s*\(/, /new\s+Function\b/, /setTimeout\(\s*["'`]/, /createContextualFragment/, /DOMParser/, /dangerouslySetInnerHTML/]) {
      assert.doesNotMatch(text, sink, `${name}: ${sink}`);
    }
    assert.doesNotMatch(text, /\bconsole\./, `${name} logs`);
    // A value from the platform is drawn as text, and nothing sets a style from code.
    assert.doesNotMatch(text, /\.style\b|\bstyle=\{|cssText|setAttribute\(\s*["'](style|on)/, name);
    assert.doesNotMatch(text, /localStorage|sessionStorage|document\.cookie|indexedDB/, `${name} keeps nothing in the browser`);
  }
});

test("a page sends people only to the console's fixed addresses, and never to one the request names", () => {
  const all = Object.values(code).join("\n");
  const moves = [...all.matchAll(/location\.(\w+)(\([^)]*\))?/g)].map(([whole]) => whole);
  assert.deepEqual([...new Set(moves)].sort(), ["location.pathname", "location.replace(homePath)", "location.replace(signInPath)", "location.search"]);
  for (const [name, text] of Object.entries(code)) {
    assert.doesNotMatch(text, /location\.(hash|href|assign)|document\.referrer|window\.open|\.assign\(|pushState/, name);
  }
  // Only the language, the search filters and a family ID are read. All three
  // are checked before use. The path only picks one of a fixed list of screens.
  for (const [name, text] of Object.entries(code)) {
    const reads = [...text.matchAll(/location\.search/g)].length;
    assert.equal(reads, ["language.ts", "screens/Families/Families.tsx", "screens/Family/Family.tsx"].includes(name) ? 1 : 0, name);
    if (reads) assert.match(text, /new URLSearchParams\(location\.search\)/, name);
    assert.equal([...text.matchAll(/location\.pathname/g)].length, name === "main.tsx" ? 1 : 0, name);
  }
  assert.match(code["main.tsx"], /const Screen = SCREENS\.get\(location\.pathname\.replace\(/);
  // «Familias» writes its filters into its own address, and nowhere else.
  const written = [...all.matchAll(/history\.replaceState\(([^;]*)\);/g)].map(([, args]) => args);
  assert.deepEqual(written, ['null, "", written ? `/families?${written}` : "/families"']);
  // Every link has a fixed destination. Only the validated ID and filters may
  // supply extra parameters, and only the literal language code may be added.
  const links = [...all.matchAll(/href=\{(.*?)\}(?=[ >])/g)].map(([, value]) => value);
  assert.deepEqual(links.sort(), [
    '`/family?id=${id}${english ? "&lang=en" : ""}`',
    'english ? `${address}?lang=en` : address',
    "familiesPath",
    "familiesPath",
    "switchTo",
  ]);
  assert.match(code["components/FamilyLink/FamilyLink.tsx"], /if \(typeof id !== "string" \|\| !FAMILY_ID\.test\(id\)\) return shown;\s*return <a href=/);
  const header = code["components/Page/Page.tsx"];
  assert.match(header, /const PAGES = \[\n(?:\s+\["\/[a-z]*", ui\.\w+\],\n){7}\] as const;/);
  assert.ok(header.includes('const switchTo = `?lang=${language}${languageParams ? "&" + languageParams : ""}`;'));
  const language = code["language.ts"];
  assert.ok(language.includes('new URLSearchParams(location.search).get("lang") === "en"'));
  assert.ok(language.includes('homePath = english ? "/?lang=en" : "/"'));
  assert.ok(language.includes('signInPath = english ? "/signin?lang=en" : "/signin"'));
  assert.ok(language.includes('familiesPath = english ? "/families?lang=en" : "/families"'));
  // Signed out on any data call, a page goes to the sign-in; signed in, the sign-in goes to the overview.
  assert.match(code["api.ts"], /if \(response\.status !== 401 && response\.status !== 403\) return false;\s*location\.replace\(signInPath\);/);
  for (const [name, text] of Object.entries(code)) {
    if (["api.ts", "screens/SignIn/SignIn.tsx"].includes(name)) continue;
    assert.doesNotMatch(text, /\bfetch\(/, `${name} asks the API only through api.ts`);
  }
  assert.match(code["screens/SignIn/SignIn.tsx"], /if \(status === 200\) return location\.replace\(homePath\);/);
});

test("the screens take nothing of each other, the sign-in nothing of the pages behind it, and the words touch no page", () => {
  const imports = (text: string) => [...text.matchAll(/\bfrom\s+"([^"]+)"/g)].map(([, from]) => from);
  for (const [name, text] of Object.entries(code)) {
    if (!name.startsWith("screens/")) continue;
    const [, screen] = name.split("/");
    for (const from of imports(text)) assert.ok(!from.includes("screens/") && !(from.startsWith("../") && !from.startsWith("../../")), `${name} imports ${from}`);
    assert.ok(imports(text).every((from) => !from.startsWith("./") || from.startsWith(`./${screen}`) || from === "./pilot.ts"), name);
  }
  // The sign-in takes nothing of the pages behind it: their data, words and plans; only the frame and a passkey's JSON.
  assert.deepEqual(imports(code["screens/SignIn/SignIn.tsx"]).sort(), [
    "../../api.ts",
    "../../components/Page/Page.tsx",
    "../../credential.ts",
    "../../language.ts",
    "./SignIn.module.css",
    "react",
    "react-dom",
  ]);
  // The words, the arithmetic, a passkey's JSON and the platform's shapes touch no page, so they are tested on their own.
  for (const pure of ["credential.ts", "labels.ts", "platform.ts", "screens/Overview/pilot.ts", "words/es.ts", "words/en.ts"]) {
    assert.doesNotMatch(code[pure].replace(/^\s*(\/\/|\*|\/\*\*).*$/gm, ""), /\bdocument\b|\blocation\b|\bfetch\b|\bwindow\b|\bnavigator\b/, pure);
    const allowed: Record<string, string[]> = {
      "labels.ts": ["./platform.ts", "./words/es.ts"],
      "screens/Overview/pilot.ts": ["../../words/es.ts"],
      "words/en.ts": ["./es.ts"],
    };
    assert.deepEqual(imports(code[pure]), allowed[pure] ?? [], pure);
  }
});

test("every page but the sign-in has the same header, with its own link marked", async () => {
  for (const address of HEADED) {
    const { document } = (await drawn(address)).window;
    const header = document.querySelector("main > header")!;
    assert.equal(header.querySelector("h1")!.textContent, "Panel del equipo", address);
    const nav = header.querySelector('nav[aria-label="Consola del equipo"]')!;
    const links = [...nav.querySelectorAll("a")].map((link) => [link.getAttribute("href"), link.textContent, link.getAttribute("aria-current") === "page"]);
    assert.deepEqual(links, NAVIGATION.map(([href, words]) => [href, words, href === address]), address);
    const signout = nav.lastElementChild;
    assert.ok(signout instanceof document.defaultView!.HTMLButtonElement);
    assert.equal(signout.id, "signout", address);
    assert.deepEqual([signout.tagName, signout.type, signout.textContent], ["BUTTON", "button", "Salir"], address);
    assert.equal(nav.querySelectorAll("a[aria-current]").length, address === "/family" ? 0 : 1, address);
  }
  const signin = (await drawn("/signin")).window.document;
  assert.equal(signin.querySelector("nav"), null);
  assert.equal(signin.getElementById("signout"), null);
});

test("every page has Aule's logo over the panel's title, once, and its cuy in the tab", async () => {
  for (const address of ADDRESSES) {
    const { document } = (await drawn(address)).window;
    // One image named «Aule», sized in the markup so the title does not move as it loads: not a heading, not a link.
    const [wordmark, title] = document.querySelector("main > header")!.children;
    assert.equal(wordmark.tagName, "P", address);
    assert.equal(wordmark.children.length, 2, address);
    assert.equal(wordmark.lastElementChild!.getAttribute("href"), "?lang=en", address);
    const logo = wordmark.firstElementChild!;
    assert.deepEqual(["src", "alt", "width", "height"].map((name) => logo.getAttribute(name)), ["aule-logo.svg", "Aule", "81", "40"], address);
    assert.equal(title.outerHTML, "<h1>Panel del equipo</h1>", address);
    assert.equal(document.querySelectorAll("img").length, 1, address);
  }
  assert.match(page, /<link rel="icon" href="\.\/icon\.svg" type="image\/svg\+xml" \/>/);
  assert.match(styles["components/Page/Page.module.css"], /\.page \.wordmark img \{\s*display: block;\s*width: auto;\s*height: 40px;\s*\}/);
  // The console is on paper only, so it has the logo with brown letters and no other.
  assert.match(styles["Theme.module.css"], /color-scheme: light;/);
  assert.doesNotMatch(Object.values(styles).join("") + css + page, /prefers-color-scheme|aule-logo-dark/);
  // Both files are drawings and nothing else: no script, no address, no picture inside, no palette of their own.
  for (const name of ["aule-logo.svg", "icon.svg"]) {
    const svg = await read(new URL("public/", web), name);
    assert.equal(svg, await read(built, name), `${name} is copied as it is`);
    // The icon also has the one rule that says which of its two drawings shows: its bolder one at 40 px or less, in a tab.
    const sizes = "<style>@media (max-width:40px){.full{display:none}.small{display:inline}}</style>";
    assert.equal(svg.split("<style").length - 1, name === "icon.svg" ? 1 : 0, name);
    assert.equal(svg.includes(sizes), name === "icon.svg", name);
    assert.deepEqual([...new Set([...svg.matchAll(/<([a-zA-Z][\w:-]*)/g)].map(([, tag]) => tag))].sort(), name === "icon.svg" ? ["g", "path", "style", "svg", "title"] : ["g", "path", "svg", "title"], name);
    assert.doesNotMatch(svg, /<script|\son[a-z]+\s*=|javascript:/i, `${name}: script`);
    assert.doesNotMatch(svg.replace('xmlns="http://www.w3.org/2000/svg"', ""), /https?:|\/\/|href|url\(|@import/i, `${name}: a reference`);
    assert.doesNotMatch(svg, /<image|data:|base64/i, `${name}: an embedded picture`);
    assert.doesNotMatch(svg.replace(sizes, ""), /<style|@media|prefers-color-scheme/i, `${name}: a palette of its own`);
  }
  assert.match(await read(new URL("public/", web), "aule-logo.svg"), /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 1502 745"/);
});

test("the overview is today's panel, moved as it was, with «Salir» where «Volver a Aule» was", async () => {
  const overview = await drawn("/");
  const { document } = overview.window;
  assert.equal(document.title, "Aule · Panel del equipo");
  assert.doesNotMatch(document.body.textContent, /Volver a Aule/);
  for (const id of ["build", "message", "overview", "figures", "days", "pilot", "pilot-zone", "pilot-message", "pilot-figures", "weeks", "sources"]) {
    assert.ok(document.getElementById(id), id);
  }
  for (const words of ["Últimos 14 días", "Familias del piloto", "Por semana de registro", "Por enlace", "Semana 4"]) {
    assert.ok(document.body.textContent.includes(words), words);
  }
  // The families moved to their own page; the overview counts them and links there.
  assert.equal(document.getElementById("families"), null);
  assert.equal(document.getElementById("filter"), null);
  const see = [...document.querySelectorAll("p > a")].find((link) => link.textContent === "Ver las familias");
  assert.equal(see?.getAttribute("href"), "/families");
  assert.equal(overview.asked[0].path, "/api/families?limit=1");
  // The meta tags are stamped by the server (src/build.ts).
  assert.match(page, /<meta name="aule-version" content="\{\{version\}\}" \/>/);
  assert.match(page, /<meta name="aule-commit" content="\{\{commit\}\}" \/>/);
});

test("the sign-in says the same thing whatever address is typed, in the panel's words", async () => {
  const { document } = (await open("/signin", { credentials: null })).window;
  const sent = document.getElementById("sent")!;
  assert.equal(sent.textContent, "Si es un correo del equipo, te enviamos un código de 12 letras y números. Vale 10 minutos.");
  for (const words of ["El código no es correcto o ya venció.", "Demasiados intentos. Espera unos minutos."]) {
    assert.ok(code["words/es.ts"].includes(words), words);
  }
  // The team's code has letters: a keyboard of digits could not type it, and a
  // box of its exact length would cut one pasted with a space. What it looks
  // like is said above the box, and tied to it.
  const box = document.getElementById("code")!;
  assert.deepEqual(
    ["autocomplete", "inputmode", "autocapitalize", "maxlength", "aria-describedby"].map((name) => box.getAttribute(name)),
    ["one-time-code", null, "characters", "32", "sent"],
  );
  assert.equal(sent.nextElementSibling!.outerHTML, '<label for="code">Código</label>');
  assert.equal(document.getElementById("email")!.getAttribute("type"), "email");
  // What is sent, the address and the code and nothing else, is test/signin-page.test.ts's.
});

test("the stylesheets carry the panel's look on the playground's paper, with only the upright fonts", () => {
  assert.match(styles["Theme.module.css"], /--bg: #f5f2ea;/);
  assert.match(styles["Theme.module.css"], /--sans: "Inter"/);
  for (const [name, rule] of [
    ["Theme.module.css", "[hidden] {"],
    ["Theme.module.css", ":focus-visible {"],
    ["components/Page/Page.module.css", ".page {"],
    ["components/Page/Page.module.css", ".build {"],
    ["components/Page/Page.module.css", ".message {"],
    ["screens/Overview/Overview.module.css", ".figures {"],
    ["screens/Overview/Overview.module.css", ".pilot th,"],
  ]) {
    assert.ok(styles[name].includes(rule), `${name}: ${rule}`);
  }
  assert.doesNotMatch(Object.values(styles).join("") + css, /font-style: ?italic/);
  assert.deepEqual([...css.matchAll(/font-style:\s*(\w+)/g)].map(([, style]) => style), ["normal", "normal"]);
});

test("«Familias» and a family's page say what they are, in the panel's words", async () => {
  const families = (await drawn("/families")).window.document;
  const search = families.getElementById("q")!;
  assert.deepEqual(["type", "placeholder", "aria-label", "maxlength"].map((name) => search.getAttribute(name)), [
    "search",
    "Buscar por correo o nombre",
    "Buscar por correo o nombre",
    "100",
  ]);
  assert.deepEqual([...families.querySelector<HTMLSelectElement>('select#source')!.options].map((option) => [option.value, option.textContent]), [["", "Todos los enlaces"]]);
  assert.deepEqual([...families.querySelector<HTMLSelectElement>('select#status')!.options].map((option) => [option.value, option.textContent]), [
    ["", "Todos los planes"],
    ["trial", "Prueba"],
    ["diagnosis", "Solo diagnóstico"],
    ["card_trial", "Prueba con tarjeta"],
    ["paid", "Pagado"],
    ["granted", "Regalado"],
    ["none", "Sin plan"],
    ["team", "Equipo"],
    ["free", "Gratis ilimitado"],
    ["waitlist", "En espera de la beta"],
  ]);
  const family = (await drawn("/family")).window.document;
  for (const page of [families, family]) {
    assert.match(page.body.textContent, /Con la beta abierta, las familias no necesitan aprobación del equipo/);
  }
  assert.equal(family.querySelector("main > header")!.nextElementSibling!.innerHTML, '<a href="/families">← Familias</a>');
  for (const words of ["Adultos", "Alumnos", "Plan", "Sesiones", "Avisos", "Más sesiones", "Más avisos", "Regalar plan", "Quitar plan"]) {
    assert.ok(family.body.textContent.includes(words), words);
  }
  // A notice is listed by its kind and date: the page has no place for its words.
  assert.ok(family.body.textContent.includes("Lo que se le envió a la familia: el tipo y cuándo, nunca el texto."));
});

test("only «Passkeys» makes a passkey, with the browser's own dialog and nothing of another site", async () => {
  const all = Object.values(code).join("\n");
  for (const [name, text] of Object.entries(code)) {
    const creates = [...text.matchAll(/navigator\.credentials\.create\(/g)].length;
    assert.equal(creates, name === "screens/Passkeys/Passkeys.tsx" ? 1 : 0, name);
  }
  assert.match(code["screens/Passkeys/Passkeys.tsx"], /navigator\.credentials\.create\(\{ publicKey: PublicKeyCredential\.parseCreationOptionsFromJSON\(publicKey\) \}\)/);
  // The browser's own picker: never the address field's autofill, and no library.
  assert.doesNotMatch(all, /mediation|conditional/);
  // The ceremony stays in its HttpOnly cookie: no source of the pages names it.
  assert.doesNotMatch(all, /ceremony/i);
  const { document } = (await open("/passkeys", { credentials: null })).window;
  for (const words of [
    "Tus passkeys",
    "Crear passkey",
    "passkey (llave de acceso)",
    "Todavía no tienes passkeys.",
    "Este navegador no puede crear passkeys.",
    "Tienes 10 passkeys, el máximo.",
  ]) {
    assert.ok(document.body.textContent.includes(words), words);
  }
  // Before anyone tries, the page says a passkey wants a recent sign-in.
  assert.match(document.body.textContent, /Para crear una, tienes que haber entrado al panel en\s+los últimos 15 minutos\./);
  assert.equal(document.getElementById("label")!.getAttribute("maxlength"), "60");
  // What it sends, and what it says of each outcome, is test/passkeys.test.ts's.
});

test("only the sign-in signs in with a passkey, with the browser's own picker, and says so in the panel's words", async () => {
  for (const [name, text] of Object.entries(code)) {
    const gets = [...text.matchAll(/navigator\.credentials\.get\(/g)].length;
    assert.equal(gets, name === "screens/SignIn/SignIn.tsx" ? 1 : 0, name);
  }
  const signin = code["screens/SignIn/SignIn.tsx"];
  assert.match(signin, /navigator\.credentials\.get\(\{ publicKey: PublicKeyCredential\.parseRequestOptionsFromJSON\(publicKey\) \}\)/);
  assert.match(signin, /if \(finished\.status === 200\) return location\.replace\(homePath\);/);
  const { document } = (await open("/signin", { credentials: null })).window;
  const box = document.querySelector<HTMLElement>("#passkey-box")!;
  assert.equal(box.hidden, true);
  assert.equal(box.firstElementChild!.outerHTML, '<button type="button" id="passkey">Entrar con passkey</button>');
  // The lead the page has speaks of the code alone; where a passkey can be used it says both (test/signin-page.test.ts).
  assert.equal(document.getElementById("lead")!.textContent, "Entra con tu correo del equipo de Aule. Te enviamos un código.");
  // Where a passkey is made, and what a passkey is in the browsers' own words.
  assert.ok(document.body.textContent.includes("¿Aún no tienes una passkey (llave de acceso)? Entra con tu correo y créala en «Passkeys»."));
});

test("«Regalar plan» is a native modal dialog on both pages that grant, named by its title, with a way out", async () => {
  for (const address of ["/families", "/family"]) {
    const { document } = (await drawn(address)).window;
    // The browser gives the modal its role, keeps focus inside and returns it: nothing of that by hand.
    const dialog = document.getElementById("grant-dialog")!;
    assert.deepEqual([dialog.tagName, dialog.getAttribute("aria-labelledby")], ["DIALOG", "grant-title"], address);
    const form = dialog.firstElementChild!;
    assert.deepEqual([form.id, form.getAttribute("method"), form.hasAttribute("novalidate")], ["grant-form", "dialog", true], address);
    assert.equal(document.querySelectorAll('[role="dialog"], [aria-modal]').length, 0, address);
    const cancel = [...form.querySelectorAll("button")].find((button) => button.textContent === "Cancelar");
    assert.ok(cancel);
    assert.deepEqual([cancel.type, cancel.value, cancel.hasAttribute("formnovalidate")], ["submit", "cancel", true], address);
    assert.equal(document.querySelector('label[for="grant-days"]')!.nextElementSibling!.id, "grant-days", address);
  }
  // Opened, the days' box has the focus, as its autofocus gave it.
  const opened = await open("/families", {
    answer: (path) => ({ status: 200, body: path.startsWith("/api/families?") ? { families: [{ id: "01a1f5f4-ede7-7028-a524-9d8e2f36b92d", name: "Quispe" }], total: 1 } : {} }),
  });
  await opened.$("families").children[0].children.at(-1)!.children[0].fire("click");
  assert.equal(opened.$("grant-dialog").open, true);
  assert.equal(opened.$("grant-days").focused, true);
  assert.match(code["components/Grant/Grant.tsx"], /dialog\.current\?\.showModal\(\)/);
  assert.doesNotMatch(code["components/Grant/Grant.tsx"], /\.show\(\)|setAttribute\("open"/);
  assert.match(styles["Theme.module.css"], /dialog:modal \{ overscroll-behavior: contain; \}/);
});

test("«Planes» labels every field above it, and says a plan is turned off, never deleted", async () => {
  const { document } = (await drawn("/plans")).window;
  for (const id of ["tier-name", "tier-id", "tier-price", "tier-hours", "tier-sessions", "tier-position"]) {
    const label = document.querySelector(`label[for="${id}"]`);
    assert.ok(label);
    const box = label.nextElementSibling!;
    assert.deepEqual([box.tagName, box.id, box.getAttribute("aria-describedby")], ["INPUT", id, `${id}-hint`], id);
    assert.deepEqual([box.nextElementSibling!.tagName, box.nextElementSibling!.id], ["P", `${id}-hint`], id);
  }
  const active = document.getElementById("tier-active")!;
  assert.equal(active.getAttribute("type"), "checkbox");
  assert.equal(active.nextElementSibling!.getAttribute("for"), "tier-active");
  const lead = document.getElementById("tiers-title")!.nextElementSibling!.textContent;
  assert.doesNotMatch(lead, /beta cerrada/i);
  assert.match(lead, /Los planes no se eliminan\. Si desactivas uno, deja de ofrecerse/);
  assert.match(lead, /las familias\s+que ya lo tienen lo conservan/);
  assert.doesNotMatch(code["screens/Plans/Plans.tsx"], /"DELETE"|\/delete/);
});

test("every radius is the theme's, with its corner's shape beside it", () => {
  // Source check kept: a browser draws one without the other with no error. The playground's Theme.module.css says how they go together.
  let read = 0;
  for (const [name, text] of Object.entries(styles)) {
    for (const [, body] of text.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/\{([^{}]*)\}/g)) {
      for (const [, radius] of body.matchAll(/border-(?:[a-z-]+-)?radius:\s*([^;]+)/g)) {
        read += 1;
        if (radius === "0") continue;
        assert.equal(radius, "var(--radius)", name);
        assert.match(body, /corner-shape: var\(--corner-shape\);/, name);
      }
    }
  }
  assert.ok(read > 10, `${read} radii read`);
  // The build keeps both sides: the round corner, and the continuous one where a browser draws it.
  assert.match(css, /--corner:\s*1;\s*--corner-shape:\s*round/);
  assert.match(css, /@supports \(corner-shape:\s*superellipse\(1\.78\)\)\s*\{\s*:root\s*\{\s*--corner:\s*1\.6;\s*--corner-shape:\s*superellipse\(1\.78\)/);
});
