// What tells the page that an answer was checked and found right.
//
// Nobody sends the page a verdict. The step of a session the engine runs
// (api/step, and what api/answer replies) is «never the answer»: a card and a
// route, with no word of right or wrong; and what the free tutor's checker
// finds stays between the tutor and the platform. One thing in the step still
// moves only with a right answer: the number of the exercise in «Refuerzo»
// (the engine's Etapa 2), which its card's title counts, «Ejercicio 2 de 5».
// There the engine goes on to the next exercise only when its own check, made
// in code, found the answer right, and it tells the child so; a wrong answer,
// a hint or «no sé» keep the exercise, and an engine that gives up goes back
// to the explanation, not on to the next (engine/crates/aule-core, calificar_e2).
//
// Everywhere else a card that moves on tells nothing, and nothing is read from
// it. The questions that find the child's level («tamizaje») and the practice
// exam («simulacion») move on after any answer and say nothing of it, on
// purpose. A guided step, the homework's exercises and a correction also move
// on once the engine has shown the way or set the exercise aside. The answer
// that ends a «Refuerzo» is not told either: the step that follows it looks
// like the one that follows going back to the explanation.

// The cards whose number goes up only by an answer checked right, by their mode.
const COUNTED = new Set(["etapa2"]);

/**
 * Where `step` stands in such a practice: the stop of the route it is at, the
 * number of its exercise and of how many, which are the last two numbers of
 * its card's title. Null for any other step, and for a title that counts nothing.
 */
export function practiceOf(step) {
  const card = step?.card;
  if (!card || !COUNTED.has(card.mode)) return null;
  const counted = /(\d+)\D+(\d+)\D*$/.exec(String(card.title ?? ""));
  if (!counted) return null;
  const [number, of] = [Number(counted[1]), Number(counted[2])];
  if (number < 1 || number > of) return null;
  const stop = (Array.isArray(step.route) ? step.route : []).find((at) => at?.state === "current");
  return { stop: `${stop?.name ?? ""}|${stop?.detail ?? ""}`, number, of };
}

/**
 * The right answers of one session, each told once: look() is true when the
 * step it is shown says an answer was checked right since the looks before it.
 * The first look of a session tells nothing, nor does the first after a
 * reload: what was answered before the page looked is not told late.
 */
export class RightAnswers {
  #at = null;

  look(step) {
    const now = practiceOf(step);
    const before = this.#at;
    // Another stop, or none: the next looks start from here, and there is nothing to tell.
    if (!now || !before || now.stop !== before.stop || now.of !== before.of) {
      this.#at = now;
      return false;
    }
    // The same exercise, or a look that arrived late: an answer already told is not told again.
    if (now.number <= before.number) return false;
    this.#at = now;
    return true;
  }

  forget() {
    this.#at = null;
  }
}
