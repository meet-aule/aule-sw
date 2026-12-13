// Turns where the board's words, its drawing and the tutor's voice must name the same things
// (AUL-7: the words said dinosaurs while the drawing and the voice were balls). The picture of
// the board is read by agent/evals/images/board_judge.py, through AULE_EVAL_BOARD_JUDGE.
export const boardImageCases = [
  { id: 'count-named-things', turns: [
    { prompt: 'Quiero practicar contar. Dibuja en la pizarra unos dinosaurios y pregúntame cuántos hay.' },
  ] },
  { id: 'count-after-a-change', turns: [
    { prompt: 'Pon en la pizarra 4 manzanas rojas y 3 verdes para contarlas.' },
    { prompt: 'Ahora cambia las manzanas por pelotas y pregúntame cuántas hay en total.' },
  ] },
  { id: 'shaded-fraction', turns: [
    { prompt: 'Muéstrame en la pizarra una pizza con 3 de sus 8 partes pintadas y pregúntame qué fracción es.' },
  ] },
];

// What the judge reads: the picture, the board's visible lines and what the tutor said. All of
// it comes from a synthetic session.
export function boardJudgeInput(picture: Buffer, lines: { text: string; x: number; y: number }[], tutorLine: string) {
  return {board: picture.toString('base64'), board_text: lines.map(line => line.text), tutor_line: tutorLine};
}

export const VERDICTS = ['consistent', 'mismatch', 'unclear'];
