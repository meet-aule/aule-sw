// The screens React draws while the session's are still drawn by their own
// scripts: each is a root of its own, in the section index.html has for it
// (hydrate.tsx, roots.tsx). language.js writes the words of the markup it
// draws, and leaves these to React.
export const REACT_SCREENS: ReadonlySet<string> = new Set(["p01", "p03", "p14", "p15"]);

/** Whether React draws `element`: it is in the section of one of REACT_SCREENS. */
export function drawnByReact(element: Element): boolean {
  const screen = element.closest<HTMLElement>("section[data-screen]")?.dataset.screen;
  return screen !== undefined && REACT_SCREENS.has(screen);
}
