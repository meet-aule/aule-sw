// language.js leaves these sections to Preact. The device lobby and live session
// also have prerendered markup, but their media controllers update their labels.
export const PREACT_SCREENS: ReadonlySet<string> = new Set(["p01", "p03", "p04", "p04-keep", "p10-name", "p14", "p15", "family-about", "family-hopes", "family-care", "home", "billing", "account", "summaries", "exam", "exam-result", "plan", "schedule", "days", "days-sign", "editor", "a04", "a04-details", "session-end"]);

/** Whether Preact draws `element`: it is in the section of one of PREACT_SCREENS. */
export function drawnByPreact(element: Element): boolean {
  const screen = element.closest<HTMLElement>("section[data-screen]")?.dataset.screen;
  return screen !== undefined && PREACT_SCREENS.has(screen);
}
