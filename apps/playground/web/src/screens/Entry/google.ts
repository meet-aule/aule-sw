// Google's sign-in on the entry (Figma: Botón/Google 168:991, «no restyle»).
//
// Google draws its own button in a frame of its own and at most 400 px wide and
// 40 tall: it cannot be made the size of the other rows. So the row a person
// sees is the page's own (Entry.tsx), and Google's button lies over it, unseen,
// stretched until it covers the row exactly (fitGoogle). A click anywhere on
// the row is then a click on Google's own button, and the sign-in is Google's,
// as it was. What it looks like no longer matters; its words still follow the
// language, since a screen reader reads Google's button and not the row under it.

import { account } from "../../account.ts";
import { language } from "../../i18n.ts";
import { current } from "../../screens.ts";
import { signIn, say, entryText } from "../../signin-page.ts";
import { fitGoogle } from "./fit.ts";

const GOOGLE_SCRIPT = "https://accounts.google.com/gsi/client";

type Google = {
  accounts: {
    id: {
      initialize(options: { client_id: string; ux_mode: "popup"; callback(answer: { credential: string }): void }): void;
      renderButton(slot: HTMLElement, options: Record<string, unknown>): void;
    };
  };
};

let googleReady = false;
// Google's script, once a sign-in screen has asked for it.
let googleScript: Promise<void> | null = null;
// What keeps Google's button fitted to its row: its sizes, and what Google's script draws.
let googleFit: ResizeObserver | null = null;
let googleDrawn: MutationObserver | null = null;

/** Draws Google's button in its slot, over its row, while the row shows. */
export function renderGoogle(id = "google-p01") {
  const slot = document.getElementById(id);
  const row = slot?.parentElement;
  if (!slot || !row || !googleReady || row.hidden) return;
  const width = Math.min(400, Math.max(200, Math.round(row.getBoundingClientRect().width) || 342));
  (window as unknown as { google: Google }).google.accounts.id.renderButton(slot, {
    type: "standard",
    theme: "outline",
    size: "large",
    text: "continue_with",
    shape: "rectangular",
    logo_alignment: "center",
    locale: language(),
    width,
  });
  // Fitted now, and again whenever the row changes size or Google's script puts in or resizes its frame.
  googleFit?.disconnect();
  googleDrawn?.disconnect();
  const fit = new ResizeObserver(() => fitGoogle(slot));
  googleFit = fit;
  fit.observe(row);
  googleDrawn = new MutationObserver(() => {
    for (const frame of slot.querySelectorAll("iframe")) fit.observe(frame);
    fitGoogle(slot);
  });
  googleDrawn.observe(slot, { childList: true, subtree: true });
  for (const frame of slot.querySelectorAll("iframe")) fit.observe(frame);
  fitGoogle(slot);
}

/** Says, on the entry, that Google's sign-in could not be loaded. */
export function googleTrouble() {
  if (signIn.state.get().googleFailed && !account().signed_in) say(entryText("google_failed"));
}

function loadGoogleScript(): Promise<void> {
  return new Promise((loaded, failed) => {
    const script = document.createElement("script");
    script.src = GOOGLE_SCRIPT;
    script.async = true;
    script.addEventListener("load", () => loaded());
    script.addEventListener("error", failed);
    document.head.append(script);
  });
}

// Google loads only on the signed-out entry, never for a family already signed in.
export function needGoogle() {
  const at = account();
  const clientId = at.google_client_id;
  if (googleScript || at.signed_in || !clientId) return;
  googleScript = loadGoogleScript().then(
    () => drawGoogle(clientId),
    () => {
      signIn.state.set({ googleFailed: true });
      if (current() === "p01") googleTrouble();
    },
  );
}

function drawGoogle(clientId: string) {
  (window as unknown as { google: Google }).google.accounts.id.initialize({
    client_id: clientId,
    ux_mode: "popup",
    callback: ({ credential }) => void signIn.google(credential),
  });
  googleReady = true;
  if (current() === "p01") renderGoogle();
}
