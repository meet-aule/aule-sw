import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { TeachingSource } from "../web/src/teaching-resources.ts";
import { LANGUAGES } from "./config.ts";

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function text(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function validGuide(value: unknown): value is TeachingSource {
  const guide = record(value);
  if (!guide || typeof guide.id !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(guide.id) || !text(guide.skillId)) {
    return false;
  }
  return LANGUAGES.every((language) => {
    const pack = record(guide[language]);
    if (!pack || !text(pack.skillName) || !text(pack.prompt) || (pack.skillName + ". " + pack.prompt).length > 200) {
      return false;
    }
    return ["title", "goal", "workedExample", "exitTicket", "answerKey"].every((field) => text(pack[field])) &&
      [pack.plan, pack.rubric].every((items) => Array.isArray(items) && items.length > 0 && items.every(text));
  });
}

export function readTeachingContent(directory: string): TeachingSource[] {
  if (!directory) return [];
  const file = join(directory, "public", "teaching-resources.json");
  const catalog: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (!Array.isArray(catalog) || !catalog.every(validGuide) ||
      new Set(catalog.map((guide) => guide.id)).size !== catalog.length) {
    throw new Error("Invalid teaching resources in " + file);
  }
  return catalog;
}
