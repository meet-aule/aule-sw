import styles from "../Playground.module.css";
import { Fragment } from "preact";
import { SCREENS } from "../steps.ts";
import { components } from "./screen-components.ts";
import { FamilySidebar } from "../components/FamilySidebar/FamilySidebar.tsx";
import { Metadata, BuildMetadata, Footer, comment } from "./Document.tsx";

export function Playground() {
  return (
    <html lang="es" data-surface="paper">
      <head>
        <Metadata />
        <meta name="robots" content="noindex, nofollow" />

        <BuildMetadata />
        <title data-i18n="page.title">Aule · Tu tutor con IA</title>
        <meta name="description" content="Aule, el tutor con IA que conversa por voz con tu hijo y practica matemática sin darle la respuesta." data-i18n-attr="content:page.description" />
        <meta name="theme-color" content="#f5f2ea" />
        {/* A shared link's card (Facebook, WhatsApp): crawlers run no script, so they read the Spanish written here;
            language.js rewrites it like the description. Few words, and the public site's brand image. */}
        <meta property="og:type" content="website" />
        <meta property="og:site_name" content="Aule" />
        <meta property="og:title" content="Aule · Tu tutor con IA" data-i18n-attr="content:page.title" />
        <meta property="og:description" content="Tu hijo practica matemática por voz." data-i18n-attr="content:page.card" />
        <meta property="og:image" content="https://meetaule.com/img/og-brand-es-v8.png" data-i18n-attr="content:page.card_image" />
        <meta property="og:image:width" content="1200" />
        <meta property="og:image:height" content="630" />
        <meta property="og:image:alt" content="Aule. Un tutor que te ayuda a pensar." data-i18n-attr="content:page.card_image_alt" />
        <meta name="twitter:card" content="summary_large_image" />
        <link rel="icon" href="icon.svg" type="image/svg+xml" />
        <link rel="apple-touch-icon" href="apple-touch-icon.png" />
        <link rel="manifest" href="manifest.webmanifest" />
        <link rel="stylesheet" href="style.css" />
        <link rel="preload" as="font" type="font/woff2" href="fonts/sans.woff2" crossOrigin="anonymous" />
        <link rel="preload" as="font" type="font/woff2" href="fonts/serif.woff2" crossOrigin="anonymous" />

        <link rel="modulepreload" href="language.js" />
        <link rel="modulepreload" href="family.js" />
        <link rel="modulepreload" href="app.js" />
        <link rel="modulepreload" href="wobnimo.js" />
      </head>
      <body>
        <FamilySidebar />
        <main>
          {Object.entries(SCREENS).map(([id, screen]) => {
            const Screen = components[id];
            const entry = id === "p01" || id === "p03";
            return (
              <Fragment key={id}>
                {comment(`Figma: ${screen.code || "web-only"} ${screen.name} · ${screen.nodes.join(" / ")}`)}
                <section className={entry ? "screen entry" : "screen"} data-screen={id} data-surface={screen.surface}
                  hidden aria-labelledby={id === "session-end" ? "ended-title" : id + "-title"}>
                  <Screen />
                </section>
              </Fragment>
            );
          })}

          <div className="entry-picture face-box">
            <wobnimo-mascot id="entry-face" character="mochi" state="celebrating" floor="0" aria-hidden="true"></wobnimo-mascot>
          </div>
        </main>

        <p id="message" className="message" role="alert" hidden></p>
        <div id="audio"></div>

        {/* The device panel's four greys (.board.device). No session draws with them (FIGMA.md D69): the board
             gallery reads this filter from the built page (evals/board/gallery.ts). */}
        <svg width="0" height="0" aria-hidden="true" focusable="false" className={styles.filters}>
          <filter id="four-greys" color-interpolation-filters="sRGB">
            <feColorMatrix type="saturate" values="0" />
            <feComponentTransfer>
              <feFuncR type="discrete" tableValues="0 0.541 0.541 1" />
              <feFuncG type="discrete" tableValues="0 0.541 0.541 1" />
              <feFuncB type="discrete" tableValues="0 0.541 0.541 1" />
            </feComponentTransfer>
          </filter>
        </svg>

        <div id="cookies" className="cookie-notice" role="region" aria-label="Aviso de cookies" data-i18n-attr="aria-label:cookies.label" hidden>
          <p>
            <span data-i18n="cookies.text">Solo cookies propias y necesarias, nada de publicidad: tu cuenta, tu sesión y, si te invitaron, tu enlace hasta que entres.</span>{" "}
            <a href="https://meetaule.com/legal/privacy#cookies" data-i18n="cookies.policy">Política de cookies</a>
          </p>

          <button type="button" className="small" id="cookies-ok" data-i18n="cookies.ok">Entendido</button>
        </div>

        <Footer session />

        <svg className={styles.filters} width="0" height="0" aria-hidden="true" focusable="false">
          <filter id="flat" color-interpolation-filters="sRGB">
            <feComponentTransfer>
              <feFuncR type="discrete" tableValues="0 0.2 0.4 0.6 0.8 1" />
              <feFuncG type="discrete" tableValues="0 0.2 0.4 0.6 0.8 1" />
              <feFuncB type="discrete" tableValues="0 0.2 0.4 0.6 0.8 1" />
              <feFuncA type="discrete" tableValues="0 1" />
            </feComponentTransfer>
          </filter>
        </svg>

        <script type="module" src="main.js"></script>
        <script src="session-client.js" defer></script>
      </body>
    </html>
  );
}
