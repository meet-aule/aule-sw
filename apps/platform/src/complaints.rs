//! The Libro de Reclamaciones: the sheets the shop's form sends, kept with a
//! number.
//!
//! Peru's consumer code (Ley 29571; D.S. 011-2011-PCM) asks a business that
//! sells online for a virtual complaints book whose sheets have a correlative
//! number and are kept. The shop mailed each sheet and kept none, under a
//! number made of the date and four random digits. It now sends the sheet
//! here first, with the token it sends orders with, and is given the number.
//! A number once given is never given again (`entity::complaint_year`), so a
//! sheet the team filed to try the form is marked `test`, not deleted.
//!
//! A sheet holds an adult's name, document, address and words. None of it is
//! logged: the log has the sheet's number, and a refusal names a field.

use axum::Json;
use axum::extract::State;
use axum::http::{HeaderMap, StatusCode};
use sea_orm::{ConnectionTrait, DbBackend, EntityTrait, Statement, TransactionTrait};
use serde::Deserialize;
use serde_json::{Map, Value, json};
use time::OffsetDateTime;
use uuid::Uuid;

use crate::auth::Input;
use crate::entity::complaint;
use crate::error::{ApiError, ApiResult};
use crate::state::AppState;

/// The largest sheet the route reads: the shop's own limit for a form.
pub const BODY_BYTES: usize = 16_384;

const DOCUMENTS: [&str; 4] = ["DNI", "CE", "PASAPORTE", "RUC"];
/// A complaint about the product or the service, or about how one was treated.
const KINDS: [&str; 2] = ["reclamo", "queja"];
/// The form's text fields, with the fewest and the most characters of each,
/// as the shop checks them (`lib/complaints.ts`): a field with no fewest may
/// be empty.
const TEXTS: [(&str, usize, usize); 13] = [
    ("numeroDocumento", 6, 20),
    ("nombres", 2, 120),
    ("apellidos", 2, 120),
    ("telefono", 6, 30),
    ("direccion", 0, 300),
    ("departamento", 0, 100),
    ("producto", 0, 300),
    ("monto", 0, 60),
    ("descripcion", 10, 2000),
    ("pedido", 0, 100),
    ("tutorNombres", 0, 120),
    ("tutorApellidos", 0, 120),
    ("tutorDocumento", 0, 20),
];
/// What a sheet for a minor must say about the adult who answers for them.
const GUARDIAN: [&str; 3] = ["tutorNombres", "tutorApellidos", "tutorDocumento"];

/// The sheet as it is kept: the form's fields and no other, each checked. A
/// refusal names the field and nothing of what it held.
fn checked(sheet: &Value) -> ApiResult<Value> {
    let invalid = |field: &str| ApiError::bad_request(format!("sheet.{field} is missing or not valid"));
    let text = |field: &str| sheet[field].as_str().map(str::trim).unwrap_or_default().to_string();
    let mut kept = Map::new();
    for (field, fewest, most) in TEXTS {
        let value = text(field);
        if !(fewest..=most).contains(&value.chars().count()) || value.chars().any(|c| c == '\0') {
            return Err(invalid(field));
        }
        kept.insert(field.to_string(), json!(value));
    }
    let document = text("tipoDocumento").to_uppercase();
    if !DOCUMENTS.contains(&document.as_str()) {
        return Err(invalid("tipoDocumento"));
    }
    kept.insert("tipoDocumento".into(), json!(document));
    let kind = text("tipoReclamo").to_lowercase();
    if !KINDS.contains(&kind.as_str()) {
        return Err(invalid("tipoReclamo"));
    }
    kept.insert("tipoReclamo".into(), json!(kind));
    let email = crate::signin::normalized_email(&text("email")).map_err(|_| invalid("email"))?;
    kept.insert("email".into(), json!(email));
    let minor = match &sheet["menorEdad"] {
        Value::Bool(minor) => *minor,
        Value::Null => false,
        _ => return Err(invalid("menorEdad")),
    };
    if minor && let Some(missing) = GUARDIAN.into_iter().find(|field| kept[*field] == "") {
        return Err(invalid(missing));
    }
    kept.insert("menorEdad".into(), json!(minor));
    Ok(Value::Object(kept))
}

#[derive(Deserialize)]
pub struct NewComplaint {
    /// The shop's key for this sheet: a random UUID, made once for a
    /// submission and sent again with every retry of it.
    id: Uuid,
    sheet: Value,
    #[serde(default)]
    language: String,
}

fn answer(id: Uuid, number: &str, created_at: OffsetDateTime) -> Json<Value> {
    Json(json!({ "id": id, "number": number, "created_at": crate::when::json(created_at) }))
}

/// Keeps a sheet and answers with its number: the next of its year's count,
/// which only grows, so a number is never given twice even when its sheet was
/// deleted. The count moves in the statement that stores the sheet, under a
/// lock, so two at once never share one and a sheet that fails leaves no gap.
/// The same key again answers with the sheet it already kept, and stores
/// nothing.
pub async fn store(
    State(state): State<AppState>,
    headers: HeaderMap,
    Input(body): Input<NewComplaint>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    crate::billing::from_the_store(&state, &headers)?;
    let sheet = checked(&body.sheet)?;
    let language = if body.language == "en" { "en" } else { "es" };

    let txn = state.db.begin().await?;
    txn.execute_raw(Statement::from_string(
        DbBackend::Postgres,
        "select pg_advisory_xact_lock(hashtextextended('complaints book', 29571))",
    ))
    .await?;
    if let Some(kept) = complaint::Entity::find_by_id(body.id).one(&txn).await? {
        if kept.sheet != sheet {
            return Err(ApiError::Conflict("that key was already used for another sheet"));
        }
        return Ok((StatusCode::OK, answer(kept.id, &kept.number, kept.created_at)));
    }
    let row = txn
        .query_one_raw(Statement::from_sql_and_values(
            DbBackend::Postgres,
            // The year is the one where the company is, by the database's clock.
            // Its count is never behind the sheets it kept, even those kept
            // before the count existed or after it was set lower by hand.
            "with moment as (
                 select now() as at,
                        extract(year from (now() at time zone 'UTC') + make_interval(mins => $4))::int as year
             ), next as (
                 insert into complaint_years (year, last_seq)
                 select moment.year,
                        coalesce((select max(seq) from complaints where complaints.year = moment.year), 0) + 1
                 from moment
                 on conflict (year) do update
                     set last_seq = greatest(complaint_years.last_seq + 1, excluded.last_seq)
                 returning last_seq as seq
             )
             insert into complaints (id, number, year, seq, language, sheet, created_at)
             select $1,
                    'LR-' || moment.year::text || '-'
                      || lpad(next.seq::text, greatest(6, length(next.seq::text)), '0'),
                    moment.year, next.seq, $2, $3, moment.at
             from moment, next
             returning number, created_at",
            [body.id.into(), language.into(), sheet.into(), state.config.timezone_offset_minutes.into()],
        ))
        .await?
        .ok_or_else(|| ApiError::Internal("the complaint sheet was not stored".into()))?;
    let number: String = row.try_get("", "number")?;
    let created_at: OffsetDateTime = row.try_get("", "created_at")?;
    txn.commit().await?;
    tracing::info!(%number, "a complaint sheet was stored");
    Ok((StatusCode::CREATED, answer(body.id, &number, created_at)))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sheet() -> Value {
        json!({
            "tipoDocumento": "dni", "numeroDocumento": "12345678", "nombres": " Rosa ", "apellidos": "Quispe",
            "email": "Rosa@Example.org", "telefono": "999999999", "direccion": "Av. Siempre Viva 123",
            "departamento": "Lima", "tipoReclamo": "Reclamo", "producto": "Aule", "monto": "S/ 100",
            "descripcion": "El equipo no llegó en el plazo ofrecido.", "pedido": "", "menorEdad": false,
            "tutorNombres": "", "tutorApellidos": "", "tutorDocumento": "",
        })
    }

    #[test]
    fn a_sheet_is_kept_as_the_forms_fields_and_no_other() {
        let mut sent = sheet();
        sent["nota"] = json!("not a field of the form");
        let kept = checked(&sent).unwrap();
        assert_eq!(kept.as_object().unwrap().len(), 17);
        assert!(kept.get("nota").is_none());
        assert_eq!(
            (kept["tipoDocumento"].as_str(), kept["tipoReclamo"].as_str(), kept["nombres"].as_str()),
            (Some("DNI"), Some("reclamo"), Some("Rosa"))
        );
        assert_eq!(kept["email"], "rosa@example.org");
        // Sent again, checked or not, it is the same sheet.
        assert_eq!(checked(&kept).unwrap(), kept);
    }

    #[test]
    fn a_refusal_names_the_field_and_never_what_it_held() {
        let refused = |field: &str, value: Value| {
            let mut sent = sheet();
            sent[field] = value.clone();
            let message = checked(&sent).unwrap_err().to_string();
            assert_eq!(message, format!("sheet.{field} is missing or not valid"));
            if let Some(text) = value.as_str().filter(|text| text.len() > 3) {
                assert!(!message.contains(text), "{message}");
            }
        };
        refused("tipoDocumento", json!("LIBRETA"));
        refused("numeroDocumento", json!("123"));
        refused("nombres", json!("R"));
        refused("email", json!("rosa at example"));
        refused("telefono", json!(999999999));
        refused("tipoReclamo", json!("demanda"));
        refused("descripcion", json!("corto"));
        refused("descripcion", json!("x".repeat(2001)));
        refused("monto", json!("9".repeat(61)));
        refused("menorEdad", json!("true"));
        // A minor's sheet says who answers for them.
        let mut minor = sheet();
        minor["menorEdad"] = json!(true);
        assert_eq!(checked(&minor).unwrap_err().to_string(), "sheet.tutorNombres is missing or not valid");
        for (field, value) in
            [("tutorNombres", "Ana"), ("tutorApellidos", "Quispe"), ("tutorDocumento", "87654321")]
        {
            minor[field] = json!(value);
        }
        assert_eq!(checked(&minor).unwrap()["menorEdad"], true);
    }
}
