// An analogue clock.
import type { Visual } from "../board-types.ts";
import { wordsIn } from "../i18n.ts";
import { GREY, H, INK, line, text, W } from "./design.ts";
import type { Frame } from "./types.ts";

// A clock face with its two hands. The short hand moves with the minutes, as
// on a real clock: at 3:30 it is halfway between the 3 and the 4.
/** Where clock() draws its face: a protractor over it (measurer.ts) is centred there too. */
export function clockFace(v: Visual<"clock">, top: number) {
  const faceHeight = H - top - (v.focusHand ? 50 : 0);
  return { cx: W / 2, cy: top + faceHeight / 2, r: Math.min(faceHeight / 2 - 14, 190) };
}

export function clock(v: Visual<"clock">, { top, language }: Frame) {
  const { cx, cy, r } = clockFace(v, top);
  const at = (turn: number, length: number) => [cx + Math.sin(turn * 2 * Math.PI) * length, cy - Math.cos(turn * 2 * Math.PI) * length];
  const minute = v.minute ?? 0;
  let out = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="#fff" stroke="${INK}" stroke-width="4"/>`;
  for (let tick = 0; tick < 60; tick += 1) {
    const [x1, y1] = at(tick / 60, r - (tick % 5 === 0 ? 14 : 7));
    const [x2, y2] = at(tick / 60, r - 2);
    out += line(x1, y1, x2, y2, tick % 5 === 0 ? 3 : 1);
  }
  for (let n = 1; n <= 12; n += 1) {
    const [x, y] = at(n / 12, r - 36);
    out += text(x, y + 9, n, { size: 26, weight: 600, room: 60 });
  }
  const hand = (name: "hour" | "minute", turn: number, length: number, width: number) => {
    const [x, y] = at(turn, length);
    const secondary = v.focusHand && v.focusHand !== name;
    const stroke = secondary ? `stroke="${GREY}" stroke-dasharray="6 7"` : `stroke="${INK}"`;
    return `<line x1="${cx}" y1="${cy}" x2="${x}" y2="${y}" ${stroke} stroke-width="${width}" stroke-linecap="round"/>`;
  };
  const hourHand = hand("hour", ((v.hour % 12) + minute / 60) / 12, r * 0.45, v.focusHand === "hour" ? 12 : 9);
  const minuteHand = hand("minute", minute / 60, r - 62, v.focusHand === "minute" ? 8 : 5);
  // Keep the emphasized hand in front where the hands overlap.
  out += v.focusHand === "hour" ? minuteHand + hourHand : hourHand + minuteHand;
  out += `<circle cx="${cx}" cy="${cy}" r="8" fill="${INK}"/>`;
  if (!v.focusHand) return out;
  const key = v.focusHand === "hour" ? "session.board_clock_hour" : "session.board_clock_minute";
  const handLabel = wordsIn(language, key);
  out += text(cx, H - 14, handLabel, { size: 36, weight: 600 });
  return { body: out, description: wordsIn(language, "session.board_clock_focus", { hand: handLabel }) };
}
