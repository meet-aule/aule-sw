// The equation of a function drawn on a coordinate plane («2x + 1», «x^2 − 3»,
// «|x|»), read by a parser of its own. The text comes from the tutor's model,
// so it is never run as code (no eval, no Function): it becomes a tree of the
// few operations below and nothing else. Khan Academy's Perseus reads its
// locked functions with its own algebra parser (KAS); this is the part of it a
// school graph needs. apps/agent/src/aule_agent/plane.py reads the same
// grammar to refuse what this one would; contracts/visuals/equation-cases.json
// holds the cases both must agree on.

type Node =
  | { op: "number"; value: number }
  | { op: "variable" }
  | { op: "negate"; arg: Node }
  | { op: "+" | "-" | "*" | "/" | "^"; left: Node; right: Node }
  | { op: "call"; name: FunctionName; arg: Node };

const FUNCTIONS = {
  sin: Math.sin, cos: Math.cos, tan: Math.tan, sqrt: Math.sqrt, abs: Math.abs, ln: Math.log, log: Math.log10, exp: Math.exp,
} as const;
type FunctionName = keyof typeof FUNCTIONS;
const CONSTANTS: Readonly<Record<string, number>> = { pi: Math.PI, "π": Math.PI, e: Math.E };
// Longest first, so «sqrt» is not read as «s», «q»… and «exp» not as «e» then «xp».
const WORDS = ["sqrt", "sin", "cos", "tan", "abs", "exp", "log", "ln", "pi", "π", "e"];

// A tree this deep or this large is not a school equation; the limits keep a
// hostile text from costing more than a few microseconds per sample.
const MAX_DEPTH = 16;
const MAX_NODES = 64;

type Token = { kind: "number"; value: number } | { kind: "word"; word: string } | { kind: "symbol"; symbol: string };

function tokens(source: string, variable: "x" | "y"): Token[] {
  const other = variable === "x" ? "y" : "x";
  const found: Token[] = [];
  const text = source.toLowerCase().replace(/[−–]/g, "-").replace(/[×·]/g, "*").replace(/÷/g, "/");
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    const number = /^(\d+(\.\d+)?|\.\d+)/.exec(text.slice(i));
    if (number) {
      found.push({ kind: "number", value: Number(number[0]) });
      i += number[0].length;
      continue;
    }
    if ("+-*/^()|".includes(c)) {
      found.push({ kind: "symbol", symbol: c });
      i++;
      continue;
    }
    const letters = /^[a-zπ]+/.exec(text.slice(i));
    if (!letters) throw new Error(`unexpected "${c}"`);
    // A run of letters is the names it is made of: «2pix» is 2 · π · x.
    let run = letters[0];
    while (run) {
      const word = run.startsWith(variable) ? variable : WORDS.find((w) => run.startsWith(w));
      if (!word) {
        throw new Error(run.startsWith(other) ? `uses ${other}; write it in ${variable}` : `unknown name "${letters[0]}"`);
      }
      found.push({ kind: "word", word });
      run = run.slice(word.length);
    }
    i += letters[0].length;
  }
  return found;
}

/** The tree of an equation's right side, or an Error saying what is wrong with it. */
export function parse(source: string, variable: "x" | "y" = "x"): Node {
  // «y = 2x + 1» is the same as «2x + 1»: the left side may name the other variable.
  const other = variable === "x" ? "y" : "x";
  const side = source.replace(new RegExp(`^\\s*${other}\\s*=`, "i"), "");
  if (side.includes("=")) throw new Error(`write only the right side, in ${variable}`);
  const list = tokens(side, variable);
  if (!list.length) throw new Error("empty");
  let at = 0;
  let nodes = 0;
  let bars = 0;
  const peek = () => list[at];
  const isSymbol = (token: Token | undefined, symbol: string) => token?.kind === "symbol" && token.symbol === symbol;
  const node = <T extends Node>(made: T, depth: number): T => {
    if (++nodes > MAX_NODES) throw new Error("too long");
    if (depth > MAX_DEPTH) throw new Error("too deeply nested");
    return made;
  };

  const expression = (depth: number): Node => {
    let left = term(depth);
    while (isSymbol(peek(), "+") || isSymbol(peek(), "-")) {
      const op = (list[at++] as { symbol: "+" | "-" }).symbol;
      left = node({ op, left, right: term(depth) }, depth);
    }
    return left;
  };
  // A product may leave out its sign before a name, a bracket or an opening
  // bar: 2x, 3(x + 1), 2|x|. Never before a number, so «x2» is a mistake.
  const startsFactor = (token: Token | undefined) =>
    token?.kind === "word" || isSymbol(token, "(") || (isSymbol(token, "|") && bars === 0);
  const term = (depth: number): Node => {
    let left = factor(depth);
    for (;;) {
      const next = peek();
      if (isSymbol(next, "*") || isSymbol(next, "/")) {
        at++;
        const op = (next as { symbol: "*" | "/" }).symbol;
        left = node({ op, left, right: factor(depth) }, depth);
      } else if (startsFactor(next)) {
        left = node({ op: "*", left, right: factor(depth) }, depth);
      } else return left;
    }
  };
  // A sign binds less than a power, so -x^2 is -(x^2), as in school.
  const factor = (depth: number): Node => {
    if (isSymbol(peek(), "-")) {
      at++;
      return node({ op: "negate", arg: factor(depth + 1) }, depth);
    }
    if (isSymbol(peek(), "+")) {
      at++;
      return factor(depth + 1);
    }
    const base = primary(depth);
    if (!isSymbol(peek(), "^")) return base;
    at++;
    return node({ op: "^", left: base, right: factor(depth + 1) }, depth);
  };
  const closing = (symbol: string) => {
    if (!isSymbol(peek(), symbol)) throw new Error(symbol === "|" ? "a bar | is not closed" : "a bracket is not closed");
    at++;
  };
  const primary = (depth: number): Node => {
    const token = list[at++];
    if (!token) throw new Error("ends too soon");
    if (token.kind === "number") return node({ op: "number", value: token.value }, depth);
    if (token.kind === "word") {
      if (token.word === variable) return node({ op: "variable" }, depth);
      if (token.word in CONSTANTS) return node({ op: "number", value: CONSTANTS[token.word] }, depth);
      if (!isSymbol(peek(), "(")) throw new Error(`${token.word} needs brackets, such as ${token.word}(${variable})`);
      at++;
      const arg = expression(depth + 1);
      closing(")");
      return node({ op: "call", name: token.word as FunctionName, arg }, depth);
    }
    if (token.symbol === "(") {
      const inner = expression(depth + 1);
      closing(")");
      return inner;
    }
    if (token.symbol === "|") {
      bars++;
      const inner = expression(depth + 1);
      bars--;
      closing("|");
      return node({ op: "call", name: "abs", arg: inner }, depth);
    }
    throw new Error(token.symbol === ")" ? "a bracket closes that was not opened" : `"${token.symbol}" is missing a number before it`);
  };

  const tree = expression(0);
  if (at < list.length) {
    const left = list[at];
    throw new Error(left.kind === "symbol" && left.symbol === ")" ? "a bracket closes that was not opened" : "two values in a row; join them with a sign");
  }
  return tree;
}

function evaluate(tree: Node, value: number): number {
  switch (tree.op) {
    case "number": return tree.value;
    case "variable": return value;
    case "negate": return -evaluate(tree.arg, value);
    case "call": return FUNCTIONS[tree.name](evaluate(tree.arg, value));
    case "+": return evaluate(tree.left, value) + evaluate(tree.right, value);
    case "-": return evaluate(tree.left, value) - evaluate(tree.right, value);
    case "*": return evaluate(tree.left, value) * evaluate(tree.right, value);
    case "/": return evaluate(tree.left, value) / evaluate(tree.right, value);
    case "^": return Math.pow(evaluate(tree.left, value), evaluate(tree.right, value));
  }
}

/**
 * The function an equation describes, from its variable to a number, which is
 * NaN or infinite where the function has no value (√ of a negative, 1/0).
 * Throws an Error that says what is wrong with an equation it cannot read.
 */
export function equation(source: string, variable: "x" | "y" = "x"): (value: number) => number {
  const tree = parse(source, variable);
  return (value) => evaluate(tree, value);
}
