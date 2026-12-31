// Whether the page is open in Facebook's, Instagram's or TikTok's own browser, where a
// post's link opens rather than in Chrome or Safari. Google refuses to sign in
// inside an app's web view, and the microphone there is unreliable, so the
// entry hides Google's row and says how to open the link in the browser
// (FIGMA.md D60). Nothing a page can test tells such a web view apart: those
// apps say who they are only in the user agent, with FBAN or FBAV (Facebook on
// iOS and Android), FB_IAB (its browser on Android), Instagram, or TikTok's
// musical_ly or trill and the BytedanceWebview its lighter app says alone.

const SOCIAL_APPS = /FBAN|FBAV|FB_IAB|Instagram|BytedanceWebview|musical_ly|trill/i;

/** Whether a user agent is one of those apps' browser. Pure. */
export function socialBrowser(userAgent?: string | null): boolean {
  return SOCIAL_APPS.test(userAgent ?? "");
}

/** Whether this page is open in one (false where there is no page, as in the tests). */
export function openedInSocialBrowser(): boolean {
  return socialBrowser(globalThis.navigator?.userAgent);
}
