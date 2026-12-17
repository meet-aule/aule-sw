// Adding a child, as the Figma «Login-Aule» v8 draws it, made shorter (D34):
// the guardian's authorisation (S13), then the name the tutor will use and,
// if the family wants, the grade, on one screen that also starts the first
// session (S16 folded in). The answers are held in this page's memory only,
// never in the browser's storage, and reach the server in one request when
// the name is saved, and the platform in one too: the child and the consents
// are written together, with the language the consent was read in.
//
// The interview (P05 to P07) is offered on the home after the first session,
// for a child the family already has, and saved to their profile.

import { getAccount, go, need, onAccount, onShow } from "./screens.ts";
import { consent } from "./consent.ts";

import { beginInterview, interview } from "./interview.ts";

need("consent", () => consent.get().permission === "accepted");
need("interview", () => interview.current !== null);

/** Forgets every answer and empties the fields, as on signing out or going back to the family's students. */
function drop() {
  consent.set(consent.initial);
  interview.current = null;
}

onAccount((account) => {
  if (account.signed_in !== true) drop();
});
// Back at the family's students, adding a child or an interview is over: the
// next one starts from empty fields, not from the last one's answers.
onShow("home", drop);

// «Cuéntale a Aule sobre {nombre}», on the home (home.js row).
document.addEventListener("click", (event) => {
  const link = (event.target as Element | null)?.closest?.<HTMLElement>("[data-interview]");
  if (!link) return;
  const student = (getAccount().students ?? []).find((one) => one.id === link.dataset.interview);
  if (!student) return;
  beginInterview(student);
  go("p05");
});
