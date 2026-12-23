// Adding a child, as the Figma «Login-Aule» v8 draws it, made shorter (D34):
// the guardian's authorisation (S13), then the name the tutor will use and
// the student's grade, on one screen that also starts the first
// session (S16 folded in). Before sign-in the tab can restore an unfinished
// registration (child-draft.ts, D34). Signed-in answers stay in this page's
// memory. They reach the server only in one request
// when the name is saved, and the platform in one too: the child and the
// consents are written together, with the language the consent was read in.
//
// The family questions precede the hand-off or study (home.ts).

import { need, onAccount, onHide, onShow } from "./screens.ts";
import { keepInTab } from "./child-draft.ts";
import { consent } from "./consent.ts";

import { interview } from "./interview.ts";
import { FAMILY_ANSWERS } from "./contracts/family-words.ts";
import { dropRecording } from "./family-recorder.ts";
import { playClip, stopClip } from "./question-voice.ts";

need("consent", () => consent.get().permission === "accepted");
need("interview", () => interview.get().proceed !== null);

/** Forgets every answer and empties the fields, as on signing out or going back to the family's students. */
function drop() {
  consent.set(consent.initial);
  interview.set(interview.initial);
  dropRecording();
  stopClip();
}

// A signed-in reload may belong to a different family. Only an in-page sign-in
// carries answers forward, and it removes the stored copy immediately.
let signedIn: boolean | undefined;
onAccount((account) => {
  const was = signedIn;
  signedIn = account.signed_in === true;
  if (was === undefined) keepInTab(consent, window, signedIn);
  if (signedIn && consent.get().begunSignedOut) consent.set({ begunSignedOut: false, keep: null, improve: false });
  if (!signedIn && was) drop();
});
// Back at the family's students, adding a child or an interview is over: the
// next one starts from empty fields, not from the last one's answers.
onShow("home", drop);
// The final thank-you belongs only to the screen that follows the questions.
for (const screen of ["a04", "a05"]) onHide(screen, stopClip);
for (const question of FAMILY_ANSWERS) {
  // Aule asks aloud the first time; a family changing its answers has heard it.
  onShow(`family-${question}`, () => { if (!interview.get().again) playClip(question); });
  // An answer being said is left with its question, and with the page.
  onHide(`family-${question}`, () => { stopClip(); dropRecording(); });
}
document.addEventListener("visibilitychange", () => { if (document.hidden) stopClip(); });
window.addEventListener("pagehide", () => { stopClip(); dropRecording(); });
