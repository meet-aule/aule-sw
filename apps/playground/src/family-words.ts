// What a family tells Aule about a student: kept by the platform, which gives
// it back to that family alone, and said aloud or typed. A recording is turned
// into text in one request and never written anywhere; its words go back to
// the guardian's screen, and are kept only when they save them.

import type { Settings } from "./config.ts";
import { platform } from "./session.ts";
import type { Language } from "../web/src/i18n.ts";
import { FAMILY_ANSWERS, MAX_ANSWER_CHARS, type FamilyWords } from "../web/src/contracts/family-words.ts";

/** Two minutes as any browser records them, written in base64. */
export const MAX_SPEECH_BYTES = 6_000_000;
const SPEECH_MS = 20_000;
const SPEECH_TYPE = /^audio\/(webm|mp4|ogg)(;codecs=[\w.,"-]{1,40})?$/i;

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

/** The recording in what the page sent, or null when it is not one. */
export function speechFrom(body: Record<string, unknown>): { audio: Uint8Array<ArrayBuffer>; type: string } | null {
  const { audio, type } = body;
  if (typeof audio !== "string" || typeof type !== "string" || !SPEECH_TYPE.test(type)) return null;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(audio)) return null;
  return { audio: new Uint8Array(Buffer.from(audio, "base64")), type };
}

/** The words of a recording; empty when nothing was heard. The provider is asked to keep nothing. */
export async function heard(key: string, speech: { audio: Uint8Array<ArrayBuffer>; type: string }, language: Language): Promise<string> {
  const query = new URLSearchParams({ model: "nova-3", language, smart_format: "true", mip_opt_out: "true" });
  const response = await fetch(`https://api.deepgram.com/v1/listen?${query}`, {
    method: "POST",
    headers: { Authorization: `Token ${key}`, "Content-Type": speech.type },
    body: speech.audio,
    signal: AbortSignal.timeout(SPEECH_MS),
  });
  if (!response.ok) throw new Error(`the speech provider answered ${response.status}`);
  const answer = (await response.json()) as { results?: { channels?: { alternatives?: { transcript?: unknown }[] }[] } };
  const words = answer.results?.channels?.[0]?.alternatives?.[0]?.transcript;
  if (typeof words !== "string") throw new Error("the speech provider sent no words");
  return words.trim().slice(0, MAX_ANSWER_CHARS);
}
