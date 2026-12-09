import { BuildMetadata, Footer, Metadata } from "./Document.tsx";
import { EnglishGuide } from "./EnglishGuide.tsx";
import { SpanishGuide } from "./SpanishGuide.tsx";

export function FamilyGuide({ language }: { language: "en" | "es" }) {
  const english = language === "en";
  const other = english ? "es" : "en";
  const alternate = english ? "guia" : "guide";
  return (
    <html lang={language} data-surface="paper">
      <head>
        <Metadata />
        <meta name="robots" content="noindex, nofollow" />
        <BuildMetadata />
        <title>{english ? "Aule · A guide for families" : "Aule · Guía para familias"}</title>
        <meta name="description" content={english
          ? "How to sign in to Aule, what tutoring costs and what your child needs for their first session."
          : "Cómo entrar a Aule, cuánto cuesta la tutoría y qué necesita tu hijo para su primera sesión."} />
        <meta name="theme-color" content="#f5f2ea" />
        <link rel="icon" href="icon.svg" type="image/svg+xml" />
        <link rel="apple-touch-icon" href="apple-touch-icon.png" />
        <link rel="alternate" hrefLang={other} href={alternate} />
        <link rel="stylesheet" href="style.css" />
      </head>
      <body>
        <main className="guide">
          <header className="guide-head">
            <p className="wordmark"><img src="aule-logo.svg" alt="Aule" width="81" height="40" /></p>
            <a className="link" href={alternate} hrefLang={other} lang={other}>{english ? "Español" : "English"}</a>
          </header>
          {english ? <EnglishGuide /> : <SpanishGuide />}
        </main>
        <Footer language={language} />
      </body>
    </html>
  );
}
