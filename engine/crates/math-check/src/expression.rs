//! Scoring of an expression or an equation typed on the board, ported from
//! Khan Academy's Perseus: `scoreExpression`
//! (`packages/perseus-score/src/widgets/expression/score-expression.ts`), the
//! `expression` answer type (`packages/perseus-score/src/util/answer-types.ts`)
//! and the comparison of KAS (`packages/kas/src/compare.ts`; `compare`,
//! `sameForm` and `isSimplified` in `packages/kas/src/nodes.ts`).
//!
//! Copyright 2014 and 2022 Khan Academy. Used under the MIT License; see
//! `PERSEUS-LICENSE` next to this crate.
//!
//! As KAS does, two expressions are the same when they agree at many values
//! of their letters: -1, 0 and 1, then whole numbers and fractions of either
//! sign up to 1, 10, 100 and 1000. Where this differs from Perseus, and why:
//! - Every value is an exact fraction, so agreeing means equal, with no
//!   tolerance, and the values come from a generator with a fixed seed: the
//!   same answer always gets the same verdict.
//! - A value where either side has none (a division by zero) is passed over,
//!   as KAS collects x/x to 1 before it evaluates; most values must still be
//!   had by both.
//! - Two equations are the same when one's left side minus its right is a
//!   constant multiple of the other's, a positive one for an inequality. KAS
//!   also divides out a factor with a letter, so x(x - 2) = 0 is x - 2 = 0
//!   there; it is not here, where it would lose a solution.
//! - "Simplified" is KAS's "fully expanded and simplified": nothing to
//!   expand, no like terms, numbers worked out and fractions in lowest terms,
//!   and an equation with its terms gathered and no common factor. A number
//!   divides a term either way: x/2 is as simplified as 1/2 x (KAS takes only
//!   the second).
//! - The right value written in another form, or not simplified, is
//!   `WrongForm`, to try again, as `perseus` does for numbers. Perseus marks
//!   it wrong and its message is lost.
//! - Only what the board's keypad writes: numbers, letters, + − × ÷, a
//!   fraction bar, brackets, whole powers and one relation. No functions
//!   (sin, log, f(x)), roots, π or units, which primary and secondary algebra
//!   on the board does not ask for; a power must be a whole number, which
//!   keeps every value exact.

use std::collections::{BTreeMap, BTreeSet};
use std::fmt;

use num_bigint::BigInt;
use num_integer::Integer;
use num_traits::{One, Signed, Zero};

use crate::number::{self, written};
use crate::{Rational, Reason, Verdict};

/// The longest expression read: a keypad answer is short, and this bounds the work.
const MAX_CHARS: usize = 200;
const MAX_DEPTH: usize = 24;
/// The largest power written: x^12 is already past any exercise on the board.
const MAX_EXPONENT: i64 = 12;
/// Past this many bits a value is passed over, as one with no value is:
/// 1000^12 has 120, and a power of a power can grow without bound.
const MAX_BITS: u64 = 4096;
/// Values at which both sides must have one for an answer to be judged: of 31
/// (`points`), a division by zero takes one value, rarely two.
const MOST_SKIPPED: usize = 8;
/// The seed of the values tried: fixed, so a verdict never changes between runs.
const SEED: u64 = 0x5eed_a01e_2026_1212;

/// An expression as it was written: the shape is kept, which `same_form` and
/// `simplified` read, and its value is worked out at given values of its letters.
#[derive(Clone, Debug, PartialEq, Eq)]
enum Node {
    Number(Rational),
    Letter(char),
    /// Terms added; one taken away is a `Negative` term.
    Sum(Vec<Node>),
    /// Factors multiplied, with a sign or side by side (2x, x(x + 1)).
    Product(Vec<Node>),
    Quotient(Box<Node>, Box<Node>),
    /// A whole power, with how it was written: (x + 1)^(1 + 1) is a square.
    Power(Box<Node>, Box<Node>, i64),
    Negative(Box<Node>),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Relation {
    Equal,
    NotEqual,
    Less,
    LessOrEqual,
    Greater,
    GreaterOrEqual,
}

impl Relation {
    fn sign(self) -> &'static str {
        match self {
            Self::Equal => "=",
            Self::NotEqual => "≠",
            Self::Less => "<",
            Self::LessOrEqual => "≤",
            Self::Greater => ">",
            Self::GreaterOrEqual => "≥",
        }
    }

    /// The same relation read from right to left: a > b is b < a.
    fn flipped(self) -> Self {
        match self {
            Self::Greater => Self::Less,
            Self::GreaterOrEqual => Self::LessOrEqual,
            Self::Less => Self::Greater,
            Self::LessOrEqual => Self::GreaterOrEqual,
            same => same,
        }
    }

    fn is_equality(self) -> bool {
        matches!(self, Self::Equal | Self::NotEqual)
    }
}

/// An expression, or an equation or inequality: one relation between two.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Expression {
    left: Node,
    relation: Option<(Relation, Node)>,
}

// Reading ---------------------------------------------------------------------

#[derive(Clone, Debug, PartialEq, Eq)]
enum Token {
    Number(Rational),
    Letter(char),
    Plus,
    Minus,
    Times,
    Over,
    Caret,
    Open,
    Close,
    Relation(Relation),
}

/// The tokens of what was typed, or None at a sign this does not read.
/// `decimal_comma` says a comma marks decimals, as the board's keypad writes
/// them in Spanish; a point always does: nobody groups thousands in an
/// expression.
fn lex(text: &str, decimal_comma: bool) -> Option<Vec<Token>> {
    let chars: Vec<char> = text.chars().collect();
    let mut tokens = Vec::new();
    let mut at = 0;
    while at < chars.len() {
        let c = chars[at];
        let next = chars.get(at + 1).copied();
        let mark = |c: char| c == '.' || (decimal_comma && c == ',');
        if c.is_ascii_digit() || (mark(c) && next.is_some_and(|n| n.is_ascii_digit())) {
            let start = at;
            let mut marks = 0;
            while at < chars.len()
                && (chars[at].is_ascii_digit()
                    || (mark(chars[at]) && chars.get(at + 1).is_some_and(char::is_ascii_digit)))
            {
                marks += usize::from(mark(chars[at]));
                at += 1;
            }
            if marks > 1 {
                return None;
            }
            let literal: String = chars[start..at]
                .iter()
                .map(|&c| if c == ',' { '.' } else { c })
                .collect();
            // ".5" is 0.5, as a keyboard writes it.
            let literal = if literal.starts_with('.') {
                format!("0{literal}")
            } else {
                literal
            };
            tokens.push(Token::Number(number::decimal(&literal)?));
            continue;
        }
        let two: String = chars[at..(at + 2).min(chars.len())].iter().collect();
        let (token, used) = match (c, two.as_str()) {
            (_, "<=") => (Token::Relation(Relation::LessOrEqual), 2),
            (_, ">=") => (Token::Relation(Relation::GreaterOrEqual), 2),
            (_, "<>" | "!=") => (Token::Relation(Relation::NotEqual), 2),
            (_, "**") => (Token::Caret, 2),
            (c, _) if c.is_whitespace() => {
                at += 1;
                continue;
            }
            (c, _) if c.is_ascii_alphabetic() => (Token::Letter(c), 1),
            ('+', _) => (Token::Plus, 1),
            ('-' | '−' | '–', _) => (Token::Minus, 1),
            ('*' | '×' | '·' | '⋅' | '•', _) => (Token::Times, 1),
            ('/' | '÷' | ':' | '⁄', _) => (Token::Over, 1),
            ('^', _) => (Token::Caret, 1),
            ('(' | '[', _) => (Token::Open, 1),
            (')' | ']', _) => (Token::Close, 1),
            ('=', _) => (Token::Relation(Relation::Equal), 1),
            ('≠', _) => (Token::Relation(Relation::NotEqual), 1),
            ('<', _) => (Token::Relation(Relation::Less), 1),
            ('>', _) => (Token::Relation(Relation::Greater), 1),
            ('≤', _) => (Token::Relation(Relation::LessOrEqual), 1),
            ('≥', _) => (Token::Relation(Relation::GreaterOrEqual), 1),
            // x² from a keyboard is x^2.
            ('²', _) => {
                tokens.extend([Token::Caret, Token::Number(whole(2))]);
                at += 1;
                continue;
            }
            ('³', _) => {
                tokens.extend([Token::Caret, Token::Number(whole(3))]);
                at += 1;
                continue;
            }
            _ => return None,
        };
        tokens.push(token);
        at += used;
    }
    Some(tokens)
}

fn whole(n: i64) -> Rational {
    Rational::from_integer(BigInt::from(n))
}

fn is_one(value: &Rational) -> bool {
    value.is_integer() && value.numer().is_one()
}

struct Parser {
    tokens: Vec<Token>,
    at: usize,
    depth: usize,
}

impl Parser {
    fn peek(&self) -> Option<&Token> {
        self.tokens.get(self.at)
    }

    fn eat(&mut self, token: &Token) -> bool {
        let found = self.peek() == Some(token);
        self.at += usize::from(found);
        found
    }

    fn deeper(&mut self) -> Option<()> {
        self.depth += 1;
        (self.depth <= MAX_DEPTH).then_some(())
    }

    /// Terms joined by + and −.
    fn sum(&mut self) -> Option<Node> {
        self.deeper()?;
        let mut terms = vec![self.product()?];
        loop {
            if self.eat(&Token::Plus) {
                terms.push(self.product()?);
            } else if self.eat(&Token::Minus) {
                terms.push(Node::Negative(Box::new(self.product()?)));
            } else {
                break;
            }
        }
        self.depth -= 1;
        Some(if terms.len() == 1 {
            terms.remove(0)
        } else {
            Node::Sum(terms)
        })
    }

    /// Factors multiplied or divided from left to right, written with a sign
    /// or side by side: 1/2x is a half of x, as 1 ÷ 2 × x. A sign in front is
    /// the whole term's: −2x is −(2x), as KAS reads a negative number.
    fn product(&mut self) -> Option<Node> {
        if self.eat(&Token::Minus) {
            self.deeper()?;
            let inner = self.product()?;
            self.depth -= 1;
            return Some(Node::Negative(Box::new(inner)));
        }
        if self.eat(&Token::Plus) {
            return self.product();
        }
        let mut node = self.power()?;
        loop {
            if self.eat(&Token::Times) {
                node = times(node, self.signed()?);
            } else if self.eat(&Token::Over) {
                node = Node::Quotient(Box::new(node), Box::new(self.signed()?));
            } else if matches!(
                self.peek(),
                Some(Token::Letter(_) | Token::Open | Token::Number(_))
            ) {
                // Two numbers side by side are not one: 2 3 could be 23, 6 or 2 and 3.
                let number = matches!(self.peek(), Some(Token::Number(_)));
                if number && ends_in_number(&node) {
                    return None;
                }
                node = times(node, self.power()?);
            } else {
                return Some(node);
            }
        }
    }

    fn signed(&mut self) -> Option<Node> {
        if self.eat(&Token::Minus) {
            self.deeper()?;
            let inner = self.signed()?;
            self.depth -= 1;
            return Some(Node::Negative(Box::new(inner)));
        }
        if self.eat(&Token::Plus) {
            return self.signed();
        }
        self.power()
    }

    /// A power is read from the right: 2^3^2 is 2^9. Its exponent has no
    /// letter and works out to a whole number, so every value stays exact.
    fn power(&mut self) -> Option<Node> {
        let base = self.atom()?;
        if !self.eat(&Token::Caret) {
            return Some(base);
        }
        self.deeper()?;
        let exponent = self.exponent()?;
        self.depth -= 1;
        if !letters_of(&exponent).is_empty() {
            return None;
        }
        let value = eval(&exponent, &BTreeMap::new())?;
        if !value.is_integer() || value.numer().abs() > BigInt::from(MAX_EXPONENT) {
            return None;
        }
        let n = i64::try_from(value.numer()).ok()?;
        Some(Node::Power(Box::new(base), Box::new(exponent), n))
    }

    fn exponent(&mut self) -> Option<Node> {
        if self.eat(&Token::Minus) {
            return Some(Node::Negative(Box::new(self.exponent()?)));
        }
        if self.eat(&Token::Plus) {
            return self.exponent();
        }
        self.power()
    }

    fn atom(&mut self) -> Option<Node> {
        match self.peek()?.clone() {
            Token::Number(value) => {
                self.at += 1;
                Some(Node::Number(value))
            }
            Token::Letter(letter) => {
                self.at += 1;
                Some(Node::Letter(letter))
            }
            Token::Open => {
                self.at += 1;
                let inner = self.sum()?;
                self.eat(&Token::Close).then_some(inner)
            }
            _ => None,
        }
    }
}

fn ends_in_number(node: &Node) -> bool {
    match node {
        Node::Number(_) => true,
        Node::Product(factors) => factors.last().is_some_and(ends_in_number),
        Node::Quotient(_, bottom) => ends_in_number(bottom),
        Node::Negative(inner) => ends_in_number(inner),
        _ => false,
    }
}

/// `a × b`, one product however many factors.
fn times(a: Node, b: Node) -> Node {
    match a {
        Node::Product(mut factors) => {
            factors.push(b);
            Node::Product(factors)
        }
        a => Node::Product(vec![a, b]),
    }
}

impl Expression {
    /// Reads an expression, or one relation between two: "2x + 3",
    /// "(x + 1)(x − 2)", "y = 2x + 1", "x ≥ 3". None when it is not one this
    /// reads. `decimal_comma` says a comma marks decimals (Spanish).
    pub fn parse(text: &str, decimal_comma: bool) -> Option<Self> {
        if text.chars().count() > MAX_CHARS {
            return None;
        }
        let tokens = lex(text, decimal_comma)?;
        let mut parser = Parser {
            tokens,
            at: 0,
            depth: 0,
        };
        let left = parser.sum()?;
        let relation = match parser.peek() {
            Some(Token::Relation(relation)) => {
                let relation = *relation;
                parser.at += 1;
                Some((relation, parser.sum()?))
            }
            _ => None,
        };
        (parser.at == parser.tokens.len()).then_some(Self { left, relation })
    }

    /// The letters in it, as KAS's `getVars`: x and X are two.
    pub fn letters(&self) -> BTreeSet<char> {
        let mut found = letters_of(&self.left);
        if let Some((_, right)) = &self.relation {
            found.extend(letters_of(right));
        }
        found
    }
}

fn letters_of(node: &Node) -> BTreeSet<char> {
    let mut found = BTreeSet::new();
    let mut stack = vec![node];
    while let Some(node) = stack.pop() {
        match node {
            Node::Number(_) => {}
            Node::Letter(letter) => {
                found.insert(*letter);
            }
            Node::Sum(items) | Node::Product(items) => stack.extend(items),
            Node::Quotient(a, b) | Node::Power(a, b, _) => stack.extend([&**a, &**b]),
            Node::Negative(inner) => stack.push(inner),
        }
    }
    found
}

// Values ----------------------------------------------------------------------

type Values = BTreeMap<char, Rational>;

/// The value at given values of the letters; None where there is none (a
/// division by zero) or it is too large to be worth working out.
fn eval(node: &Node, values: &Values) -> Option<Rational> {
    let value = match node {
        Node::Number(value) => value.clone(),
        Node::Letter(letter) => values.get(letter)?.clone(),
        Node::Sum(terms) => terms
            .iter()
            .try_fold(Rational::from_integer(BigInt::zero()), |sum, term| {
                Some(sum + eval(term, values)?)
            })?,
        Node::Product(factors) => factors
            .iter()
            .try_fold(Rational::one(), |product, factor| {
                Some(product * eval(factor, values)?)
            })?,
        Node::Quotient(top, bottom) => {
            let bottom = eval(bottom, values)?;
            if bottom.is_zero() {
                return None;
            }
            eval(top, values)? / bottom
        }
        Node::Power(base, _, n) => power(eval(base, values)?, *n)?,
        Node::Negative(inner) => -eval(inner, values)?,
    };
    (value.numer().bits() + value.denom().bits() <= MAX_BITS).then_some(value)
}

fn power(base: Rational, n: i64) -> Option<Rational> {
    let exponent = u32::try_from(n.unsigned_abs()).ok()?;
    let raised = Rational::new(base.numer().pow(exponent), base.denom().pow(exponent));
    if n >= 0 {
        Some(raised)
    } else if raised.is_zero() {
        None
    } else {
        Some(Rational::one() / raised)
    }
}

/// The generator of the tests in this crate: the same numbers on every run.
struct Random(u64);

impl Random {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }

    fn below(&mut self, limit: u64) -> u64 {
        self.next() % limit
    }
}

#[derive(Clone, Copy)]
enum Draw {
    Constant(i64),
    /// A whole number between 0 and the size, of the sign.
    Whole(i64),
    /// A fraction between 0 and the size, of the sign, with a denominator
    /// up to 97: what KAS's floats stand for, exactly.
    Fraction(i64),
}

impl Draw {
    fn value(self, random: &mut Random) -> Rational {
        match self {
            Self::Constant(n) => whole(n),
            Self::Whole(size) => {
                let n = i64::try_from(random.below(size.unsigned_abs() + 1)).unwrap_or(0);
                whole(n * size.signum())
            }
            Self::Fraction(size) => {
                let denominator = 2 + random.below(96);
                let top = random.below(size.unsigned_abs() * denominator);
                let value = Rational::new(BigInt::from(top), BigInt::from(denominator));
                if size < 0 {
                    -value
                } else {
                    value
                }
            }
        }
    }
}

/// The values KAS tries: -1, 0 and 1 for every letter, then, twice over, two
/// whole numbers and two fractions in each of four sizes and both signs, a
/// value for each letter.
fn points(letters: &BTreeSet<char>) -> Vec<Values> {
    let mut draws = vec![Draw::Constant(-1), Draw::Constant(0), Draw::Constant(1)];
    let sized: Vec<Draw> = [1, 10, 100, 1000]
        .into_iter()
        .flat_map(|size| {
            let wholes = [Draw::Whole(size), Draw::Whole(-size)];
            let fractions = [Draw::Fraction(size), Draw::Fraction(-size)];
            // KAS has no whole numbers below one.
            if size == 1 {
                fractions.to_vec()
            } else {
                [wholes, fractions].concat()
            }
        })
        .collect();
    draws.extend(sized.iter().chain(&sized));
    let mut random = Random(SEED);
    draws
        .into_iter()
        .map(|draw| {
            letters
                .iter()
                .map(|letter| (*letter, draw.value(&mut random)))
                .collect()
        })
        .collect()
}

/// Whether two expressions have the same value wherever both have one
/// (KAS's `Expr.compare`), at enough values to tell.
fn same_values(a: &Node, b: &Node) -> bool {
    let letters: BTreeSet<char> = letters_of(a).union(&letters_of(b)).copied().collect();
    if letters.is_empty() {
        return match (eval(a, &Values::new()), eval(b, &Values::new())) {
            (Some(x), Some(y)) => x == y,
            _ => false,
        };
    }
    let mut skipped = 0;
    for values in points(&letters) {
        match (eval(a, &values), eval(b, &values)) {
            (Some(x), Some(y)) if x != y => return false,
            (Some(_), Some(_)) => {}
            _ => skipped += 1,
        }
    }
    skipped <= MOST_SKIPPED
}

/// The left side minus the right, as an equation is compared: smaller side on
/// the left for an inequality (KAS's `Eq.normalize`).
fn difference(left: &Node, relation: Relation, right: &Node) -> (Relation, Node) {
    let (relation, left, right) = match relation {
        Relation::Greater | Relation::GreaterOrEqual => (relation.flipped(), right, left),
        _ => (relation, left, right),
    };
    let node = Node::Sum(vec![left.clone(), Node::Negative(Box::new(right.clone()))]);
    (relation, node)
}

/// Whether two equations or inequalities say the same (KAS's `Eq.compare`):
/// one difference is the other times a constant that is not zero, and a
/// positive one when the relation has a direction.
fn same_relation(a: (&Node, Relation, &Node), b: (&Node, Relation, &Node)) -> bool {
    let (relation, first) = difference(a.0, a.1, a.2);
    let (other, second) = difference(b.0, b.1, b.2);
    if relation != other {
        return false;
    }
    let letters: BTreeSet<char> = letters_of(&first)
        .union(&letters_of(&second))
        .copied()
        .collect();
    let checked = if letters.is_empty() {
        vec![Values::new()]
    } else {
        points(&letters)
    };
    let total = checked.len();
    let mut ratio: Option<Rational> = None;
    let mut skipped = 0;
    for values in checked {
        let (Some(x), Some(y)) = (eval(&first, &values), eval(&second, &values)) else {
            skipped += 1;
            continue;
        };
        if y.is_zero() {
            if !x.is_zero() {
                return false;
            }
            continue;
        }
        let here = x / y;
        match &ratio {
            None => ratio = Some(here),
            Some(constant) if *constant != here => return false,
            Some(_) => {}
        }
    }
    if skipped > MOST_SKIPPED.min(total.saturating_sub(1)) {
        return false;
    }
    match ratio {
        // Both sides were zero wherever they had a value: x = x and 1 = 1.
        None => true,
        Some(constant) if constant.is_zero() => false,
        Some(constant) => relation.is_equality() || constant > whole(0),
    }
}

/// Whether two typed answers are the same expression or the same equation.
pub fn same_value(a: &Expression, b: &Expression) -> bool {
    match (&a.relation, &b.relation) {
        (None, None) => same_values(&a.left, &b.left),
        (Some((r, right)), Some((s, other))) => {
            same_relation((&a.left, *r, right), (&b.left, *s, other))
        }
        _ => false,
    }
}

// Form --------------------------------------------------------------------------

/// Nested sums and products joined, as brackets that change nothing are
/// left out: (a + b) + c is a + b + c.
fn flattened(node: &Node) -> Node {
    match node {
        Node::Sum(terms) => Node::Sum(
            terms
                .iter()
                .map(flattened)
                .flat_map(|term| match term {
                    Node::Sum(inner) => inner,
                    term => vec![term],
                })
                .collect(),
        ),
        Node::Product(factors) => Node::Product(
            factors
                .iter()
                .map(flattened)
                .flat_map(|factor| match factor {
                    Node::Product(inner) => inner,
                    factor => vec![factor],
                })
                .collect(),
        ),
        Node::Quotient(a, b) => Node::Quotient(Box::new(flattened(a)), Box::new(flattened(b))),
        Node::Power(base, exponent, n) => {
            Node::Power(Box::new(flattened(base)), Box::new(flattened(exponent)), *n)
        }
        Node::Negative(inner) => Node::Negative(Box::new(flattened(inner))),
        leaf => leaf.clone(),
    }
}

/// The shape of an expression with terms and factors in a fixed order and,
/// unless `signs`, every sign taken off (KAS's `strip` and `normalize`):
/// without signs, the same for (x + 1)(x − 2) and (x − 2)(x + 1), not for
/// x² − x − 2. With them, it tells x + 1 from x − 1, as like terms are told.
fn shape_of(node: &Node, signs: bool) -> String {
    fn of(node: &Node, signs: bool) -> String {
        match node {
            Node::Number(value) if signs => written(value),
            Node::Number(value) => written(&value.abs()),
            Node::Letter(letter) => letter.to_string(),
            Node::Sum(terms) => sorted("+", terms, signs),
            Node::Product(factors) => sorted("*", factors, signs),
            Node::Quotient(a, b) => format!("/({},{})", of(a, signs), of(b, signs)),
            Node::Power(base, exponent, _) => {
                format!("^({},{})", of(base, signs), of(exponent, signs))
            }
            Node::Negative(inner) if signs => format!("-({})", of(inner, signs)),
            Node::Negative(inner) => of(inner, signs),
        }
    }
    fn sorted(sign: &str, items: &[Node], signs: bool) -> String {
        let mut shapes: Vec<String> = items.iter().map(|item| of(item, signs)).collect();
        shapes.sort();
        format!("{sign}({})", shapes.join(","))
    }
    of(&flattened(node), signs)
}

fn shape(node: &Node) -> String {
    shape_of(node, false)
}

/// Whether two answers are written alike (KAS's `sameForm`), the sides of an
/// equality either way round. Only asked of two that `same_value` found equal.
pub fn same_form(a: &Expression, b: &Expression) -> bool {
    match (&a.relation, &b.relation) {
        (None, None) => shape(&a.left) == shape(&b.left),
        (Some((r, right)), Some((s, other))) => {
            let (r, left, right) = oriented(*r, &a.left, right);
            let (s, first, second) = oriented(*s, &b.left, other);
            let straight = shape(left) == shape(first) && shape(right) == shape(second);
            let crossed = shape(left) == shape(second) && shape(right) == shape(first);
            r == s && (straight || (r.is_equality() && crossed))
        }
        _ => false,
    }
}

fn oriented<'a>(
    relation: Relation,
    left: &'a Node,
    right: &'a Node,
) -> (Relation, &'a Node, &'a Node) {
    match relation {
        Relation::Greater | Relation::GreaterOrEqual => (relation.flipped(), right, left),
        _ => (relation, left, right),
    }
}

// Simplified ------------------------------------------------------------------

/// A term as written, its sign aside: numbers, and letters and sums each
/// with a power, above and below.
#[derive(Default)]
struct Term {
    numbers: Vec<Rational>,
    /// A number divided by: 3/4 has 4 here.
    under: Vec<Rational>,
    /// Each factor that is not a number, with its power, by its shape.
    factors: Vec<(String, i64, Node)>,
}

/// The factors of a term, read through products, quotients and signs.
fn factor_into(node: &Node, over: bool, term: &mut Term) -> Option<()> {
    match node {
        Node::Number(value) if over => term.under.push(value.clone()),
        Node::Number(value) => term.numbers.push(value.clone()),
        Node::Product(factors) => {
            for factor in factors {
                factor_into(factor, over, term)?;
            }
        }
        Node::Quotient(a, b) => {
            factor_into(a, over, term)?;
            factor_into(b, !over, term)?;
        }
        // A sign inside a product is still to be gathered: 2·(−x) is −2x.
        Node::Negative(_) => return None,
        Node::Power(base, exponent, n) => {
            // x^1, x^0 and x^(1 + 1) are worked out; x^-2 is as good as 1/x^2.
            let plain = match exponent.as_ref() {
                Node::Number(_) => true,
                Node::Negative(inner) => matches!(**inner, Node::Number(_)),
                _ => false,
            };
            if !plain || *n == 0 || *n == 1 {
                return None;
            }
            let n = if over { -n } else { *n };
            term.factors.push((shape_of(base, true), n, (**base).clone()));
        }
        other => term
            .factors
            .push((shape_of(other, true), if over { -1 } else { 1 }, other.clone())),
    }
    Some(())
}

/// What a simplified term is made of, for telling like terms apart: its
/// factors that are not numbers. None when the term itself can be simplified.
fn simple_term(node: &Node) -> Option<(String, bool)> {
    let mut term = Term::default();
    let body = match node {
        Node::Negative(inner) => inner.as_ref(),
        other => other,
    };
    factor_into(body, false, &mut term)?;
    let Term {
        numbers,
        under,
        factors,
        ..
    } = term;
    // One number on top and one below at most: 2·3x is 6x and 4/6 is 2/3.
    if numbers.len() > 1 || under.len() > 1 {
        return None;
    }
    let top = numbers.first();
    let bottom = under.first();
    if top.is_some_and(Rational::is_zero) && (bottom.is_some() || !factors.is_empty()) {
        return None;
    }
    if let Some(bottom) = bottom {
        // A fraction of whole numbers in lowest terms, and not over one.
        let top = top.cloned().unwrap_or_else(Rational::one);
        let whole_parts = top.is_integer() && bottom.is_integer();
        if !whole_parts
            || is_one(bottom)
            || bottom.is_zero()
            || !top.numer().gcd(bottom.numer()).is_one()
        {
            return None;
        }
    }
    // 1x and x·1 are x; a number alone, or over a letter (1/x), is fine.
    if top.is_some_and(is_one) && bottom.is_none() && factors.iter().any(|(_, n, _)| *n > 0) {
        return None;
    }
    let mut seen = BTreeSet::new();
    let mut key: Vec<String> = Vec::new();
    let has_letter_below = factors
        .iter()
        .any(|(_, n, node)| *n < 0 && !letters_of(node).is_empty());
    for (shape, n, node) in &factors {
        // x·x is x², x/x is 1: each factor once.
        if !seen.insert(shape.clone()) || *n == 0 {
            return None;
        }
        match node {
            Node::Letter(_) => {}
            // A sum is expanded unless it is all there is above a letter below,
            // or it is below: (x + 1)/(x − 1) stays as it is, 2(x + 1) does not.
            Node::Sum(_) => {
                let alone_above = *n == 1
                    && factors.len() > 1
                    && has_letter_below
                    && numbers.is_empty()
                    && factors.iter().filter(|(_, m, _)| *m > 0).count() == 1;
                if !((*n == -1 || alone_above) && simplified_node(node)) {
                    return None;
                }
            }
            // A number to a power, a power of a power or of a product, and
            // anything else under a power, is worked out.
            _ => return None,
        }
        key.push(format!("{shape}^{n}"));
    }
    key.sort();
    Some((key.join("·"), factors.is_empty()))
}

/// KAS's `isSimplified` for an expression: no like terms, at most one
/// number, nothing left to work out in any term.
fn simplified_node(node: &Node) -> bool {
    let node = flattened(node);
    let terms: Vec<&Node> = match &node {
        Node::Sum(terms) => terms.iter().collect(),
        other => vec![other],
    };
    let mut keys = BTreeSet::new();
    for term in &terms {
        let Some((key, number)) = simple_term(term) else {
            return false;
        };
        // 0 alone is simplified; x + 0 is not.
        if number && terms.len() > 1 && eval(term, &Values::new()).is_some_and(|v| v.is_zero()) {
            return false;
        }
        // A sign taken away twice, as in x − (−2), is gathered too.
        if let Node::Negative(inner) = term {
            if matches!(**inner, Node::Negative(_)) {
                return false;
            }
        }
        if !keys.insert(key) {
            return false;
        }
    }
    true
}

/// The numbers of every term of an equation, both sides on one: KAS divides
/// through by what they share and multiplies out the fractions.
fn coefficients(node: &Node) -> Option<Vec<Rational>> {
    let node = flattened(node);
    let terms: Vec<&Node> = match &node {
        Node::Sum(terms) => terms.iter().collect(),
        other => vec![other],
    };
    terms
        .into_iter()
        .map(|term| {
            let mut parts = Term::default();
            let body = match term {
                Node::Negative(inner) => inner.as_ref(),
                other => other,
            };
            factor_into(body, false, &mut parts)?;
            let top = parts.numbers.first().cloned().unwrap_or_else(Rational::one);
            Some(match parts.under.first() {
                Some(bottom) => top / bottom.clone(),
                None => top,
            })
        })
        .collect()
}

/// Whether an answer is written fully expanded and simplified (KAS's
/// `isSimplified`). An equation also has its terms gathered, so no term on
/// one side is like one on the other, and its whole coefficients share no
/// factor: 2x = 4 is x = 2, and x/2 = 3 is x = 6.
pub fn simplified(expression: &Expression) -> bool {
    let Some((_, right)) = &expression.relation else {
        return simplified_node(&expression.left);
    };
    if !simplified_node(&expression.left) || !simplified_node(right) {
        return false;
    }
    let both = Node::Sum(vec![
        expression.left.clone(),
        Node::Negative(Box::new(right.clone())),
    ]);
    let flat = flattened(&both);
    let Node::Sum(terms) = &flat else { return true };
    let mut keys = BTreeSet::new();
    for term in terms {
        let inner = match term {
            Node::Negative(inner) => inner.as_ref(),
            other => other,
        };
        // A side that is a sum shows each of its terms.
        let parts: Vec<&Node> = match inner {
            Node::Sum(parts) => parts.iter().collect(),
            other => vec![other],
        };
        for part in parts {
            let Some((key, _)) = simple_term(part) else {
                return false;
            };
            // 0 on one side is how an equation is written: x − 2 = 0.
            if eval(part, &Values::new()).is_some_and(|v| v.is_zero()) {
                continue;
            }
            if !keys.insert(key) {
                return false;
            }
        }
    }
    let Some(numbers) = coefficients(&Node::Sum(
        terms
            .iter()
            .flat_map(|term| match term {
                Node::Negative(inner) => match inner.as_ref() {
                    Node::Sum(parts) => parts.clone(),
                    other => vec![other.clone()],
                },
                Node::Sum(parts) => parts.clone(),
                other => vec![other.clone()],
            })
            .filter(|part| !eval(part, &Values::new()).is_some_and(|v| v.is_zero()))
            .collect(),
    )) else {
        return false;
    };
    if numbers.iter().any(|n| !n.is_integer()) {
        return false;
    }
    let common = numbers
        .iter()
        .fold(BigInt::zero(), |gcd, n| gcd.gcd(n.numer()));
    common.is_zero() || common.is_one()
}

// Writing -----------------------------------------------------------------------

/// The expression as it was read, written plainly for the tutor and the review:
/// "2x + 3", "(x + 1)(x - 2)", "y = 2x + 1".
impl fmt::Display for Expression {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", Show(&self.left))?;
        if let Some((relation, right)) = &self.relation {
            write!(f, " {} {}", relation.sign(), Show(right))?;
        }
        Ok(())
    }
}

struct Show<'a>(&'a Node);

impl fmt::Display for Show<'_> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        fn grouped(f: &mut fmt::Formatter<'_>, node: &Node, when: bool) -> fmt::Result {
            if when {
                write!(f, "({})", Show(node))
            } else {
                write!(f, "{}", Show(node))
            }
        }
        let compound = |node: &Node| matches!(node, Node::Sum(_) | Node::Negative(_));
        match self.0 {
            Node::Number(value) => f.write_str(&written(value)),
            Node::Letter(letter) => write!(f, "{letter}"),
            Node::Sum(terms) => {
                for (i, term) in terms.iter().enumerate() {
                    match term {
                        Node::Negative(inner) if i > 0 => {
                            f.write_str(" - ")?;
                            grouped(f, inner, compound(inner))?;
                        }
                        term if i > 0 => write!(f, " + {}", Show(term))?,
                        term => write!(f, "{}", Show(term))?,
                    }
                }
                Ok(())
            }
            Node::Product(factors) => {
                for (i, factor) in factors.iter().enumerate() {
                    // A number after the first factor needs its sign: 2·3, x·2.
                    if i > 0 && matches!(factor, Node::Number(_) | Node::Negative(_)) {
                        f.write_str("·")?;
                    }
                    grouped(
                        f,
                        factor,
                        compound(factor) || (i > 0 && matches!(factor, Node::Quotient(..))),
                    )?;
                }
                Ok(())
            }
            Node::Quotient(a, b) => {
                let wrap = |node: &Node| {
                    matches!(
                        node,
                        Node::Sum(_) | Node::Negative(_) | Node::Product(_) | Node::Quotient(..)
                    )
                };
                grouped(
                    f,
                    a,
                    wrap(a) && !matches!(**a, Node::Product(_) | Node::Quotient(..)),
                )?;
                f.write_str("/")?;
                grouped(f, b, wrap(b))
            }
            Node::Power(base, exponent, _) => {
                let plain = matches!(**base, Node::Letter(_))
                    || matches!(&**base, Node::Number(value) if value.is_integer() && !value.numer().is_negative());
                grouped(f, base, !plain)?;
                f.write_str("^")?;
                grouped(
                    f,
                    exponent,
                    !matches!(**exponent, Node::Number(_) | Node::Letter(_)),
                )
            }
            Node::Negative(inner) => {
                f.write_str("-")?;
                grouped(f, inner, compound(inner))
            }
        }
    }
}

// Scoring -----------------------------------------------------------------------

/// How an answer form counts when the student's matches it (Perseus `considered`).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Considered {
    #[default]
    Correct,
    /// A known wrong answer, with a message that names the mistake.
    Wrong,
    /// Counts neither way: its message is said and the student tries again.
    Ungraded,
}

/// One answer form of an expression exercise (Perseus
/// `PerseusExpressionAnswerForm`), and a message for the student when it is
/// matched, which Perseus's forms do not have.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ExpressionAnswer {
    pub value: Expression,
    /// The student's answer must be written the same way (`same_form`).
    pub form: bool,
    /// The student's answer must be fully expanded and simplified.
    pub simplify: bool,
    pub considered: Considered,
    pub message: Option<String>,
}

/// Why an answer form cannot be scored against, before any student sees it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AnswerProblem {
    /// Not an expression this reads.
    Unreadable,
    /// It asks for a simplified answer and is not simplified itself, which
    /// Perseus refuses too (`parseSolution`): no student could match it.
    NotSimplified,
}

impl ExpressionAnswer {
    /// Reads an answer form as content writes it: a point for decimals.
    pub fn parse(
        value: &str,
        form: bool,
        simplify: bool,
        considered: Considered,
        message: Option<String>,
    ) -> Result<Self, AnswerProblem> {
        let value = Expression::parse(value, false).ok_or(AnswerProblem::Unreadable)?;
        if simplify && !simplified(&value) {
            return Err(AnswerProblem::NotSimplified);
        }
        Ok(Self {
            value,
            form,
            simplify,
            considered,
            message,
        })
    }
}

/// Letters the student used that the answer form does not have
/// (`getVarError`): only a capital where the form has the small letter, or a
/// letter the keypad does not offer either, is told; another letter the
/// keypad offers is scored as it is, and is wrong.
fn letter_problem(theirs: &BTreeSet<char>, form: &BTreeSet<char>, keys: &[char]) -> Option<Reason> {
    if theirs.is_subset(form) {
        return None;
    }
    let lower = |set: &BTreeSet<char>| -> BTreeSet<char> {
        set.iter().map(char::to_ascii_lowercase).collect()
    };
    if lower(theirs).is_subset(&lower(form)) {
        return Some(Reason::LetterCase);
    }
    theirs
        .iter()
        .any(|letter| !form.contains(letter) && !keys.contains(letter))
        .then_some(Reason::OtherLetter)
}

/// The outcome of one answer form for the student's expression.
enum Outcome {
    /// It matches: same value, and form and simplification as asked.
    Matched,
    /// It is the form's value, not written as the form asks.
    OtherForm,
    NotSimplified,
    /// The student used a letter this form does not have.
    Letter(Reason),
    NoMatch,
}

fn validate(answer: &ExpressionAnswer, theirs: &Expression, keys: &[char]) -> Outcome {
    if let Some(reason) = letter_problem(&theirs.letters(), &answer.value.letters(), keys) {
        return Outcome::Letter(reason);
    }
    if !same_value(theirs, &answer.value) {
        return Outcome::NoMatch;
    }
    if answer.form && !same_form(theirs, &answer.value) {
        return Outcome::OtherForm;
    }
    if answer.simplify && !simplified(theirs) {
        return Outcome::NotSimplified;
    }
    Outcome::Matched
}

/// Scores what the student typed against the exercise's answer forms, in
/// order, as `scoreExpression` does: the first form it matches decides; with
/// none, a letter the exercise does not use is told and does not count, the
/// right value written otherwise is `WrongForm`, and anything else is wrong.
/// `keys` are the letters the keypad offers (Perseus `extraKeys`);
/// `decimal_comma`, that a comma marks decimals in what was typed.
pub(crate) fn score(
    answers: &[ExpressionAnswer],
    typed: &str,
    keys: &[char],
    decimal_comma: bool,
) -> (Option<String>, Verdict, Option<Reason>, Option<String>) {
    let Some(theirs) = Expression::parse(typed, decimal_comma) else {
        return (None, Verdict::Unreadable, None, None);
    };
    let read = Some(theirs.to_string());
    let mut letter = None;
    let mut form = None;
    for answer in answers {
        match (validate(answer, &theirs, keys), answer.considered) {
            (Outcome::Matched, Considered::Correct) => {
                return (read, Verdict::Correct, None, answer.message.clone())
            }
            (Outcome::Matched, Considered::Wrong) => {
                return (read, Verdict::Incorrect, None, answer.message.clone())
            }
            (Outcome::Matched, Considered::Ungraded) => {
                return (read, Verdict::Ungraded, None, answer.message.clone())
            }
            (Outcome::Letter(reason), Considered::Correct) => {
                letter = letter.or(Some(reason));
            }
            (Outcome::OtherForm, Considered::Correct) => form = form.or(Some(Reason::OtherForm)),
            (Outcome::NotSimplified, Considered::Correct) => {
                form = form.or(Some(Reason::NotSimplified));
            }
            _ => {}
        }
    }
    if let Some(reason) = letter {
        return (read, Verdict::Ungraded, Some(reason), None);
    }
    if let Some(reason) = form {
        return (read, Verdict::WrongForm, Some(reason), None);
    }
    (read, Verdict::Incorrect, None, None)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse(text: &str) -> Expression {
        Expression::parse(text, true).unwrap_or_else(|| panic!("{text} was not read"))
    }

    fn same(a: &str, b: &str) -> bool {
        same_value(&parse(a), &parse(b))
    }

    #[test]
    fn what_the_keypad_writes_is_read() {
        for (typed, shown) in [
            ("2x+3", "2x + 3"),
            ("2 × x + 3", "2x + 3"),
            ("(x+1)(x−2)", "(x + 1)(x - 2)"),
            ("x^2-5x+6", "x^2 - 5x + 6"),
            ("x²", "x^2"),
            ("y = 2x + 1", "y = 2x + 1"),
            ("x ≥ 3", "x ≥ 3"),
            ("x >= 3", "x ≥ 3"),
            ("2,5x", "2.5x"),
            ("3/4x", "3/4x"),
            ("1 ÷ 2", "1/2"),
            ("-x", "-x"),
            ("2^-1", "2^(-1)"),
            ("x·2", "x·2"),
        ] {
            assert_eq!(parse(typed).to_string(), shown, "{typed}");
        }
    }

    #[test]
    fn what_it_cannot_read_is_none() {
        for typed in [
            "",
            "2 3",
            "x +",
            "(x + 1",
            "x)",
            "√x",
            "2^x",
            "x^(1/2)",
            "x^13",
            "1.2.3",
            "x = = 2",
            "x = 1 = 2",
            "π",
            "2.",
            "x % 2",
        ] {
            assert_eq!(Expression::parse(typed, true), None, "{typed}");
        }
        // A comma is no decimal mark in English.
        assert_eq!(Expression::parse("1,5", false), None);
        // Letters side by side are multiplied: sin x is s·i·n·x, which a
        // check of the letters then tells.
        assert_eq!(
            parse("sin x").letters(),
            BTreeSet::from(['i', 'n', 's', 'x'])
        );
        assert!(Expression::parse(&"x+".repeat(150), true).is_none());
        assert!(
            Expression::parse(&format!("{}x{}", "(".repeat(40), ")".repeat(40)), true).is_none()
        );
    }

    // The comparisons of KAS's tests (`compare.test.ts`), the ones in scope.

    #[test]
    fn equal_expressions_are_equal() {
        for (a, b) in [
            ("x + 1", "1 + x"),
            ("2(x + 1)", "2x + 2"),
            ("(x + 1)^2", "x^2 + 2x + 1"),
            ("(x + 1)(x - 2)", "x^2 - x - 2"),
            ("x/x", "1"),
            ("(x^2 - 1)/(x - 1)", "x + 1"),
            ("1/(x - 1)", "-1/(1 - x)"),
            ("3/4x", "0.75x"),
            ("x/2", "1/2x"),
            ("2^3", "8"),
            ("x^-1", "1/x"),
            ("xy", "yx"),
            ("2 + 2", "4"),
            ("-(x - 3)", "3 - x"),
        ] {
            assert!(same(a, b), "{a} = {b}");
        }
    }

    #[test]
    fn different_expressions_are_different() {
        for (a, b) in [
            ("x + 1", "x + 2"),
            ("x^2", "2x"),
            ("x", "X"),
            ("(x + 1)^2", "x^2 + 1"),
            ("x/2", "2/x"),
            ("1/x", "0"),
            ("1/0", "1/0"),
            ("x^3", "x^2"),
            ("2 + 2", "5"),
            // A polynomial that agrees at the first values tried still differs.
            ("x(x - 1)(x + 1)", "0"),
            ("y = 2x", "y - 2x"),
        ] {
            assert!(!same(a, b), "{a} ≠ {b}");
        }
    }

    #[test]
    fn equations_are_the_same_up_to_a_constant() {
        for (a, b) in [
            ("y = 2x + 1", "y - 1 = 2x"),
            ("2x = 4", "x = 2"),
            ("x = 2", "2 = x"),
            ("y/2 = x", "y = 2x"),
            ("x < 2", "2 > x"),
            ("x < 2", "-x > -2"),
            ("x ≤ 3", "2x ≤ 6"),
            ("x = x", "1 = 1"),
            ("x ≠ 2", "2 ≠ x"),
        ] {
            assert!(same(a, b), "{a} ⇔ {b}");
        }
        for (a, b) in [
            ("x < 2", "x > 2"),
            ("x < 2", "x ≤ 2"),
            ("x < 2", "-x < -2"),
            ("x = 2", "x = 3"),
            ("x(x - 2) = 0", "x - 2 = 0"),
            ("x = 2", "x - 2"),
            ("x = x", "1 = 2"),
        ] {
            assert!(!same(a, b), "{a} ⇎ {b}");
        }
    }

    #[test]
    fn form_ignores_order_and_signs_not_structure() {
        let form = |a: &str, b: &str| same_form(&parse(a), &parse(b));
        assert!(form("(x + 1)(x - 2)", "(x - 2)(x + 1)"));
        assert!(form("(x + 1)(x - 2)", "(1 + x)(-2 + x)"));
        assert!(form("2x + 3", "3 + 2x"));
        assert!(form("y = 2x + 1", "2x + 1 = y"));
        assert!(form("x < 2", "2 > x"));
        assert!(!form("(x + 1)(x - 2)", "x^2 - x - 2"));
        assert!(!form("2(x + 1)", "2x + 2"));
        assert!(!form("x/2", "1/2x"));
        assert!(!form("x < 2", "2 < x"));
    }

    #[test]
    fn simplified_is_expanded_with_like_terms_gathered() {
        let simple = |text: &str| simplified(&parse(text));
        for text in [
            "x^2 + 3x + 2",
            "2x + 3",
            "-x + 1",
            "3/4x",
            "x/2",
            "0",
            "7",
            "xy + 1",
            "x^2y",
            "3/4",
            "0,5x",
            "(x + 1)/(x - 1)",
            "1/x",
            "y = 2x + 1",
            "x = 2",
            "x - 2 = 0",
            "x ≥ 3",
            "2x + 3y = 6",
        ] {
            assert!(simple(text), "{text} is simplified");
        }
        for text in [
            "x + x",
            "2x + 3x",
            "3 + 4",
            "2·3x",
            "1x",
            "x·x",
            "x^1",
            "x^0",
            "2^3",
            "(x + 1)^2",
            "(x + 1)(x - 1)",
            "2(x + 1)",
            "x(x + 1)",
            "4/6",
            "6/3",
            "x/x",
            "x + 0",
            "0x",
            "2·(-x)",
            "(x + 1)/2",
            "x - (-2)",
            "(x^2)^3",
            "(2x)^2",
            "2x = 4",
            "x + 1 = 3",
            "x/2 = 3",
            "y + x = x",
        ] {
            assert!(!simple(text), "{text} is not simplified");
        }
    }

    fn answer(value: &str, considered: Considered) -> ExpressionAnswer {
        ExpressionAnswer::parse(value, false, false, considered, None).unwrap()
    }

    fn verdict(answers: &[ExpressionAnswer], typed: &str) -> (Verdict, Option<Reason>) {
        let (_, verdict, reason, _) = score(answers, typed, &['x'], true);
        (verdict, reason)
    }

    #[test]
    fn the_first_form_matched_decides() {
        let mistake = ExpressionAnswer {
            message: Some("only the first term was multiplied".into()),
            ..answer("2x + 1", Considered::Wrong)
        };
        let answers = [mistake, answer("2x + 2", Considered::Correct)];
        assert_eq!(verdict(&answers, "2(x + 1)"), (Verdict::Correct, None));
        let (_, found, _, message) = score(&answers, "1 + 2x", &['x'], true);
        assert_eq!(
            (found, message.as_deref()),
            (
                Verdict::Incorrect,
                Some("only the first term was multiplied")
            )
        );
        assert_eq!(verdict(&answers, "2x"), (Verdict::Incorrect, None));
        assert_eq!(
            verdict(&[answer("x", Considered::Ungraded)], "x"),
            (Verdict::Ungraded, None)
        );
    }

    #[test]
    fn the_right_value_in_another_form_is_asked_again() {
        let factored =
            ExpressionAnswer::parse("(x + 1)(x + 2)", true, false, Considered::Correct, None)
                .unwrap();
        assert_eq!(
            verdict(&[factored.clone()], "(x + 2)(x + 1)"),
            (Verdict::Correct, None)
        );
        assert_eq!(
            verdict(&[factored], "x^2 + 3x + 2"),
            (Verdict::WrongForm, Some(Reason::OtherForm))
        );
        let expanded =
            ExpressionAnswer::parse("x^2 + 3x + 2", false, true, Considered::Correct, None)
                .unwrap();
        assert_eq!(
            verdict(&[expanded.clone()], "2 + 3x + x^2"),
            (Verdict::Correct, None)
        );
        assert_eq!(
            verdict(&[expanded], "(x + 1)(x + 2)"),
            (Verdict::WrongForm, Some(Reason::NotSimplified))
        );
    }

    #[test]
    fn a_letter_the_exercise_does_not_use_is_told() {
        let answers = [answer("2x + 1", Considered::Correct)];
        assert_eq!(
            verdict(&answers, "2X + 1"),
            (Verdict::Ungraded, Some(Reason::LetterCase))
        );
        assert_eq!(
            verdict(&answers, "2y + 1"),
            (Verdict::Ungraded, Some(Reason::OtherLetter))
        );
        // A letter the keypad offers is an answer like any other, and wrong.
        let (_, found, reason, _) = score(&answers, "2y + 1", &['x', 'y'], true);
        assert_eq!((found, reason), (Verdict::Incorrect, None));
        assert_eq!(verdict(&answers, "2x +"), (Verdict::Unreadable, None));
    }

    #[test]
    fn an_answer_that_asks_to_be_simplified_must_be() {
        assert_eq!(
            ExpressionAnswer::parse("2(x + 1)", false, true, Considered::Correct, None),
            Err(AnswerProblem::NotSimplified)
        );
        assert_eq!(
            ExpressionAnswer::parse("2x +", false, false, Considered::Correct, None),
            Err(AnswerProblem::Unreadable)
        );
    }

    #[test]
    fn the_values_tried_are_the_same_every_time() {
        let letters = BTreeSet::from(['x', 'y']);
        assert_eq!(points(&letters), points(&letters));
        assert_eq!(points(&letters).len(), 31);
    }

    #[test]
    fn nothing_here_fails_on_huge_powers() {
        assert!(!same("((x^12)^12)^12", "x"));
        assert!(!same("((2^12)^12)^12", "0"));
        assert!(same("((2^12)^12)^12 - ((2^12)^12)^12", "0"));
    }
}
