// Whether this page was opened from a campaign's link. A post in a group of
// parents links to meetaule.com/r/<code>, which sends the family here as
// ?src=<code>; the server keeps any short code until someone signs in and the
// platform writes it on the family it creates (src/signin.ts). Only a
// campaign's code makes the entry the free session's (FIGMA.md D60).

// A campaign's code: a Facebook group's post (fb01, fb02…) or a WhatsApp
// group's (wa01…), two digits each. Every one is a code the server keeps. Any
// other source a link carries (a pilot's, a guide's) leaves the entry as it is.
// The platform tells the same codes apart (signin::is_campaign) and tells their
// families no count of their trial.
const CAMPAIGN = /^(fb|wa)\d{2}$/;

/** Whether an address's query names a campaign's code. Pure. */
export function campaignFrom(search?: string | null): boolean {
  const code = new URLSearchParams(search ?? "").get("src");
  return code !== null && CAMPAIGN.test(code);
}

/** Whether this page was opened from a campaign's link (false where there is no page, as in the tests). */
export function openedFromCampaign(): boolean {
  return campaignFrom(globalThis.location?.search);
}
