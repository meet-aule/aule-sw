// What a family tells Aule about a student: kept by the platform, which gives
// it back to that family alone, and said aloud or typed. A voice never comes
// through here: the page sends it to the provider with a pass from this server,
// and its words are kept only when the guardian saves them.

import type { Settings } from "./config.ts";
import { platform } from "./session.ts";
import { FAMILY_ANSWERS, MAX_ANSWER_CHARS, type FamilyWords } from "../web/src/contracts/family-words.ts";

const PASS_MS = 8_000;

const pathOf = (id: string) => `/v1/children/${encodeURIComponent(id)}/family_words`;

function wordsOf(answer: unknown): FamilyWords {
  const kept = (answer ?? {}) as Record<string, unknown>;
  const text = (value: unknown) => (typeof value === "string" ? value : "");
  return { about: text(kept.about), hopes: text(kept.hopes), care: text(kept.care) };
}

/** The three answers in what the page sent, or null when any is not one. */
export function wordsFrom(body: Record<string, unknown>): FamilyWords | null {
  const fits = (value: unknown) => typeof value === "string" && value.trim().length <= MAX_ANSWER_CHARS;
  return FAMILY_ANSWERS.every((answer) => fits(body[answer])) ? wordsOf(body) : null;
}

export async function readWords(settings: Settings, token: string, id: string): Promise<FamilyWords> {
  return wordsOf(await platform(settings, pathOf(id), undefined, token));
}

export async function saveWords(settings: Settings, token: string, id: string, words: FamilyWords): Promise<FamilyWords> {
  return wordsOf(await platform(settings, pathOf(id), words, token, "PUT"));
}

/**
 * A pass for one spoken answer: the page opens the connection with it within a
 * minute, for three at the most, and it speaks for no one. The key stays here.
 */
export async function speechPass(key: string): Promise<string> {
  const response = await fetch("https://token.assemblyai.com/v1/token", {
    method: "POST",
    headers: { Authorization: key, "Content-Type": "application/json" },
    body: JSON.stringify({
      product: "streaming", expires_in_seconds: 60, max_session_duration_seconds: 180, access: { tts: { enabled: false } },
    }),
    signal: AbortSignal.timeout(PASS_MS),
  });
  if (!response.ok) throw new Error(`the speech provider answered ${response.status}`);
  const { token } = (await response.json()) as { token?: unknown };
  if (typeof token !== "string" || !token) throw new Error("the speech provider gave no pass");
  return token;
}

const HEARS_MS = 5 * 60_000;
const DEAF_MS = 60_000;

/**
 * Whether the provider gives passes now, so that the page offers the microphone
 * only where an answer would be heard: without balance it refuses every one.
 * What it said holds for some minutes, or one when it refused.
 */
export function hearing(key: string, now: () => number = Date.now) {
  let known: { until: number; hears: Promise<boolean> } | null = null;
  const keep = (hears: Promise<boolean>) => {
    const entry = { until: now() + HEARS_MS, hears };
    known = entry;
    void hears.then((yes) => { if (!yes) entry.until = Math.min(entry.until, now() + DEAF_MS); });
    return hears;
  };
  return {
    hears: () => (!key ? Promise.resolve(false) : known && now() < known.until ? known.hears : keep(speechPass(key).then(() => true, () => false))),
    refused: () => { void keep(Promise.resolve(false)); },
  };
}
