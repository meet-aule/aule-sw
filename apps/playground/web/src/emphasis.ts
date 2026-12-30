// What a line writes in bold. Words it names between quotation marks («…» in Spanish, “…” in
// English) are written in bold without the marks: the label of a button a hint speaks of
// («Permitir»), and in a notice the words a student may say. So is a phrase the caller gives,
// wherever the line holds it. The nodes are made with createElement and textContent: no markup
// is ever read from a line.

/** A piece of a line: its words, and whether they are written in bold. */
export type Piece = { text: string; strong: boolean };

const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * `text` in pieces, in its order: what it holds between «…» or “…” in bold, without the marks,
 * and `phrase` in bold wherever the text has it, whatever its capitals and the space between its
 * words. A mark with no partner is plain text.
 */
export function pieces(text: string, phrase = ""): Piece[] {
  const named = phrase.trim().split(/\s+/).filter(Boolean).map(literal).join("\\s+");
  const marked = new RegExp(`«([^«»]+)»|“([^“”]+)”${named ? `|(${named})` : ""}`, "giu");
  const found: Piece[] = [];
  let from = 0;
  for (const match of text.matchAll(marked)) {
    if (match.index > from) found.push({ text: text.slice(from, match.index), strong: false });
    found.push({ text: match[1] ?? match[2] ?? match[3], strong: true });
    from = match.index + match[0].length;
  }
  if (from < text.length) found.push({ text: text.slice(from), strong: false });
  return found;
}

/** The same as nodes of `page`: plain text, and a `<strong>` for each piece in bold. */
export function inBold(page: Document, text: string, phrase = ""): (string | HTMLElement)[] {
  return pieces(text, phrase).map((piece) => {
    if (!piece.strong) return piece.text;
    const bold = page.createElement("strong");
    bold.textContent = piece.text;
    return bold;
  });
}
