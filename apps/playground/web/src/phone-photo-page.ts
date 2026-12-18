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

type State = "ready" | "preparing" | "taken" | "sending" | "sent" | "failed" | "unreadable" | "expired";

const element = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const file = element<HTMLInputElement>("photo-file");
let preview = element<HTMLCanvasElement>("photo-preview");
const said = element<HTMLParagraphElement>("photo-said");
const take = element<HTMLButtonElement>("photo-take");
const send = element<HTMLButtonElement>("photo-send");
const retry = element<HTMLButtonElement>("photo-retry");
const again = element<HTMLButtonElement>("photo-again");

// What the page says in each state, under the title.
const SAID: Partial<Record<State, string>> = {
  preparing: "phone.preparing",
  sending: "phone.sending",
  sent: "phone.sent",
  failed: "phone.failed",
  unreadable: "phone.unreadable",
  expired: "phone.expired",
};
// How it says it: quietly while the photo is on its way, large once it is there, and a problem as one.
const TONE: Partial<Record<State, string>> = {
  preparing: photoStyles.photoWait,
  sending: photoStyles.photoWait,
  sent: photoStyles.photoDone,
  failed: photoStyles.photoWrong,
  unreadable: photoStyles.photoWrong,
  expired: photoStyles.photoWrong,
};
// Where the keyboard goes when the control it was on goes.
const NEXT: Partial<Record<State, HTMLButtonElement>> = { taken: send, sent: again, failed: retry, unreadable: again };

let code = codeIn(location.hash);
let photo: Uint8Array<ArrayBuffer> | null = null;
let now: State = "ready";
let selection = 0;
let picker: number | null = null;
let sending: AbortController | null = null;

function forgetPhoto() {
  photo = null;
  preview.width = preview.height = 0;
}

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
  preview.hidden = !photo;
  const words = SAID[state];
  said.textContent = words ? t(words) : "";
  said.className = [photoStyles.photoSaid, TONE[state]].filter(Boolean).join(" ");
  const focused = document.activeElement as HTMLElement | null;
  if (!focused || focused === document.body || focused.hidden) NEXT[state]?.focus();
}

async function upload() {
  if (!photo || !code || code !== codeIn(location.hash) || (now !== "taken" && now !== "failed")) return;
  show("sending");
  const stop = new AbortController();
  sending = stop;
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
    if (sending !== stop) return;
    if (answer.status === 204 || answer.status === 401) forgetPhoto();
    show(answer.status === 204 ? "sent" : answer.status === 401 ? "expired" : "failed");
  } catch {
    if (sending === stop) show("failed");
  } finally {
    if (sending === stop) sending = null;
    clearTimeout(late);
  }
}

const camera = () => {
  if (!code || now === "sending" || now === "expired") return;
  picker = selection;
  file.click();
};
take.addEventListener("click", camera);
again.addEventListener("click", camera);
send.addEventListener("click", () => void upload());
retry.addEventListener("click", () => void upload());
file.addEventListener("change", async () => {
  const picked = file.files?.[0];
  // The same photo chosen again is a change too.
  file.value = "";
  if (!picked || picker !== selection || now === "sending" || code !== codeIn(location.hash)) return;
  const mine = ++selection;
  forgetPhoto();
  show("preparing");
  // Only publish the preview and its JPEG together. A slower previous selection can finish
  // out of order, so encode on a detached canvas that can never draw over the new one.
  const frame = preview.cloneNode(false) as HTMLCanvasElement;
  try {
    const jpeg = await photoFrom(picked, frame);
    if (mine !== selection) return;
    preview.replaceWith(frame);
    preview = frame;
    photo = jpeg;
    show("taken");
  } catch {
    if (mine === selection) show("unreadable");
  }
});

// Scanning a second QR can change just the fragment in the current tab. Neither that
// destination nor a restored page may inherit a picture or an in-flight confirmation.
function reset() {
  selection++;
  picker = null;
  sending?.abort();
  sending = null;
  file.value = "";
  forgetPhoto();
  code = codeIn(location.hash);
  show(code ? "ready" : "expired");
}
window.addEventListener("hashchange", reset);
window.addEventListener("pagehide", reset);
show(code ? "ready" : "expired");
