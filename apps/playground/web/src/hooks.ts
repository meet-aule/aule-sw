// What a screen drawn by React reads from the page's own stores: the interface's
// language (i18n.js) and what the router says (screens.js). Each is read as React
// reads a store, so a screen draws again when it changes; while the page
// hydrates, each says what the markup was written with (prerender.tsx).
import { useLayoutEffect, useRef, useSyncExternalStore } from "react";

import { SOURCE, language, onLanguage, t, wordsIn } from "./i18n.js";
import { onShow } from "./screens.js";

/** The words for a key in the interface's language, with each {place} filled. */
export type Say = (key: string, values?: Record<string, unknown>) => string;

// The language the markup is written in: Spanish, as the page is (prerender.tsx);
// another only where the build or a test draws the screens in it.
let drawnIn = SOURCE;

/** Runs `draw` with the screens written in `language`, as prerender.tsx draws them. */
export function writtenIn<T>(language: string, draw: () => T): T {
  drawnIn = language;
  try {
    return draw();
  } finally {
    drawnIn = SOURCE;
  }
}

/** The interface's language; the markup's while the page hydrates. */
export function useLanguage(): string {
  return useSyncExternalStore(onLanguage, language, () => drawnIn);
}

/** `t` in the interface's language: a screen that says its words with it says them again when the language changes. */
export function useT(): Say {
  const said = useLanguage();
  return (key, values) => wordsIn(said, key, values);
}

const never = () => () => {};

/** False while the page hydrates, and true once it is the browser's: what only a browser draws waits for it. */
export function useHydrated(): boolean {
  return useSyncExternalStore(never, () => true, () => false);
}

/**
 * Runs `handler` each time screen `id` shows, as screens.js's onShow does; it is
 * registered before the page's own scripts run (main.tsx), so it is never late.
 */
export function useOnShow(id: string, handler: () => void): void {
  const latest = useRef(handler);
  latest.current = handler;
  useLayoutEffect(() => onShow(id, () => latest.current()), [id]);
}

/**
 * Runs `handler(t)` each time a person picks another language, after the page's scripts have written the
 * markup's words in it (language.js), with `t` in the new one. Not as the page starts: the language it settled
 * on before React drew was already the page's.
 */
export function useLanguageChange(handler: (said: Say) => void): void {
  const latest = useRef(handler);
  latest.current = handler;
  useLayoutEffect(() => onLanguage(() => latest.current((key, values) => t(key, values))), []);
}
