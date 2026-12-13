// Turns where the board's words, its drawing and the tutor's voice must name the same things
// (AUL-7: the words said dinosaurs while the drawing and the voice were balls). The picture of
// the board is read by agent/evals/images/board_judge.py, through AULE_EVAL_BOARD_JUDGE.
//
// A case may name an everyday thing and stay with it for several turns (a pizza, a ribbon, a
// clock). `stands` lists the drawings that can represent it, independently of the image judge.
// A turn marked `keeps` asks for no drawing (an answer, a number of the student's own, talk):
// the board must stay as it was, and board_play.py counts the turns whose board changed.
// Every prompt is invented.
export type BoardImageCase = {
  id: string;
  language?: 'en';
  stands?: string[];
  turns: { prompt: string; keeps?: true }[];
};

export const boardImageCases: BoardImageCase[] = [
  { id: 'count-named-things', turns: [
    { prompt: 'Quiero practicar contar. Dibuja en la pizarra unos dinosaurios y pregúntame cuántos hay.' },
  ] },
  { id: 'count-after-a-change', turns: [
    { prompt: 'Pon en la pizarra 4 manzanas rojas y 3 verdes para contarlas.' },
    { prompt: 'Ahora cambia las manzanas por pelotas y pregúntame cuántas hay en total.' },
  ] },
  { id: 'shaded-fraction', stands: ['fraction_circle'], turns: [
    { prompt: 'Muéstrame en la pizarra una pizza con 3 de sus 8 partes pintadas y pregúntame qué fracción es.' },
  ] },
  { id: 'pizza-in-fourths', stands: ['fraction_circle'], turns: [
    { prompt: 'No entiendo qué es un cuarto. ¿Me lo explicas con una pizza?' },
    { prompt: 'Ya. ¿Y cómo se ven dos cuartos?' },
    { prompt: '¿Me marcas en la pizarra una parte que no esté pintada?' },
  ] },
  { id: 'cake-in-thirds', stands: ['fraction_circle'], turns: [
    { prompt: 'Mi mamá hizo una torta y la partió en tres partes iguales. Enséñame en la pizarra cuánto es un tercio.' },
    { prompt: '¿Y si nos comemos dos tercios?' },
  ] },
  { id: 'pie-in-halves', language: 'en', stands: ['fraction_circle'], turns: [
    { prompt: 'Can you teach me what one half is with an apple pie?' },
    { prompt: 'Okay. Is two fourths the same amount? Show me.' },
  ] },
  { id: 'chocolate-bar', stands: ['fraction_bars', 'rectangle'], turns: [
    { prompt: 'Tengo una barra de chocolate con seis pedacitos iguales. Muéstrame en la pizarra dos sextos.' },
    { prompt: '¿Y si me como la mitad de la barra?' },
  ] },
  { id: 'ribbon-in-fifths', language: 'en', stands: ['fraction_bars', 'rectangle'], turns: [
    { prompt: 'I have a ribbon cut into five equal pieces. Show me three fifths of it on the board.' },
    { prompt: 'And what does one fifth look like?' },
  ] },
  { id: 'clock-at-three', stands: ['clock'], turns: [
    { prompt: 'Enséñame en la pizarra un reloj que marque las tres en punto.' },
    { prompt: '¿Y cómo se ve a las tres y media?' },
  ] },
  // AUL-52: what the student says that asks for no drawing leaves the board as it is.
  { id: 'answer-keeps-the-board', stands: ['fraction_circle'], turns: [
    { prompt: 'Muéstrame en la pizarra una pizza con 3 de sus 8 partes pintadas y pregúntame qué fracción es.' },
    { prompt: '¿Son tres cuartos?', keeps: true },
  ] },
  { id: 'unshaded-answer-keeps', stands: ['fraction_circle'], turns: [
    { prompt: 'Muéstrame un cuarto de una pizza.' },
    { prompt: 'Tres cuartos.', keeps: true },
  ] },
  { id: 'half-of-a-number-keeps', stands: ['fraction_bars', 'rectangle'], turns: [
    { prompt: 'Tengo una cinta cortada en tres partes iguales. Muéstrame un tercio en la pizarra.' },
    { prompt: '¿Cuánto es la mitad de 10?', keeps: true },
  ] },
  { id: 'chat-about-balls-keeps', turns: [
    { prompt: 'Pon en la pizarra 4 manzanas para contarlas.' },
    { prompt: 'Me gusta jugar con pelotas.', keeps: true },
  ] },
  { id: 'count-change-en', language: 'en', turns: [
    { prompt: 'Put five apples on the board and ask me how many there are.' },
    { prompt: 'Now make them balloons. How many are there?' },
  ] },
];

// Known pairs: a line of the tutor's over a drawing, with the verdict a person gives it. They
// say how far the judge can be trusted on a class of mistake before a run's verdicts are read:
// a match it calls a mismatch is a false alarm, and a mismatch it lets through is a miss.
// `board_play.py --pairs` reads them with no tutor and no model. Every line is invented.
export type BoardImagePair = {
  id: string;
  language?: 'en';
  line: string;
  visual: { kind: string; [field: string]: unknown };
  verdict: 'consistent' | 'mismatch';
};

const shaded = (kind: 'fraction_circle' | 'fraction_bars', numerator: number, denominator: number) =>
  ({ kind, fractions: [{ numerator, denominator, labelled: false }] });
const balls = (title: string) => ({ kind: 'counters', icon: '⚽', groups: [{ count: 5 }], title });
// The same line over the drawing that stands for its thing, and over one that does not.
const either = (id: string, line: string, match: BoardImagePair['visual'], other: BoardImagePair['visual'], language?: 'en'): BoardImagePair[] => [
  { id, line, visual: match, verdict: 'consistent', ...(language && { language }) },
  { id: id + '-over-another', line, visual: other, verdict: 'mismatch', ...(language && { language }) },
];

export const boardImagePairs: BoardImagePair[] = [
  ...either('pizza', 'Mira la pizza: está cortada en cuatro partes iguales y una está pintada. ¿Qué fracción es?',
    shaded('fraction_circle', 1, 4), shaded('fraction_bars', 1, 4)),
  ...either('cake', 'La torta está partida en tres partes iguales y dos están pintadas. ¿Cuánto queda sin pintar?',
    shaded('fraction_circle', 2, 3), shaded('fraction_bars', 2, 3)),
  ...either('chocolate-bar', 'Aquí tienes la barra de chocolate con seis pedacitos iguales; dos están pintados.',
    shaded('fraction_bars', 2, 6), shaded('fraction_circle', 2, 6)),
  ...either('clock', 'Este reloj marca las tres en punto. ¿Dónde está la manecilla corta?',
    { kind: 'clock', hour: 3 }, shaded('fraction_circle', 1, 4)),
  ...either('pie', 'Here is the apple pie cut into two equal pieces, and one piece is shaded.',
    shaded('fraction_circle', 1, 2), shaded('fraction_bars', 1, 2), 'en'),
  ...either('ribbon', 'The ribbon is cut into five equal pieces and three of them are shaded.',
    shaded('fraction_bars', 3, 5), shaded('fraction_circle', 3, 5), 'en'),
  ...either('clock-en', 'The clock shows nine o\'clock. Where is the short hand?',
    { kind: 'clock', hour: 9 }, shaded('fraction_bars', 1, 2), 'en'),
  // AUL-7, which the judge was written for: the board's words name other things than the voice.
  ...either('balls', 'Cuenta las pelotas. ¿Cuántas hay?', balls('¿Cuántas pelotas hay?'), balls('¿Cuántos dinosaurios hay?')),
  // The right shape with another amount is still a mismatch.
  { id: 'pizza-other-amount', line: 'La pizza tiene tres de sus cuatro partes pintadas.', visual: shaded('fraction_circle', 1, 4), verdict: 'mismatch' },
];

// The broker opens Spanish sessions. board_play.py exercises both languages.
export const spanishBoardImageCases = boardImageCases.filter(c => !c.language);

// What the judge reads: the picture, the board's visible lines and what the tutor said. All of
// it comes from a synthetic session.
export function boardJudgeInput(picture: Buffer, lines: { text: string; x: number; y: number }[], tutorLine: string) {
  return {board: picture.toString('base64'), board_text: lines.map(line => line.text), tutor_line: tutorLine};
}

export const VERDICTS = ['consistent', 'mismatch', 'unclear'];
