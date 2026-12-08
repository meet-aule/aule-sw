// The screens Preact draws while the session's are still drawn by their own
// scripts: each is a root of its own, in the section index.html has for it
// (hydrate.tsx, roots.tsx). language.js writes the words of the markup it
// draws, and leaves these to Preact.
export const PREACT_SCREENS: ReadonlySet<string> = new Set(["p01", "p03", "p04", "p10-name", "p14", "p15", "p05", "p06-grade", "p06", "p07", "home", "summaries", "editor", "a02", "a04", "a04-details", "session-end"]);

/** Whether Preact draws `element`: it is in the section of one of PREACT_SCREENS. */
export function drawnByPreact(element: Element): boolean {
  const screen = element.closest<HTMLElement>("section[data-screen]")?.dataset.screen;
  return screen !== undefined && PREACT_SCREENS.has(screen);
}
