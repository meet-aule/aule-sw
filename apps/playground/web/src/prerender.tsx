// The build writes these documents before the server stamps and fingerprints them.
// The browser attaches controls to the existing screen markup on first use.
import type { VNode } from "preact";
import { renderToString } from "preact-render-to-string";
import { writtenIn } from "./hooks.ts";
import { LANGUAGES, SOURCE } from "./i18n.ts";
import manifest from "./ssr/manifest.json";
import { Documentation } from "./pages/Documentation.tsx";
import { FamilyGuide } from "./pages/FamilyGuide.tsx";
import { PhonePhoto } from "./pages/PhonePhoto.tsx";
import { Playground } from "./pages/Playground.tsx";
import { Resources } from "./pages/Resources.tsx";
import { unsubscribePages } from "./pages/Unsubscribe.tsx";
import { components } from "./pages/screen-components.ts";
import { Entry } from "./screens/Entry/Entry.tsx";
import { DrawnAs, type Opened } from "./screens/Entry/opened.ts";

export function screens(language: string = SOURCE): Record<string, string> {
  return writtenIn(language, () => Object.fromEntries(Object.entries(components).map(([id, Screen]) => [id, renderToString(<Screen />)])));
}

/** The entry as it shows where it was opened (FIGMA.md D60), for the tests: the page's markup is the entry as written. */
export function entryOpened(opened: Opened, language: string = SOURCE): string {
  return writtenIn(language, () => renderToString(<DrawnAs.Provider value={opened}><Entry /></DrawnAs.Provider>));
}

function documentHtml(page: VNode): string {
  const markup = renderToString(page)
    .replace(/<(input|textarea)\b([^>]*?) value(?=\s|\/?>)/g, "<$1$2")
    .replace(/(?<! )\/>/g, " />");
  return "<!doctype html>\n" + markup + "\n";
}

export function documents(): Record<string, string> {
  return {
    "index.html": documentHtml(<Playground />),
    "index-en.html": documentHtml(<Playground language="en" />),
    ...Object.fromEntries(Object.values(LANGUAGES).map(({ language, page }) => [
      page.manifest, JSON.stringify({ ...manifest, lang: language.locale, description: page.install }),
    ])),
    "docs.html": documentHtml(<Documentation />),
    "resources.html": documentHtml(<Resources />),
    "guia.html": documentHtml(<FamilyGuide language="es" />),
    "guide.html": documentHtml(<FamilyGuide language="en" />),
    "foto.html": documentHtml(<PhonePhoto />),
    "unsubscribe-pages.json": JSON.stringify(unsubscribePages()),
  };
}
