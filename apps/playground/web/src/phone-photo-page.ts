// The phone's page, built into public/foto.js (pages/PhonePhoto.tsx, served at
// <base path>/foto): the language first, as on every page (language.ts), then
// the photo. The code the screen showed is the address's fragment, which no
// browser sends to a server; it leaves this page only as the bearer of the
// one request the page makes, and nothing is kept in the browser.
import "./language.ts";
import photoStyles from "./pages/PhonePhoto.module.css";
import { PHOTO_TYPE } from "./contracts/capture.ts";
import { t } from "./i18n.ts";
import { codeIn, photoFrom } from "./phone-photo.ts";

// The server gives a photo 20 seconds to arrive (src/server.ts PHOTO_LIMITS), and asks the
// platform twice about it; past this the page stops waiting and offers to try again.
const SEND_MS = 45_000;

type State = "ready" | "taken" | "sending" | "sent" | "failed" | "unreadable" | "expired";

const element = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const file = element<HTMLInputElement>("photo-file");
const preview = element<HTMLCanvasElement>("photo-preview");
const said = element<HTMLParagraphElement>("photo-said");
const take = element<HTMLButtonElement>("photo-take");
const send = element<HTMLButtonElement>("photo-send");
const retry = element<HTMLButtonElement>("photo-retry");
const again = element<HTMLButtonElement>("photo-again");

// What the page says in each state, under the title.
const SAID: Partial<Record<State, string>> = {
  sending: "phone.sending",
  sent: "phone.sent",
  failed: "phone.failed",
  unreadable: "phone.unreadable",
  expired: "phone.expired",
};
// How it says it: quietly while the photo is on its way, large once it is there, and a problem as one.
const TONE: Partial<Record<State, string>> = {
  sending: photoStyles.photoWait,
  sent: photoStyles.photoDone,
  failed: photoStyles.photoWrong,
  unreadable: photoStyles.photoWrong,
  expired: photoStyles.photoWrong,
};
// Where the keyboard goes when the control it was on goes.
const NEXT: Partial<Record<State, HTMLButtonElement>> = { taken: send, sent: again, failed: retry, unreadable: again };

const code = codeIn(location.hash);
let photo: Uint8Array<ArrayBuffer> | null = null;
let now: State = "ready";

function show(state: State) {
  now = state;
  take.hidden = state !== "ready";
  send.hidden = state !== "taken" && state !== "sending";
  retry.hidden = state !== "failed";
  again.hidden = state === "ready" || state === "expired";
  // While the photo is on its way the buttons say they cannot be pressed and take no press, but
  // are not disabled: a disabled button gives up the keyboard's place (as ai-report.ts keeps it).
  for (const button of [send, again]) {
    if (state === "sending") button.setAttribute("aria-disabled", "true");
    else button.removeAttribute("aria-disabled");
  }
  // Another photo is the lesser choice, but where the one taken could not be read.
  again.className = state === "unreadable" ? "primary" : "link";
  // The photo shows until it has gone.
  preview.hidden = !photo || state === "expired";
  const words = SAID[state];
  said.textContent = words ? t(words) : "";
  said.className = [photoStyles.photoSaid, TONE[state]].filter(Boolean).join(" ");
  const focused = document.activeElement as HTMLElement | null;
  if (!focused || focused === document.body || focused.hidden) NEXT[state]?.focus();
}

async function upload() {
  if (!photo || !code || now === "sending") return;
  show("sending");
  const stop = new AbortController();
  const late = setTimeout(() => stop.abort(), SEND_MS);
  try {
    // Only the code and the picture: no cookie, no referrer, and the page's own Origin, which the server asks for.
    const answer = await fetch("api/capture/photo", {
      method: "POST",
      headers: { Authorization: `Bearer ${code}`, "Content-Type": PHOTO_TYPE },
      body: photo,
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
      referrerPolicy: "no-referrer",
      signal: stop.signal,
    });
    // A code that never was, an expired one and a spent one (it takes three photos) are one 401.
    if (answer.status === 204) photo = null;
    show(answer.status === 204 ? "sent" : answer.status === 401 ? "expired" : "failed");
  } catch {
    show("failed");
  } finally {
    clearTimeout(late);
  }
}

const camera = () => {
  if (now !== "sending") file.click();
};
take.addEventListener("click", camera);
again.addEventListener("click", camera);
send.addEventListener("click", () => void upload());
retry.addEventListener("click", () => void upload());
file.addEventListener("change", async () => {
  const picked = file.files?.[0];
  // The same photo chosen again is a change too.
  file.value = "";
  if (!picked) return;
  try {
    photo = await photoFrom(picked, preview);
    show("taken");
  } catch {
    photo = null;
    show("unreadable");
  }
});

show(code ? "ready" : "expired");
