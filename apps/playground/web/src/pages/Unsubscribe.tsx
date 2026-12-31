import { renderToString } from "preact-render-to-string";
import { wordsIn } from "../i18n.ts";
import css from "./Unsubscribe.module.css?inline";
import { messages, type NoticePage } from "./notice-messages.ts";

function Unsubscribe({ language, page }: { language: "es" | "en"; page: NoticePage }) {
  const [title, detail] = messages[language][page];
  return (
    <html lang={language}>
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width,initial-scale=1" />
        <title>{title} · Aule</title>
        <style>{css}</style>
      </head>
      <body>
        <main>
          <p>Aule</p>
          <h1>{title}</h1>
          <p>{detail}</p>
          {(page === "confirm" || page === "confirm_classes") && (
            <form method="post">
              <input type="hidden" name="List-Unsubscribe" value="One-Click" />
              <button>{wordsIn(language, "footer.unsubscribe")}</button>
            </form>
          )}
        </main>
      </body>
    </html>
  );
}

export function unsubscribePages() {
  return Object.fromEntries((["es", "en"] as const).map(language => [
    language,
    Object.fromEntries((Object.keys(messages[language]) as NoticePage[]).map(page => [
      page, "<!doctype html>" + renderToString(<Unsubscribe language={language} page={page} />),
    ])),
  ]));
}
