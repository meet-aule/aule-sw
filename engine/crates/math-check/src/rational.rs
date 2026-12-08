//! Exact fractions of any size.
//!
//! This was `num-rational`'s `BigRational` until it held `num-bigint` back at
//! 0.4. Only what this crate and its callers use is here, and it behaves as
//! `BigRational` did: `tests/rational.rs` puts the same numbers through both
//! and expects the same results.

use std::cmp::Ordering;
use std::ops::{Add, Div, Mul, Neg};

use num_bigint::BigInt;
use num_integer::Integer;
use num_traits::{One, Signed, Zero};

/// An exact number of any size: no floating point, and nothing to overflow.
///
/// It is always in lowest terms with a positive denominator, so equal values
/// have the same parts.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Rational {
    numer: BigInt,
    denom: BigInt,
}

impl Rational {
    /// `numer / denom` in lowest terms.
    ///
    /// # Panics
    ///
    /// If `denom` is zero, as `BigRational` did. Callers check it first.
    pub fn new(numer: BigInt, denom: BigInt) -> Self {
        assert!(!denom.is_zero(), "denominator == 0");
        let gcd = numer.gcd(&denom);
        let (numer, denom) = (numer / &gcd, denom / &gcd);
        if denom.is_negative() {
            Self {
                numer: -numer,
                denom: -denom,
            }
        } else {
            Self { numer, denom }
        }
    }

    pub fn from_integer(value: BigInt) -> Self {
        Self {
            numer: value,
            denom: BigInt::one(),
        }
    }

    pub fn one() -> Self {
        Self::from_integer(BigInt::one())
    }

    pub fn numer(&self) -> &BigInt {
        &self.numer
    }

    pub fn denom(&self) -> &BigInt {
        &self.denom
    }

    pub fn is_integer(&self) -> bool {
        self.denom.is_one()
    }

    pub fn is_zero(&self) -> bool {
        self.numer.is_zero()
    }

    pub fn abs(&self) -> Self {
        Self {
            numer: self.numer.abs(),
            denom: self.denom.clone(),
        }
    }

    /// The whole part, rounded towards zero.
    pub fn to_integer(&self) -> BigInt {
        &self.numer / &self.denom
    }

    /// Rounded towards zero.
    pub fn trunc(&self) -> Self {
        Self::from_integer(self.to_integer())
    }

    /// Rounded to the nearest whole number, a half away from zero: 5/2 is 3
    /// and -5/2 is -3.
    pub fn round(&self) -> Self {
        // The quotient is rounded towards zero, and the rest keeps the sign.
        let (whole, rest) = self.numer.div_rem(&self.denom);
        let whole = if rest.abs() * 2u32 < self.denom {
            whole
        } else if rest.is_negative() {
            whole - 1u32
        } else {
            whole + 1u32
        };
        Self::from_integer(whole)
    }
}

impl Ord for Rational {
    fn cmp(&self, other: &Self) -> Ordering {
        // The denominators are positive, so the cross products are in the
        // order of the fractions.
        (&self.numer * &other.denom).cmp(&(&other.numer * &self.denom))
    }
}

impl PartialOrd for Rational {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

impl Neg for Rational {
    type Output = Self;

    fn neg(self) -> Self {
        Self {
            numer: -self.numer,
            denom: self.denom,
        }
    }
}

impl Add for Rational {
    type Output = Self;

    fn add(self, other: Self) -> Self {
        Self::new(
            self.numer * &other.denom + other.numer * &self.denom,
            self.denom * other.denom,
        )
    }
}

impl Mul for Rational {
    type Output = Self;

    fn mul(self, other: Self) -> Self {
        &self * &other
    }
}

impl Mul<&Rational> for &Rational {
    type Output = Rational;

    fn mul(self, other: &Rational) -> Rational {
        Rational::new(&self.numer * &other.numer, &self.denom * &other.denom)
    }
}

impl Div for Rational {
    type Output = Self;

    fn div(self, other: Self) -> Self {
        &self / &other
    }
}

/// # Panics
///
/// If `other` is zero, as `BigRational` did.
impl Div<&Rational> for &Rational {
    type Output = Rational;

    fn div(self, other: &Rational) -> Rational {
        Rational::new(&self.numer * &other.denom, &self.denom * &other.numer)
    }
}
