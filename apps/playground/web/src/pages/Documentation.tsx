import documentationStyles from "./Documentation.module.css";
import { BuildMetadata, Footer, Metadata } from "./Document.tsx";

const fractionBarsExample = `{
  "kind": "fraction_bars",
  "title": "¿Cuál es mayor?",
  "fractions": [
    { "numerator": 1, "denominator": 2 },
    { "numerator": 2, "denominator": 4, "label": "2/4" }
  ]
}`;

export function Documentation() {
  return (
    <html lang="es" data-surface="paper">
      <head>
        <Metadata />
        <BuildMetadata />
        <title data-i18n="docs.title">Documentación de Aule</title>
        <link rel="icon" href="icon.svg" type="image/svg+xml" />
        <link rel="stylesheet" href="style.css" />
        <link rel="stylesheet" href="docs.css" />
        <link rel="modulepreload" href="language.js" />
      </head>
      <body className={documentationStyles.docsPage}>
        <a className={documentationStyles.docsSkip} href="#article" data-i18n="docs.skip">Saltar al contenido</a>
        <header className="docs-header">
          <div className={documentationStyles.docsHeaderInner}>
            <a className={documentationStyles.docsBrand} href="docs" data-language-link="">
              <img src="aule-logo.svg" alt="Aule" width="81" height="40" />
              <span data-i18n="docs.brand">Documentación</span>
              <span className={documentationStyles.docsBrandShort} aria-hidden="true">Docs</span>
            </a>
            <button type="button" className="docs-search-trigger" id="docs-search-trigger" aria-haspopup="dialog" aria-controls="docs-search" data-i18n-attr="aria-label:docs.search" hidden>
              <span className={documentationStyles.docsSearchIcon} aria-hidden="true"></span>
              <span className={documentationStyles.docsSearchLabel} data-i18n="docs.search">Buscar en la documentación</span>
              <kbd id="docs-shortcut" aria-hidden="true"></kbd>
            </button>
            <div className={documentationStyles.docsHeaderActions}>
              <div className="language" data-language="" hidden></div>
              <a className={documentationStyles.docsHome} href="./" data-language-link=""><span data-i18n="docs.home">Abrir Aule</span><span aria-hidden="true">→</span></a>
            </div>
          </div>
        </header>
        <div className={documentationStyles.docsLayout}>
          <button type="button" className={documentationStyles.docsMenuToggle} id="docs-toggle" aria-expanded="false" aria-controls="docs-navigation" hidden>
            <span data-i18n="docs.menu">Índice de documentación</span><span aria-hidden="true">⌄</span>
          </button>
          <div className="docs-navigation" id="docs-navigation">
            <nav className={documentationStyles.docsLibrary} aria-labelledby="explore-label">
              <h2 id="explore-label" data-i18n="docs.browse">Explorar</h2>
              <a href="docs" aria-current="page" data-language-link="" data-i18n="docs.overview">Cómo usar Aule</a>
              <a href="guia" data-family-guide="" data-i18n="docs.families">Guía para familias</a>
              <a href="resources" data-language-link="" data-i18n="docs.resources">Actividades de fracciones</a>
            </nav>
            <nav className={documentationStyles.contents} aria-labelledby="contents-label">
              <h2 id="contents-label" data-i18n="docs.contents">En esta página</h2>
              <a href="#first-session" data-i18n="docs.first">Primera tutoría</a>
              <a href="#conversation" data-i18n="docs.conversation">Voz y escritura</a>
              <a href="#whiteboard" data-i18n="docs.board">Pizarra y cuaderno</a>
              <a href="#progress" data-i18n="docs.progress">Resúmenes del alumno</a>
              <a href="#developers" data-i18n="docs.developers">Para desarrolladores</a>
            </nav>
          </div>
          <main className="docs-article" id="article" tabIndex={-1}>
            <h1 data-i18n="docs.overview">Cómo usar Aule</h1>
            <p className={documentationStyles.docsLead} data-i18n="docs.introduction">Prepara una tutoría, acompaña el trabajo en la pizarra y vuelve al resumen para decidir qué practicar después.</p>
            <div className="docs-copy" id="docs-copy-controls" hidden>
              <button type="button" id="docs-copy" data-i18n="docs.copy">Copiar página</button>
              <span id="docs-copy-status" role="status"></span>
            </div>
            <section aria-labelledby="first-session">
              <h2 id="first-session" tabIndex={-1} data-i18n="docs.first">Primera tutoría</h2>
              <ol>
                <li data-i18n="docs.sign_in">Entra a Aule con tu cuenta familiar. La primera vez, revisa tu autorización, toca «Autorizo» y escribe el nombre o apodo del alumno.</li>
                <li data-i18n="docs.choose">Elige al alumno y abre su sesión. Puede traer una tarea, preparar una evaluación, revisar una que ya dio o explorar un tema nuevo.</li>
                <li data-i18n="docs.start">En «Antes de empezar», elige la apariencia de Aule, tu tutor, como el cuy o el gato; en «Así hablas con Aule», mantén presionada la barra espaciadora, o el botón en un celular, y di «Hola, Aule». También puedes empezar escribiendo si prefieres usar el teclado.</li>
              </ol>
            </section>
            <section aria-labelledby="conversation">
              <h2 id="conversation" tabIndex={-1} data-i18n="docs.conversation">Voz y escritura</h2>
              <p data-i18n="docs.talk">Para pedir una pista, cuéntale a Aule qué intentaste y en qué paso te quedaste. Si aparece la barra «Mantén pulsado para hablar», mantenla pulsada mientras explicas tu idea.</p>
              <p data-i18n="docs.type">Durante la tutoría también puedes escribir en la caja «Escríbele a Aule…». Desplázate hacia arriba para releer una respuesta y toca «Ir al último mensaje» para seguir la conversación.</p>
            </section>
            <section aria-labelledby="whiteboard">
              <h2 id="whiteboard" tabIndex={-1} data-i18n="docs.board">Pizarra y cuaderno</h2>
              <p data-i18n="docs.draw">Cuando Aule dibuje una figura, toca la parte que te interesa y pregunta por ella. Si estás comparando dos rectángulos, mueve el ancho para ver cómo cambia la forma con el mismo perímetro.</p>
              <p data-i18n="docs.board_review">Para volver a un paso de la pizarra, toca «Herramientas» y luego «Repetir»: las flechas te llevan al paso, y puedes reproducir la explicación o preguntarle a Aule por ese dibujo. «Agrandar» lo muestra más grande. Para guardar los pasos y sus explicaciones, toca «Imprimir» antes de terminar la sesión.</p>
              <p data-i18n="docs.photo">Para consultar un ejercicio en papel, toca «Herramientas» y luego «Cámara», y elige si tomas la foto con este equipo o con tu celular. Encuadra la página y toca «Listo» cuando quieras mostrársela a Aule. «Cancelar» cierra la cámara.</p>
              <a href="resources" data-language-link="" data-i18n="docs.practice">Abrir una actividad de fracciones</a>
            </section>
            <section aria-labelledby="progress">
              <h2 id="progress" tabIndex={-1} data-i18n="docs.progress">Resúmenes del alumno</h2>
              <p data-i18n="docs.read_summary">Al terminar, vuelve a «Inicio» y toca «Ver resúmenes» bajo las sesiones del alumno. Allí puedes revisar lo que practicó y el siguiente paso sugerido antes de empezar otra sesión.</p>
            </section>
            <section aria-labelledby="developers">
              <h2 id="developers" tabIndex={-1} data-i18n="docs.developers">Para desarrolladores</h2>
              <p data-i18n="docs.schema_intro">La pizarra de Aule usa un esquema JSON abierto para describir sus dibujos. En este ejemplo, dos barras del mismo largo representan un medio y dos cuartos. El numerador indica cuántas partes se sombrean y el denominador, en cuántas se divide la barra.</p>
              <figure className={documentationStyles.docsCode}>
                <figcaption>fraction_bars.json</figcaption>
                <pre><code>{fractionBarsExample}</code></pre>
              </figure>
              <div className={documentationStyles.docsLinks}>
                <a href="https://github.com/meet-aule/aule-sw/blob/main/contracts/visuals/visual.v1.schema.json" data-i18n="docs.schema">Consultar el esquema</a>
                <a href="https://github.com/meet-aule/aule-sw/blob/main/contracts/visuals/examples/fraction_bars.json" data-i18n="docs.example">Ver el ejemplo en GitHub</a>
              </div>
            </section>
          </main>
          <Footer translated />
        </div>
        <dialog className="docs-search-dialog" id="docs-search" aria-labelledby="docs-search-title" closedby="any">
          <div className={documentationStyles.docsSearchHeading}>
            <h2 id="docs-search-title" data-i18n="docs.search">Buscar en la documentación</h2>
            <form method="dialog">
              <button type="submit" className="docs-search-close" data-i18n-attr="aria-label:docs.close_search" aria-label="Cerrar búsqueda">×</button>
            </form>
          </div>
          <form role="search" id="docs-search-form">
            <input type="search" id="docs-query" autofocus autocomplete="off" aria-labelledby="docs-search-title" aria-controls="docs-results" placeholder="Busca un tema…" data-i18n-attr="placeholder:docs.search_topic" />
          </form>
          <ul id="docs-results"></ul>
          <p id="docs-search-empty" role="status" data-i18n="docs.search_empty" hidden>Ningún tema coincide con tu búsqueda.</p>
        </dialog>
        <script type="module" src="docs.js"></script>
      </body>
    </html>
  );
}
