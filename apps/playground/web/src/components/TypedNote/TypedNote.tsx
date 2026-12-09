import styles from "../../Playground.module.css";
// The line under a field a family types in (typed.js): as it is typed, what
// will be kept of it, or what a name cannot have; after a paste that brought
// invisible characters, that they will not be kept. It is the field's
// description (aria-describedby), not a live region of its own.
import type { TargetedClipboardEvent, TargetedFocusEvent, TargetedInputEvent } from "preact";
import { useRef, useState } from "preact/hooks";

import { NAME_MIN, NICKNAME_MAX, advice, bringsInvisible } from "../../typed.js";

type Advice = { says: string; kept: string; unfit: string | null };

/** What the note under a field says, and the handlers that keep it: `asName` holds the text to a name's rules. */
export function useTypedNote({ asName = false, max = NICKNAME_MAX }: { asName?: boolean; max?: number } = {}) {
  const [note, setNote] = useState<Advice | null>(null);
  const pasted = useRef(false);
  const show = (value: string, done = false): Advice => {
    const read = advice(value, { asName, max, pasted: pasted.current, done }) as Advice;
    setNote(read);
    return read;
  };
  return {
    note,
    check: (value: string) => show(value, true),
    max,
    asName,
    onPaste: (event: TargetedClipboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      pasted.current = bringsInvisible(event.clipboardData?.getData("text") ?? "") as boolean;
    },
    onInput: (event: TargetedInputEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      if (event.inputType !== "insertFromPaste") pasted.current = false;
      show(event.currentTarget.value);
    },
    onBlur: (event: TargetedFocusEvent<HTMLInputElement | HTMLTextAreaElement>) => void show(event.currentTarget.value, true),
    /** The note as the field starts again. */
    reset: () => {
      pasted.current = false;
      setNote(null);
    },
  };
}

export type TypedNoteState = ReturnType<typeof useTypedNote>;

/** Whether a name's note says it does not fit (the field is marked invalid). */
export const unfit = (note: Advice | null) => note?.says === "characters" || note?.says === "length";

export function TypedNote({ id, typed, words }: { id: string; typed: TypedNoteState; words(says: string, values: Record<string, unknown>): string }) {
  const { note, max } = typed;
  const says = note?.says ?? "";
  return (
    <p className={`small-help ${styles.typedNote}`} id={id} hidden={!says} data-tone={note ? (unfit(note) ? "error" : "info") : undefined}>
      {says ? words(says, { text: note?.kept, min: NAME_MIN, max }) : ""}
    </p>
  );
}
