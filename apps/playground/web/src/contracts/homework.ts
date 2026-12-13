// A photo of the homework read into a sheet the student accepts (contracts/homework): what the
// session's screen asks the tutor and what it is told. The rules are the tutor's
// (apps/agent homework_states.py); this file is the shapes, and the check that what the screen is
// told is one of them before anything of it is drawn.

/** The RPC the screen asks with, the topic it is told on, and the tutor's attribute that offers it. */
export const HOMEWORK_RPC = "homework";
export const HOMEWORK_TOPIC = "aule.homework";
export const HOMEWORK_ATTRIBUTE = "aule.homework";

export type PhotoSource = "camera" | "file" | "phone";

/** An exercise as read: `unsure` when some of it may have been read wrong. */
export type ReadItem = { label: string; read: "clear" | "unsure"; text: string; expression?: string; figure?: boolean };
/** An exercise on the page that could not be read: no text, nothing guessed in its place. */
export type IllegibleItem = { label: string; read: "illegible"; figure?: boolean };
export type SheetItem = ReadItem | IllegibleItem;

export type Sheet = {
  revision: number;
  photo: { source: PhotoSource; width: number; height: number };
  title?: string;
  items: SheetItem[];
  more?: boolean;
};

export const FAILURES = ["no_photo", "busy", "limit", "declined", "unavailable", "unreadable", "no_homework", "stale"] as const;
export type Failure = (typeof FAILURES)[number];

export type HomeworkState =
  | { state: "none" }
  | { state: "reading"; revision: number }
  | { state: "proposed"; revision: number; sheet: Sheet }
  | { state: "approved"; revision: number; sheet?: Sheet }
  | { state: "discarded"; revision: number }
  | { state: "failed"; reason: Failure; revision?: number };

export type HomeworkRequest =
  | { action: "read"; stream: string; source: PhotoSource }
  | { action: "approve" | "retake"; revision: number }
  | { action: "sync" };

// What one state may weigh: twelve exercises of 400 characters and their labels, with room to spare.
const MAX_STATE_CHARS = 12_000;
const LABEL = /^[0-9A-Za-z]{1,3}$/;
// One line of printable text with something that is not a space in it (the contract's pattern).
const LINE = /^[^\u0000-\u001f\u007f]*[^\s\u0000-\u001f\u007f][^\u0000-\u001f\u007f]*$/;
const SOURCES: readonly string[] = ["camera", "file", "phone"];

type Loose = Record<string, unknown>;
const record = (value: unknown): value is Loose => typeof value === "object" && value !== null && !Array.isArray(value);
const only = (value: Loose, keys: readonly string[]) => Object.keys(value).every((key) => keys.includes(key));
const revision = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 1 && (value as number) <= 99;
const line = (value: unknown, most: number): value is string => typeof value === "string" && value.length <= most && LINE.test(value);
const optionalFlag = (value: unknown) => value === undefined || typeof value === "boolean";

function item(value: unknown): value is SheetItem {
  if (!record(value) || typeof value.label !== "string" || !LABEL.test(value.label) || !optionalFlag(value.figure)) return false;
  if (value.read === "illegible") return only(value, ["label", "read", "figure"]);
  if (value.read !== "clear" && value.read !== "unsure") return false;
  return only(value, ["label", "read", "text", "expression", "figure"]) && line(value.text, 400)
    && (value.expression === undefined || line(value.expression, 60));
}

/** Whether `value` is a sheet of the contract. */
export function isSheet(value: unknown): value is Sheet {
  if (!record(value) || !only(value, ["revision", "photo", "title", "items", "more"])) return false;
  const { photo, items } = value;
  if (!revision(value.revision) || !record(photo) || !only(photo, ["source", "width", "height"])) return false;
  if (!SOURCES.includes(photo.source as string)) return false;
  for (const side of [photo.width, photo.height]) if (!Number.isInteger(side) || (side as number) < 1 || (side as number) > 1024) return false;
  if (value.title !== undefined && !line(value.title, 80)) return false;
  if (!optionalFlag(value.more) || !Array.isArray(items) || items.length < 1 || items.length > 12 || !items.every(item)) return false;
  // No two exercises of a sheet share a label.
  return new Set(items.map((one) => (one as SheetItem).label)).size === items.length;
}

/** What the tutor told, as a state of the contract; null for anything else, which changes nothing. */
export function stateFrom(text: unknown): HomeworkState | null {
  if (typeof text !== "string" || text.length > MAX_STATE_CHARS) return null;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!record(value)) return null;
  switch (value.state) {
    case "none":
      return only(value, ["state"]) ? { state: "none" } : null;
    case "reading":
    case "discarded":
      return only(value, ["state", "revision"]) && revision(value.revision) ? { state: value.state, revision: value.revision } : null;
    case "proposed":
      return only(value, ["state", "revision", "sheet"]) && revision(value.revision) && isSheet(value.sheet) && value.sheet.revision === value.revision
        ? { state: "proposed", revision: value.revision, sheet: value.sheet }
        : null;
    case "approved":
      if (!only(value, ["state", "revision", "sheet"]) || !revision(value.revision)) return null;
      if (value.sheet === undefined) return { state: "approved", revision: value.revision };
      return isSheet(value.sheet) && value.sheet.revision === value.revision ? { state: "approved", revision: value.revision, sheet: value.sheet } : null;
    case "failed":
      if (!only(value, ["state", "reason", "revision"]) || !FAILURES.includes(value.reason as Failure)) return null;
      if (value.revision === undefined) return { state: "failed", reason: value.reason as Failure };
      return revision(value.revision) ? { state: "failed", reason: value.reason as Failure, revision: value.revision } : null;
    default:
      return null;
  }
}
