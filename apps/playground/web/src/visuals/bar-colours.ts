// The colour of each bar told apart from others, by its name: the tutor says it
// aloud, so the agent works it out the same way (apps/agent/src/aule_agent/colours.py)
// and the tests of both hold them to contracts/visuals/bar-colours.json.
//
// A bar named after a colour has it («Equipo Azul» is blue), and no bar has one
// that another is named after; the rest take the page's four in order.

/** The page's four colours, in the order they are given (Theme.module.css, `--tone-…`). */
export const PAGE = ["orange", "blue", "green", "pink"] as const;
/** Those that only a bar named after them has. */
export const NAMED = ["red", "yellow", "purple", "brown", "black", "white", "grey"] as const;
const COLOURS = [...PAGE, ...NAMED] as const;
type Colour = (typeof COLOURS)[number];
/** For bars none of the four is left for: the ink, copper on the page, is near the red and the brown. */
const PLAIN = ["grey", "ink"] as const;
export type BarColour = Colour | "ink";

/** The words that say each colour, without accents. */
export const WORDS: Readonly<Record<Colour, readonly string[]>> = {
  orange: ["naranja", "naranjas", "anaranjado", "anaranjada", "anaranjados", "anaranjadas", "orange"],
  blue: ["azul", "azules", "azulino", "azulina", "azulinos", "azulinas", "celeste", "celestes", "blue"],
  green: ["verde", "verdes", "green"],
  pink: ["rosado", "rosada", "rosados", "rosadas", "rosa", "rosas", "pink"],
  red: ["rojo", "roja", "rojos", "rojas", "red"],
  yellow: ["amarillo", "amarilla", "amarillos", "amarillas", "yellow"],
  purple: ["morado", "morada", "morados", "moradas", "violeta", "violetas", "lila", "lilas", "purple", "violet"],
  black: ["negro", "negra", "negros", "negras", "black"],
  white: ["blanco", "blanca", "blancos", "blancas", "white"],
  brown: ["marron", "marrones", "brown"],
  grey: ["gris", "grises", "grey", "gray"],
};

/** The colours a name says, in its order. */
function named(name: string) {
  const words = name.toLowerCase().normalize("NFD").replace(/\p{Mn}/gu, "").match(/[a-z]+/g) ?? [];
  return [...new Set(words.flatMap((word) => COLOURS.filter((colour) => WORDS[colour].includes(word))))];
}

/**
 * The colour of each bar, or of each series. `beside` are the labels under a
 * chart of two series: «la barra naranja» over «Naranja» could be either, so
 * their colours are left out while two others remain.
 */
export function barColours(names: readonly string[], beside: readonly string[] = []): BarColour[] {
  const asked = names.map(named);
  const times = (colour: BarColour) => asked.filter((one) => one.some((each) => each === colour)).length;
  const own = asked.map((one) => one.find((colour) => times(colour) === 1));
  const unnamed = own.filter((colour) => !colour).length;
  const labels = new Set<BarColour>(beside.flatMap(named));
  const free = PAGE.filter((colour) => !times(colour));
  let rest: BarColour[] = free.filter((colour) => !labels.has(colour));
  // Two that are not told apart by their names need two colours.
  if (rest.length < Math.min(2, unnamed)) rest.push(...free.filter((colour) => labels.has(colour)));
  if (rest.length < 2) rest = [...rest, ...PLAIN.filter((colour) => !times(colour))].slice(0, 2);
  let next = 0;
  return own.map((colour) => colour ?? rest[next++ % rest.length]);
}
