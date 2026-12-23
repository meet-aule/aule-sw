// Whether this page was opened from a campaign's link. A post in a group of
// parents links to meetaule.com/r/<code>, which sends the family here as
// ?src=<code>; the server keeps any short code until someone signs in and the
// platform writes it on the family it creates (src/signin.ts). Only a
// campaign's code makes the entry the free session's (FIGMA.md D60).

// A campaign's code: two lowercase letters for where the link was shared (fb a
// Facebook group's post, wa a WhatsApp group's, and any other channel the team
// names, the brand site's own button among them) and two digits for which one.
// Every one is a code the server keeps. Any other source a link carries (a
// pilot's, a guide's) leaves the entry as it is.
const CAMPAIGN = /^[a-z]{2}\d{2}$/;

/** Whether an address's query names a campaign's code. Pure. */
export function campaignFrom(search?: string | null): boolean {
  const code = new URLSearchParams(search ?? "").get("src");
  return code !== null && CAMPAIGN.test(code);
}

/** Whether this page was opened from a campaign's link (false where there is no page, as in the tests). */
export function openedFromCampaign(): boolean {
  return campaignFrom(globalThis.location?.search);
}
