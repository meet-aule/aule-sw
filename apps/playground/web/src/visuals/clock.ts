// An analogue clock.
import type { Visual } from "../board-types.ts";
import { wordsIn } from "../i18n.ts";
import { GREY, H, INK, line, SPACE, text, TYPE, W } from "./design.ts";

const NUMBER = TYPE.label + 3;
import type { Frame } from "./types.ts";

// A clock face with its two hands. The short hand moves with the minutes, as
// on a real clock: at 3:30 it is halfway between the 3 and the 4.
// How far a protractor over the clock reaches past its rim: its marks and numbers
// stand outside the face, clear of the clock's own.
export const PROTRACTOR_RIM = 60;

/**
 * Where clock() draws its face; a protractor over it (measurer.ts) is centred
 * there too, and the face is drawn smaller by PROTRACTOR_RIM to leave it room.
 */
export function clockFace(v: Visual<"clock">, top: number) {
  const faceHeight = H - top - SPACE.edge - (v.focusHand ? 52 : 0);
  const whole = Math.min(faceHeight / 2 - 4, 210);
  // Never so small that its numbers meet: the protractor's then reach past the face.
  const r = v.protractor ? Math.min(whole, Math.max(SMALLEST, whole - PROTRACTOR_RIM)) : whole;
  return { cx: W / 2, cy: top + faceHeight / 2, r };
}

// Below this radius, the numbers of a clock (at their readable size) meet.
const SMALLEST = 140;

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
  // The numbers stand inside the ticks, their middle (0.35 of their size over
  // the baseline) on the circle where the hour is.
  for (let n = 1; n <= 12; n += 1) {
    const [x, y] = at(n / 12, r - 0.5 * NUMBER - 20);
    out += text(x, Math.round((y + 0.35 * NUMBER) * 1000) / 1000, n, { size: NUMBER, weight: 600, room: 80 });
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
  out += text(cx, H - SPACE.edge - 6, handLabel, { size: 36, weight: 600 });
  return { body: out, description: wordsIn(language, "session.board_clock_focus", { hand: handLabel }) };
}
