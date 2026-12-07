import type { TeachingResource, TeachingSource } from "./teaching-resources.js";

export function linkedPractice(page: Window, resources: readonly TeachingSource[]): (language?: string) => TeachingResource | null;

/** The server validates the same published question as the browser. */
export function matchesPractice(
  resources: readonly TeachingSource[],
  id: unknown,
  language: string,
  objective?: { kind: string; subject: string; due: string | null; topic: string },
): boolean;
