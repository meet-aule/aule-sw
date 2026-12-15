// Whether this page was opened from a campaign's link. A post in a group of
// parents links to meetaule.com/r/<code>, which sends the family here as
// ?src=<code>; the server keeps the code until someone signs in and the
// platform writes it on the family it creates (src/signin.ts). From such a link
// the entry says what the free session is and how it goes (FIGMA.md D60).
//
// The code's rule is the server's `sourceCode`: lower-case letters, digits and
// hyphens, starting with a letter, 24 at most. Anything else is no campaign.

const CODE = /^[a-z][a-z0-9-]{0,23}$/;

/** Whether an address's query names a campaign's code. Pure. */
export function campaignFrom(search?: string | null): boolean {
  const code = new URLSearchParams(search ?? "").get("src");
  return code !== null && CODE.test(code);
}

/** Whether this page was opened from a campaign's link (false where there is no page, as in the tests). */
export function openedFromCampaign(): boolean {
  return campaignFrom(globalThis.location?.search);
}
