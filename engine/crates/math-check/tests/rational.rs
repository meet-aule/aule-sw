//! `Rational` against `num-rational`'s `BigRational`, which it replaced: the
//! same numbers go through both, and every operation this crate and the
//! platform use must give the same result, written the same way. The two keep
//! their integers in different versions of `num-bigint`, so numbers go into
//! both as decimal text and results are compared as text.

use std::cmp::Ordering;
use std::panic::catch_unwind;

use math_check::Rational;
use num_bigint::BigInt;
use num_rational::BigRational;
use num_traits::{One, Signed, Zero};

/// Random cases in each test, besides the small numbers that are all tried.
const CASES: usize = 20_000;

/// A small generator with a fixed seed: the same numbers on every run.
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

    /// A whole number as text, of either sign: small ones often, where zero,
    /// the signs and the halves are, and up to sixty digits.
    fn integer(&mut self) -> String {
        let digits = match self.below(4) {
            0 => self.below(13).to_string(),
            1 => self.below(1_000).to_string(),
            2 => self.next().to_string(),
            _ => {
                let length = 1 + self.below(60);
                let mut digits = (1 + self.below(9)).to_string();
                for _ in 1..length {
                    digits.push(char::from(b'0' + self.below(10) as u8));
                }
                digits
            }
        };
        if digits == "0" || self.below(2) == 0 {
            digits
        } else {
            format!("-{digits}")
        }
    }

    /// A whole number that is not zero, as often as not one that makes
    /// halves and whole numbers: 2, 4, 10, 100.
    fn nonzero(&mut self) -> String {
        const SMALL: [&str; 10] = ["1", "2", "3", "4", "5", "6", "8", "10", "16", "100"];
        if self.below(2) == 0 {
            let small = SMALL[self.below(SMALL.len() as u64) as usize];
            return if self.below(2) == 0 {
                small.to_string()
            } else {
                format!("-{small}")
            };
        }
        loop {
            let text = self.integer();
            if text != "0" {
                return text;
            }
        }
    }
}

/// A value as each type keeps it, numerator over denominator.
trait Parts {
    fn parts(&self) -> String;
}

impl Parts for Rational {
    fn parts(&self) -> String {
        format!("{}/{}", self.numer(), self.denom())
    }
}

impl Parts for BigRational {
    fn parts(&self) -> String {
        format!("{}/{}", self.numer(), self.denom())
    }
}

/// One number in both types, made from the same text.
struct Both {
    text: String,
    ours: Rational,
    theirs: BigRational,
}

impl Both {
    fn new(numer: &str, denom: &str) -> Self {
        Self {
            text: format!("{numer}/{denom}"),
            ours: Rational::new(numer.parse().unwrap(), denom.parse().unwrap()),
            theirs: BigRational::new(numer.parse().unwrap(), denom.parse().unwrap()),
        }
    }
}

/// Every fraction up to `numerators` over up to `denominators`, of either sign.
fn small(numerators: i64, denominators: i64) -> Vec<Both> {
    let mut all = Vec::new();
    for numer in -numerators..=numerators {
        for denom in (-denominators..=denominators).filter(|denom| *denom != 0) {
            all.push(Both::new(&numer.to_string(), &denom.to_string()));
        }
    }
    all
}

/// What is asked of one number.
fn same_alone(x: &Both) {
    let (ours, theirs, text) = (&x.ours, &x.theirs, &x.text);
    assert_eq!(ours.parts(), theirs.parts(), "new {text}");
    assert_eq!(ours.is_integer(), theirs.is_integer(), "is_integer {text}");
    assert_eq!(ours.is_zero(), theirs.is_zero(), "is_zero {text}");
    assert_eq!(
        ours.to_integer().to_string(),
        theirs.to_integer().to_string(),
        "to_integer {text}"
    );
    assert_eq!(ours.abs().parts(), theirs.abs().parts(), "abs {text}");
    assert_eq!(ours.trunc().parts(), theirs.trunc().parts(), "trunc {text}");
    assert_eq!(ours.round().parts(), theirs.round().parts(), "round {text}");
    assert_eq!(
        (-ours.clone()).parts(),
        (-theirs.clone()).parts(),
        "neg {text}"
    );
}

/// What is asked of two numbers, `x` before `y`.
fn same_together(x: &Both, y: &Both) {
    let text = format!("{} and {}", x.text, y.text);
    let (a, b, c, d) = (&x.ours, &y.ours, &x.theirs, &y.theirs);
    assert_eq!(
        (a.clone() + b.clone()).parts(),
        (c.clone() + d.clone()).parts(),
        "add {text}"
    );
    assert_eq!(
        (a.clone() * b.clone()).parts(),
        (c.clone() * d.clone()).parts(),
        "mul {text}"
    );
    assert_eq!((a * b).parts(), (c * d).parts(), "mul borrowed {text}");
    if !d.is_zero() {
        assert_eq!(
            (a.clone() / b.clone()).parts(),
            (c.clone() / d.clone()).parts(),
            "div {text}"
        );
        assert_eq!((a / b).parts(), (c / d).parts(), "div borrowed {text}");
    }
    assert_eq!(a == b, c == d, "eq {text}");
    assert_eq!(a != b, c != d, "ne {text}");
    assert_eq!(a.cmp(b), c.cmp(d), "cmp {text}");
    assert_eq!(a.partial_cmp(b), c.partial_cmp(d), "partial_cmp {text}");
    assert_eq!(a < b, c < d, "lt {text}");
    assert_eq!(a <= b, c <= d, "le {text}");
    assert_eq!(a > b, c > d, "gt {text}");
    assert_eq!(a >= b, c >= d, "ge {text}");
}

#[test]
fn every_operation_on_one_number_gives_the_same() {
    assert_eq!(Rational::one().parts(), BigRational::one().parts());
    for x in small(30, 12) {
        same_alone(&x);
    }
    let mut random = Random(0x5eed_0101);
    for _ in 0..CASES {
        same_alone(&Both::new(&random.integer(), &random.nonzero()));
    }
    let integers = (-30..=30).map(|n: i64| n.to_string());
    for text in integers.chain((0..CASES).map(|_| random.integer())) {
        assert_eq!(
            Rational::from_integer(text.parse().unwrap()).parts(),
            BigRational::from_integer(text.parse().unwrap()).parts(),
            "from_integer {text}"
        );
    }
}

#[test]
fn every_operation_on_two_numbers_gives_the_same() {
    let all = small(6, 6);
    for x in &all {
        for y in &all {
            same_together(x, y);
        }
    }
    let mut random = Random(0x5eed_0102);
    for _ in 0..CASES {
        let x = Both::new(&random.integer(), &random.nonzero());
        let y = Both::new(&random.nonzero(), &random.nonzero());
        same_together(&x, &y);
    }
}

#[test]
fn a_value_written_another_way_is_the_same_value() {
    let mut random = Random(0x5eed_0103);
    for _ in 0..CASES {
        let (numer, denom) = (random.integer(), random.nonzero());
        let factor: BigInt = random.nonzero().parse().unwrap();
        let times = |text: &str| (text.parse::<BigInt>().unwrap() * &factor).to_string();
        let value = Both::new(&numer, &denom);
        let scaled = Both::new(&times(&numer), &times(&denom));
        same_alone(&scaled);
        same_together(&value, &scaled);
        assert_eq!(
            value.ours, scaled.ours,
            "{} and {}",
            value.text, scaled.text
        );
        assert_eq!(
            value.ours.cmp(&scaled.ours),
            Ordering::Equal,
            "{} and {}",
            value.text,
            scaled.text
        );
    }
}

#[test]
fn both_refuse_a_zero_denominator_and_a_division_by_zero() {
    let mut random = Random(0x5eed_0104);
    for _ in 0..1_000 {
        let numer = random.integer();
        let ours = catch_unwind(|| Rational::new(numer.parse().unwrap(), BigInt::zero()));
        let theirs =
            catch_unwind(|| BigRational::new(numer.parse().unwrap(), "0".parse().unwrap()));
        assert!(ours.is_err() && theirs.is_err(), "{numer}/0");
        let x = Both::new(&numer, &random.nonzero());
        let zero = Both::new("0", &random.nonzero());
        let divided = [
            (
                catch_unwind(|| x.ours.clone() / zero.ours.clone()),
                catch_unwind(|| x.theirs.clone() / zero.theirs.clone()),
            ),
            (
                catch_unwind(|| &x.ours / &zero.ours),
                catch_unwind(|| &x.theirs / &zero.theirs),
            ),
        ];
        for (ours, theirs) in divided {
            assert!(
                ours.is_err() && theirs.is_err(),
                "{} / {}",
                x.text,
                zero.text
            );
        }
    }
}
