// The music of the exam's sheet (FIGMA.md D89): one quiet instrumental track that goes round
// while the sheet's questions show, not while it says whose turn it is (D92), and a button on the
// sheet that silences it. How soft it is, is in the file (web/public/music/first-snow.txt): a
// phone's Safari plays a page's <audio> at full level whatever volume the page asks for. The file
// is fetched whole and played from memory, since the page's server answers no byte ranges, which
// Safari asks of a file it plays from its address.
//
// Whether it is silenced is kept for the visit only, and nowhere in the browser.

import { EXAM_MUSIC } from "./contracts/music.ts";
import { exam } from "./screens/Exam/state.ts";
import { onHide, onShow } from "./screens.ts";
import { store } from "./store.ts";

/** Whether the student has it on. */
export const music = store({ on: true });

let player: HTMLAudioElement | undefined;
// The file, fetched once for the visit: its address in memory, or null when it could not be had.
let track: Promise<string | null> | undefined;
// The sheet is showing.
let open = false;
// A question is being read aloud, and the music waits for it.
let hushed = false;

const wanted = () => open && exam.get().phase === "ready" && music.get().on && !hushed && !document.hidden;

function fetched() {
  track ??= fetch(EXAM_MUSIC.file)
    .then(async (response) => (response.ok ? URL.createObjectURL(await response.blob()) : null))
    .catch(() => null)
    .then((address) => {
      // Not had: the next time it is wanted asks again.
      if (!address) track = undefined;
      return address;
    });
  return track;
}

/** A sheet with no music is a whole sheet: a browser that will not play it holds nothing up. */
function play(audio: HTMLAudioElement) {
  if (audio.paused) audio.play().catch(() => undefined);
}

/**
 * Sounds it if it should sound and does not. The file is asked for as the sheet opens, so that it is
 * there for the tap on «Empezar», where a browser lets a page start sound; one that still holds it
 * back is asked again at every tap and key on the sheet. A tap is its click: Safari on a phone starts
 * no sound for a finger that has only landed.
 */
function sound() {
  if (!open || !music.get().on) return;
  const audio = (player ??= Object.assign(new Audio(), { loop: true }));
  if (audio.src) {
    if (wanted()) play(audio);
    return;
  }
  void fetched().then((address) => {
    if (!address || audio.src) return;
    audio.src = address;
    if (wanted()) play(audio);
  });
}

function settle() {
  if (wanted()) sound();
  else if (player && !player.paused) player.pause();
}

// The first question, which a tap on «Empezar» brings, or the one a sheet left halfway was at.
exam.subscribe(settle);

/** The sheet's button: silences the music, or brings it back. */
export function toggleMusic() {
  music.set({ on: !music.get().on });
  settle();
}

/** While a question is read aloud (exam.ts, D88) the music waits for it. */
export function hushMusic(on: boolean) {
  hushed = on;
  settle();
}

onShow("exam", () => {
  open = true;
  addEventListener("click", sound, true);
  addEventListener("keydown", sound, true);
  document.addEventListener("visibilitychange", settle);
  sound();
});

// «Pausa», handing the sheet in and Back all leave it: the music is the sheet's, and stops with it.
onHide("exam", () => {
  open = false;
  hushed = false;
  removeEventListener("click", sound, true);
  removeEventListener("keydown", sound, true);
  document.removeEventListener("visibilitychange", settle);
  settle();
});
