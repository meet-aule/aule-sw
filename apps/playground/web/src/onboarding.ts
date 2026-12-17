// Adding a child, as the Figma «Login-Aule» v8 draws it, made shorter (D34):
// the guardian's authorisation (S13), then the name the tutor will use and,
// if the family wants, the grade, on one screen that also starts the first
// session (S16 folded in). Before sign-in the tab can restore an unfinished
// registration (child-draft.ts, D34). Signed-in answers stay in this page's
// memory. They reach the server only in one request
// when the name is saved, and the platform in one too: the child and the
// consents are written together, with the language the consent was read in.
//
// The family questions are offered on the home after the first session,
// for a child the family already has, and saved to their profile.

import { getAccount, go, need, onAccount, onHide, onShow } from "./screens.ts";
import { keepInTab } from "./child-draft.ts";
import { consent } from "./consent.ts";

import { beginInterview, interview } from "./interview.ts";
import { playClip, prepareQuestions, stopClip } from "./question-voice.ts";

need("consent", () => consent.get().permission === "accepted");
need("interview", () => interview.get().current !== null);

/** Forgets every answer and empties the fields, as on signing out or going back to the family's students. */
function drop() {
  consent.set(consent.initial);
  interview.set(interview.initial);
  stopClip();
}

// A signed-in reload may belong to a different family. Only an in-page sign-in
// carries answers forward, and it removes the stored copy immediately.
let signedIn: boolean | undefined;
onAccount((account) => {
  const was = signedIn;
  signedIn = account.signed_in === true;
  if (was === undefined) keepInTab(consent, window, signedIn);
  if (signedIn && consent.get().begunSignedOut) consent.set({ begunSignedOut: false, keep: null });
  if (!signedIn && was) drop();
});
// Back at the family's students, adding a child or an interview is over: the
// next one starts from empty fields, not from the last one's answers.
onShow("home", drop);
onHide("home", stopClip);
for (const key of ["likes", "expect", "tone"] as const) {
  onShow(`family-${key}`, () => playClip(key));
  onHide(`family-${key}`, stopClip);
}
document.addEventListener("visibilitychange", () => { if (document.hidden) stopClip(); });
window.addEventListener("pagehide", stopClip);

// «Cuéntale a Aule sobre {nombre}», on the home (home.js row).
document.addEventListener("click", (event) => {
  const link = (event.target as Element | null)?.closest?.<HTMLElement>("[data-interview]");
  if (!link) return;
  const student = (getAccount().students ?? []).find((one) => one.id === link.dataset.interview);
  if (!student) return;
  beginInterview(student);
  prepareQuestions();
  go("family-likes");
});
