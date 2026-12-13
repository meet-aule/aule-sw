// The page a phone opens from the QR on a session's screen, <base path>/foto#<code>
// (README.md, «A photo from a phone»): Aule's logo, the phone's own camera, the
// photo, and a button to send it (phone-photo-page.ts). It is the same for
// everyone and holds nothing of the child or the session; the server sends it
// with a policy of its own (src/server.ts PHONE_PAGE).
import photoStyles from "./PhonePhoto.module.css";
import { wordsIn } from "../i18n.ts";
import { BuildMetadata, Metadata } from "./Document.tsx";

// The markup is Spanish, and language.ts writes it in the phone's language.
const say = (key: string) => wordsIn("es", key);

export function PhonePhoto() {
  return (
    <html lang="es" data-surface="paper">
      <head>
        <Metadata />
        <meta name="robots" content="noindex, nofollow" />
        <meta name="referrer" content="no-referrer" />
        <BuildMetadata />
        <title data-i18n="phone.tab">{say("phone.tab")}</title>
        <meta name="theme-color" content="#f5f2ea" />
        <link rel="icon" href="icon.svg" type="image/svg+xml" />
        <link rel="stylesheet" href="style.css" />
        <link rel="stylesheet" href="foto.css" />
        <link rel="modulepreload" href="language.js" />
        <link rel="modulepreload" href="capture.js" />
      </head>
      <body>
        <main className={photoStyles.photoPage}>
          <header className={photoStyles.photoHead}>
            <img src="aule-logo.svg" alt="Aule" width="81" height="40" />
          </header>
          <h1 className={photoStyles.photoTitle} data-i18n="phone.title">{say("phone.title")}</h1>
          <p className={photoStyles.photoSaid} id="photo-said" role="status"></p>
          <canvas className={photoStyles.photoPreview} id="photo-preview" role="img" aria-label={say("phone.preview")}
            data-i18n-attr="aria-label:phone.preview" hidden></canvas>
          {/* Its own box so it can sit at the bottom of a phone's screen, where a thumb is. */}
          <div className={photoStyles.photoActions}>
            <button type="button" className="primary" id="photo-take" data-i18n="phone.take">{say("phone.take")}</button>
            <button type="button" className="primary" id="photo-send" data-i18n="phone.send" hidden>{say("phone.send")}</button>
            <button type="button" className="primary" id="photo-retry" data-i18n="phone.retry" hidden>{say("phone.retry")}</button>
            <button type="button" className="link" id="photo-again" data-i18n="phone.again" hidden>{say("phone.again")}</button>
            <input type="file" id="photo-file" accept="image/*" capture="environment" hidden />
          </div>
        </main>
        <script type="module" src="foto.js"></script>
      </body>
    </html>
  );
}
