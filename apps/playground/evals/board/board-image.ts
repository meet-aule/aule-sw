// Turns where the board's words, its drawing and the tutor's voice must name the same things
// (AUL-7: the words said dinosaurs while the drawing and the voice were balls). The picture of
// the board is read by agent/evals/images/board_judge.py, through AULE_EVAL_BOARD_JUDGE.
//
// A case may name an everyday thing and stay with it for several turns (a pizza, a ribbon, a
// clock). `stands` lists the drawings that can represent it, independently of the image judge.
// Every prompt is invented.
export type BoardImageCase = {
  id: string;
  language?: 'en';
  stands?: string[];
  turns: { prompt: string }[];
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
];

// The broker opens Spanish sessions. board_play.py exercises both languages.
export const spanishBoardImageCases = boardImageCases.filter(c => !c.language);

// What the judge reads: the picture, the board's visible lines and what the tutor said. All of
// it comes from a synthetic session.
export function boardJudgeInput(picture: Buffer, lines: { text: string; x: number; y: number }[], tutorLine: string) {
  return {board: picture.toString('base64'), board_text: lines.map(line => line.text), tutor_line: tutorLine};
}

export const VERDICTS = ['consistent', 'mismatch', 'unclear'];
