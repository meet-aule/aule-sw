// Where the entry was opened, which changes what it shows (FIGMA.md D60). From a
// campaign's link it is the Figma's D01, with only the ways in D01 draws; a
// browser that signed in before, or anyone while the beta is closed, is not told
// that the session is free; in Facebook's or Instagram's browser Google's row is
// hidden and the way to the browser is said. Entry.tsx reads it as the entry shows, as it picks the
// eyebrow's line: the page's markup is the entry as written, for every address.
import { createContext } from "preact";

import type { CodeProvider, Ways } from "../../signin.ts";

export type Opened = {
  /** From a campaign's link (campaign.ts). */
  campaign: boolean;
  /** In a browser that signed in before (signin-page.ts `returning`). */
  returning: boolean;
  /** In Facebook's or Instagram's browser (social-browser.ts). */
  social: boolean;
  /** While the beta is closed, when a new family waits for the team (api/account's `closed_beta`). */
  closedBeta: boolean;
};

/** The entry as the page's markup holds it, before it shows. */
export const AS_WRITTEN: Opened = { campaign: false, returning: false, social: false, closedBeta: false };

/** Where the prerender draws the entry as opened, for the tests; the page draws it as written. */
export const DrawnAs = createContext<Opened>(AS_WRITTEN);

/** The ways in the entry shows, of `ways`, opened as `opened`, with `providers` in the order of their rows. Pure. */
export function shownWays(ways: Ways, opened: Opened, providers: readonly CodeProvider[]) {
  const google = ways.google && !opened.social;
  // D01 draws Google and the email only; without a campaign, each provider the server has set up (D46).
  const rows: readonly CodeProvider[] = opened.campaign ? [] : providers.filter((provider) => ways.links[provider]);
  return { google, rows, links: ways.links, email: ways.email, or: ways.email && (google || rows.length > 0) };
}

/**
 * Whether the entry says that the session is free: from a campaign, to a browser that has not signed in before,
 * while a new family can start at once (a closed beta puts it on the waiting list).
 */
export const saysFree = (opened: Opened) => opened.campaign && !opened.returning && !opened.closedBeta;
