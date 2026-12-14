import type { Grade } from "./student.ts";

export const QUESTIONS = ["grade", "expectation", "interests"] as const;
export type Question = (typeof QUESTIONS)[number];
export const LIKES = ["Deportes", "Videojuegos", "Animales y naturaleza", "Espacio y ciencia", "Música y arte", "Libros e historias"] as const;

// A single signed 16-bit little-endian mono track, so the server can bound
// billable time by byte count without trusting container metadata.
export const SAMPLE_RATE = 16_000;
export const ANSWER_SECONDS = 20;
export const MIN_AUDIO_BYTES = SAMPLE_RATE * 2 / 4; // A quarter of a second.
export const MAX_AUDIO_BYTES = ANSWER_SECONDS * SAMPLE_RATE * 2;

/** Suggestions for the adult to review. This response never saves a profile. */
export type VoiceAnswer = { text: string; grade?: Grade; likes?: string[] };
