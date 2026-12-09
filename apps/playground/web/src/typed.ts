// What a family types, as the platform keeps it (apps/platform/src/typed.rs):
// cleaned of what is only how it was written, then, for a name the tutor
// says aloud, checked. The page does the same as the parent types, so it can
// say under the field what will be kept and what a name may have; the
// platform cleans and checks again, and its answer is the one that holds.
//
// Cleaning changes how a text is written, never what it says: a letter drawn
// in another style becomes the plain one (NFKC), what shows nothing or only
// steers the text's direction goes, typographic apostrophes and dashes become
// ' and -, and white space becomes single spaces. In a name, `_`, `.`, `,` and
// middle dots become spaces, emoji go, and one space, hyphen or apostrophe is
// left between two words. Pure, but for `watchField`, which is handed the
// elements and the words it uses: the tests import it as it is.

/** The fewest characters a name has, once cleaned. */
export const NAME_MIN = 2;
/** The most characters of a child's name. */
export const NICKNAME_MAX = 40;
/** The combining marks one letter may carry. */
export const MARKS_PER_LETTER = 4;

const APOSTROPHES = /[‘’‛′ʹʻʼ´`]/g;
const DASHES = /[\p{Pd}−]/gu;
const SPLITS_WORDS = /[\p{Pc}.,·•‧・･]/gu;
const WHITE = /\p{White_Space}/u;
const WHITE_RUNS = /\p{White_Space}+/u;
const SHOWS_NOTHING = /[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]/u;
const LETTER = /\p{L}/u;
const MARK = /[\p{Mn}\p{Mc}]/u;
const EMOJI = emojiPattern();

/**
 * A picture, a flag's half, a skin tone or a keycap's frame. A browser whose
 * patterns do not know Extended_Pictographic takes the emoji that show as
 * pictures: the platform removes the rest.
 */
function emojiPattern() {
  try {
    return new RegExp("[\\p{Extended_Pictographic}\\p{Regional_Indicator}\\p{Emoji_Modifier}\\u20E3]", "gu");
  } catch {
    return new RegExp("[\\p{Emoji_Presentation}\\p{Regional_Indicator}\\p{Emoji_Modifier}\\u20E3]", "gu");
  }
}

const plainPunctuation = (text: string) => text.replace(APOSTROPHES, "'").replace(DASHES, "-");
const withoutEmoji = (text: string) => text.replace(EMOJI, " ");
const wordsApart = (text: string) => text.replace(SPLITS_WORDS, " ");
const visible = (text: string) => Array.from(text).filter((c) => WHITE.test(c) || !SHOWS_NOTHING.test(c)).join("");
const singleSpaces = (text: string) => text.split(WHITE_RUNS).filter(Boolean).join(" ");

/** Between two words one space, hyphen or apostrophe: a hyphen if the run has one, else an apostrophe, else a space. */
function joined(text: string) {
  let out = "";
  let between = "";
  for (const c of text) {
    if (c === " " || c === "-" || c === "'") {
      between = between === "-" || c === "-" ? "-" : between === "'" || c === "'" ? "'" : " ";
      continue;
    }
    if (between && out) out += between;
    between = "";
    out += c;
  }
  return out;
}

/**
 * The text as cleaning leaves it, as a name (`asName`) or as any other text,
 * and what each step changed: "punctuation", "emoji", "separators", "styled",
 * "invisible", "spaces", each once, in the order they first changed it.
 */
export function cleaned(raw: unknown, asName = false) {
  let text = typeof raw === "string" ? raw : "";
  const changes: string[] = [];
  const step = (change: string, to: (text: string) => string) => {
    const after = to(text);
    if (after === text) return;
    if (!changes.includes(change)) changes.push(change);
    text = after;
  };
  // Before NFKC, which writes a lone acute accent as a space and a mark.
  step("punctuation", plainPunctuation);
  if (asName) {
    // Before NFKC too, which writes some emoji as letters: «™» as «TM».
    step("emoji", withoutEmoji);
    step("separators", wordsApart);
  }
  step("styled", (text) => text.normalize("NFKC"));
  step("invisible", visible);
  // Again for what NFKC made plain: a full-width apostrophe or underscore.
  step("punctuation", plainPunctuation);
  if (asName) {
    step("emoji", withoutEmoji);
    step("separators", wordsApart);
  }
  // What stood between a letter and its mark is gone: they compose again.
  step("invisible", (text) => text.normalize("NFC"));
  step("spaces", singleSpaces);
  if (asName) step("separators", joined);
  return { text, changes };
}

/** Any text a family types, cleaned; "" when nothing is left of it. */
export const clean = (raw: unknown) => cleaned(raw).text;

/** Letters, each with at most MARKS_PER_LETTER combining marks, and one space, hyphen or apostrophe between them. */
function lettersAndJoins(text: string) {
  // The marks on the letter before, or -1 after a join or at the start.
  let marks = -1;
  for (const c of text) {
    if (LETTER.test(c)) marks = 0;
    else if (MARK.test(c)) {
      if (marks < 0 || marks >= MARKS_PER_LETTER) return false;
      marks += 1;
    } else if (c === " " || c === "-" || c === "'") marks = -1;
    else return false;
  }
  return true;
}

/**
 * A name the tutor says aloud, cleaned and checked: its `text`, what cleaning
 * `changes`d, and `unfit`: "characters" for a character a name does not have,
 * "length" for fewer than NAME_MIN characters or more than `max`, else null.
 * Characters are counted as the platform counts them, by code point.
 */
export function name(raw: unknown, max = NICKNAME_MAX) {
  const { text, changes } = cleaned(raw, true);
  const length = Array.from(text).length;
  const unfit = !lettersAndJoins(text) ? "characters" : length < NAME_MIN || length > max ? "length" : null;
  return { text, changes, unfit };
}

/** Whether a pasted text brought something that shows nothing or steers the direction. */
export const bringsInvisible = (pasted: unknown) => cleaned(pasted).changes.includes("invisible");

/**
 * What the line under a field says of `value`: "characters" or "length" for a
 * name that does not fit, "pasted" after a paste that brought invisible
 * characters, "kept" when what will be kept differs from what was typed in
 * more than its spaces, else "". A name too short is said only once the parent
 * is done (`done`), not at the first letter; an empty field says nothing.
 * `kept` is what will be sent.
 */
export function advice(value: string, { asName = false, max = NICKNAME_MAX, pasted = false, done = false } = {}) {
  const read = asName ? name(value, max) : { ...cleaned(value), unfit: null };
  if (!read.text) return { says: "", kept: read.text, unfit: asName ? "length" : null };
  if (read.unfit === "characters" || (read.unfit === "length" && (done || Array.from(read.text).length > max))) {
    return { says: read.unfit, kept: read.text, unfit: read.unfit };
  }
  if (pasted) return { says: "pasted", kept: read.text, unfit: read.unfit };
  const shown = read.changes.some((change) => change !== "spaces");
  return { says: shown ? "kept" : "", kept: read.text, unfit: read.unfit };
}

/**
 * Has `input` say in `note`, as the parent types or pastes, what `advice`
 * finds; `words(says, values)` gives the words, with {text}, {min} and {max}.
 * A name that does not fit marks the field invalid. Returns the check a form
 * runs before it sends: the cleaned value, or null for a name that does not
 * fit, which the note then says and the field takes the focus.
 */
export function watchField(
  input: HTMLInputElement | HTMLTextAreaElement,
  note: HTMLElement,
  words: (says: string, values: { text: string; min: number; max: number }) => string,
  { asName = false, max = NICKNAME_MAX } = {},
) {
  let pasted = false;
  const show = (done = false) => {
    const read = advice(input.value, { asName, max, pasted, done });
    note.textContent = read.says ? words(read.says, { text: read.kept, min: NAME_MIN, max }) : "";
    note.hidden = !read.says;
    note.dataset.tone = read.says === "characters" || read.says === "length" ? "error" : "info";
    if (asName) input.setAttribute("aria-invalid", String(note.dataset.tone === "error" && !note.hidden));
    return read;
  };
  input.addEventListener("paste", (event) => {
    pasted = bringsInvisible((event as ClipboardEvent).clipboardData?.getData("text") ?? "");
  });
  input.addEventListener("input", (event) => {
    if (!("inputType" in event) || event.inputType !== "insertFromPaste") pasted = false;
    show();
  });
  input.addEventListener("blur", () => show(true));
  return () => {
    const read = show(true);
    if (asName && read.unfit !== null && read.kept) {
      input.focus();
      return null;
    }
    return read.kept;
  };
}
