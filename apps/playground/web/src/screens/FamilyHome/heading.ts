import { pickLine, type Line } from "../Entry/lines.ts";

export type Heading = { key: string; mark: "dawn" | "sun" | "moon" | "stars" | "pi" };

// Reuse the entry's weighted picker. Choose once per visit, never on a
// profile refresh, a language change or the arrival of another session.
const questions: readonly Line[] = [
  { key: "home.morning", from: 5, to: 12 },
  { key: "home.early", from: 5, to: 12 },
  { key: "home.afternoon", from: 12, to: 19 },
  { key: "home.pencil", from: 12, to: 19 },
  { key: "home.evening", from: 19, to: 23 },
  { key: "home.stars", from: 19, to: 23 },
  { key: "home.owl", from: 23, to: 5 },
  { key: "home.moon", from: 23, to: 5 },
  { key: "home.monday", days: [1], from: 5, to: 19 },
  { key: "home.friday", days: [5], from: 12, to: 23 },
  { key: "home.weekend", days: [6, 0], from: 5, to: 19 },
  { key: "home.cuy", weight: 0.12 },
];

export function homeHeading(now: Date, random: () => number, previous?: string): Heading {
  const hour = now.getHours();
  if (hour === 11 && now.getMinutes() === 11) return { key: "home.wish", mark: "stars" };
  if (now.getMonth() === 2 && now.getDate() === 14) return { key: "home.pi", mark: "pi" };
  const mark = hour < 5 || hour >= 19 ? "moon" : hour < 12 ? "dawn" : "sun";
  const line = pickLine(questions.filter(q => q.key !== previous), true, now, random);
  return { key: line?.key ?? "home.title", mark };
}
