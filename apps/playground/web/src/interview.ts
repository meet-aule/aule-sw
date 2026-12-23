// Continue where the family was headed, whether they answer or skip.
// A draft lives in this visit, so Back can change an answer without saving it.
import type { Student } from "./account.ts";
import { call } from "./api.ts";
import { MAX_ANSWER_CHARS, type FamilyAnswer, type FamilyWords } from "./contracts/family-words.ts";
import { store } from "./store.ts";

type Draft = { id: string; name: string } & FamilyWords;

type Proceed = () => void | Promise<void>;
/**
 * `voice`: whether an answer can be said aloud, once the server has told.
 * `again`: the family is changing what it told before.
 */
export const interview = store<{ current: Draft | null; saving: boolean; voice: boolean; again: boolean; proceed: Proceed | null }>({
  current: null, saving: false, voice: false, again: false, proceed: null,
});

type Kept = Partial<FamilyWords> & { voice?: unknown };
const askKept = (id: string) => call("api/student/words", { student_id: id }) as Promise<Kept>;

/** `kept`: what the family told before, to change it; a first interview starts empty. */
export function beginInterview(student: Student, proceed: Proceed, kept?: Kept) {
  const { id, name } = student;
  const current = { id, name, about: kept?.about ?? "", hopes: kept?.hopes ?? "", care: kept?.care ?? "" };
  interview.set({ current, saving: false, voice: kept?.voice === true, again: kept !== undefined, proceed });
}

/** Learns whether an answer can be said aloud here. Typing never waits for it. */
export async function askVoice() {
  const id = interview.get().current?.id;
  if (!id) return;
  try {
    const { voice } = await askKept(id);
    if (interview.get().current?.id === id) interview.set({ voice: voice === true });
  } catch {
    // The questions are complete without it.
  }
}

/** Opens what the family told about a student, to read, change or remove it. */
export async function reopenInterview(student: Student, proceed: Proceed) {
  beginInterview(student, proceed, await askKept(student.id));
}

export async function finishInterview() {
  const { current, proceed } = interview.get();
  if (!proceed) return;
  // Retire these steps from Back now, but keep the answers on screen while study loads.
  interview.set({ saving: true, proceed: null });
  try {
    await proceed();
  } finally {
    if (interview.get().current === current) interview.set(interview.initial);
  }
}

export function answer(question: FamilyAnswer, words: string) {
  const { current, saving } = interview.get();
  if (current && !saving) interview.set({ current: { ...current, [question]: words.slice(0, MAX_ANSWER_CHARS) } });
}

/** Adds what was said to what is already written. */
export function addWords(question: FamilyAnswer, words: string) {
  const before = interview.get().current?.[question].trim() ?? "";
  answer(question, before ? `${before} ${words}` : words);
}
