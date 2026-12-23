// What a family tells Aule about a student, in their own words.

/** The three questions, in the order they are asked: how the student is, what is hoped for, what to be careful with. */
export const FAMILY_ANSWERS = ["about", "hopes", "care"] as const;
export type FamilyAnswer = (typeof FAMILY_ANSWERS)[number];
/** Two minutes of speech; the platform's own limit. */
export const MAX_ANSWER_CHARS = 2000;
/** Where the page sends a guardian's voice: the provider that hears the students. */
export const SPEECH_URL = "wss://streaming.assemblyai.com";
/** Empty for a question not answered. */
export type FamilyWords = Record<FamilyAnswer, string>;
