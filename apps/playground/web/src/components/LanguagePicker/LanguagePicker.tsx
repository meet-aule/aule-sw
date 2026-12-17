// Web-only: the language picker (language.js), in the entry's corner and on
// the family's account page. Closed, it says the language showing; open, each
// language by its own name, whatever the interface's. Drawn once the page is
// the browser's, as it was drawn by script before: the markup has its place, hidden.
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";

import { useHydrated, useLanguage, useT } from "../../hooks.ts";
import { LANGUAGES } from "../../i18n.ts";
import { pick } from "../../language.ts";

type Words = { language: { name: string } };
const languages = Object.entries(LANGUAGES as Record<string, Words>);

export function LanguagePicker({ children }: { children?: ComponentChildren }) {
  const shown = useLanguage();
  const t = useT();
  const ready = useHydrated();
  const [open, setOpen] = useState(false);
  const picker = useRef<HTMLDetailsElement>(null);
  // The labelled picker expands in the page's flow. Collapsing on pointerdown
  // would move the next setting out from under the pointer before its click.
  const outside = children ? "click" : "pointerdown";

  function close(focus = false) {
    if (!picker.current?.open) return;
    setOpen(false);
    if (focus) picker.current.querySelector("summary")?.focus();
  }

  // Escape, or a press anywhere else, closes it, as it does the entry's help.
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") close(Boolean(picker.current?.contains(document.activeElement)));
    };
    const elsewhere = (event: Event) => {
      if (!picker.current?.contains(event.target as Node)) close();
    };
    document.addEventListener("keydown", escape);
    document.addEventListener(outside, elsewhere);
    return () => {
      document.removeEventListener("keydown", escape);
      document.removeEventListener(outside, elsewhere);
    };
  }, [outside]);

  if (!ready) return <div className="language" data-language="" hidden></div>;
  return (
    <div className="language" data-language="">
      <details ref={picker} open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
        <summary className="link">
          {children ?? <span className="sr-only">{`${t("language.label")}: `}</span>}
          <span>{(LANGUAGES as Record<string, Words>)[shown]?.language.name}</span>
        </summary>
        <ul>
          {languages.map(([code, words]) => (
            <li key={code}>
              <button
                type="button"
                data-code={code}
                lang={code}
                aria-current={code === shown ? "true" : undefined}
                onClick={() => {
                  close(true);
                  pick(code);
                }}
              >
                {words.language.name}
              </button>
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}
