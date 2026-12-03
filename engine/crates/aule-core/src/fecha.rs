//! Fechas sin hora (`time::Date`) y su forma en JSON: "2026-11-14", la misma
//! que escribía chrono, para que los perfiles y los informes ya guardados se
//! sigan leyendo. Escrita a mano y no con el serde de `time`, que daría a
//! toda fecha y hora del programa una forma en JSON distinta de la de chrono.

use time::macros::format_description;
use time::{Date, Month};

const ISO: &[time::format_description::FormatItem<'static>] =
    format_description!("[year]-[month]-[day]");

/// La fecha del año, mes (1 a 12) y día dados, si existe.
pub fn ymd(anio: i32, mes: u32, dia: u32) -> Option<Date> {
    let mes = Month::try_from(u8::try_from(mes).ok()?).ok()?;
    Date::from_calendar_date(anio, mes, u8::try_from(dia).ok()?).ok()
}

/// "2026-11-14".
pub fn texto(fecha: Date) -> String {
    fecha.format(ISO).expect("una fecha siempre se escribe")
}

/// La fecha de "2026-11-14".
pub fn leer(texto: &str) -> Option<Date> {
    Date::parse(texto, ISO).ok()
}

/// Para `#[serde(with = "crate::fecha::iso")]`.
pub mod iso {
    use serde::{de::Error, Deserialize, Deserializer, Serializer};
    use time::Date;

    pub fn serialize<S: Serializer>(fecha: &Date, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(&super::texto(*fecha))
    }

    pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<Date, D::Error> {
        let texto = String::deserialize(d)?;
        super::leer(&texto).ok_or_else(|| D::Error::custom(format!("no es una fecha: {texto}")))
    }

    /// Para `#[serde(default, with = "crate::fecha::iso::option")]`.
    pub mod option {
        use serde::{de::Error, Deserialize, Deserializer, Serializer};
        use time::Date;

        pub fn serialize<S: Serializer>(fecha: &Option<Date>, s: S) -> Result<S::Ok, S::Error> {
            match fecha {
                Some(fecha) => s.serialize_some(&super::super::texto(*fecha)),
                None => s.serialize_none(),
            }
        }

        pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<Option<Date>, D::Error> {
            Option::<String>::deserialize(d)?
                .map(|texto| {
                    super::super::leer(&texto)
                        .ok_or_else(|| D::Error::custom(format!("no es una fecha: {texto}")))
                })
                .transpose()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(serde::Serialize, serde::Deserialize, PartialEq, Debug)]
    struct Con {
        #[serde(with = "iso")]
        dia: Date,
        #[serde(default, with = "iso::option")]
        quiza: Option<Date>,
    }

    #[test]
    fn se_escribe_y_se_lee_como_con_chrono() {
        let con = Con {
            dia: ymd(2026, 11, 14).unwrap(),
            quiza: None,
        };
        let json = serde_json::to_string(&con).unwrap();
        assert_eq!(json, r#"{"dia":"2026-11-14","quiza":null}"#);
        assert_eq!(
            serde_json::from_str::<Con>(r#"{"dia":"2026-11-14"}"#).unwrap(),
            con
        );
        let con = Con {
            dia: ymd(2026, 1, 2).unwrap(),
            quiza: ymd(2027, 3, 4),
        };
        assert_eq!(
            serde_json::to_string(&con).unwrap(),
            r#"{"dia":"2026-01-02","quiza":"2027-03-04"}"#
        );
        assert!(serde_json::from_str::<Con>(r#"{"dia":"2026-02-30"}"#).is_err());
        assert_eq!(ymd(2026, 2, 30), None);
        assert_eq!(ymd(2026, 13, 1), None);
    }
}
