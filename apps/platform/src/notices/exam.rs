//! Tell a family by email what a student's exam on the screen says, once for
//! each sheet handed in: how many were right, the level, and that it is Aule's
//! estimate. Nothing of what was asked or answered.
//!
//! It is a mail and no row of `notices`: a notice is a session's, the app's
//! list and the push have words for a session's kinds only, and the result is
//! on the family's home already. So the sheet itself says it was told
//! (`exams.told_at`), and whoever sets that sends the mail.

use sea_orm::sea_query::Expr;
use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use serde_json::Value;
use uuid::Uuid;

use super::{greeted, links, recipients};
use crate::engine::first::sheets;
use crate::entity::{child, exam};
use crate::signin::given_name;
use crate::state::AppState;
use crate::unsubscribe::Purpose;

/// The mail's subject and what it says under the greeting, in the words of
/// the screen that shows the result (the page's `exam.right` and `exam.note`).
fn text(language: &str, nickname: &str, right: usize, total: usize, level: &str) -> (String, String) {
    match language {
        "en" => (
            format!("{nickname}'s check-in"),
            format!(
                "{nickname} finished the math check-in. {right} of {total} questions right. Level: {level}.\n\nWe use the levels of ENLA, the test of Peru's Ministry of Education. This is Aule's estimate, not an official result."
            ),
        ),
        _ => (
            format!("El diagnóstico de {nickname}"),
            format!(
                "{nickname} terminó el diagnóstico de matemática. Respondió bien {right} de {total} preguntas. Nivel: {level}.\n\nUsamos los niveles de la ENLA, la prueba del Minedu. Es una estimación de Aule, no un resultado oficial."
            ),
        ),
    }
}

/// The button's words. It opens the student's learning plan, which the sheet
/// leaves and which leads to its result.
fn see(language: &str) -> &'static str {
    if language == "en" { "See the learning plan" } else { "Ver el plan de aprendizaje" }
}

/// Where a student's plan is on the page (its `plan` in `screens.ts`).
fn plan_url(public_url: &str, child_id: Uuid) -> String {
    format!("{public_url}/?page=plan&student={child_id}")
}

/// Tells the family of the sheet an `exam.finished.v1` names. Safe to run
/// twice for one event: a sheet is told of once.
pub(super) async fn tell(state: &AppState, data: &Value) -> Result<(), DbErr> {
    let Some(exam_id) = data["exam_id"].as_str().and_then(|id| id.parse::<Uuid>().ok()) else {
        return Ok(());
    };
    let Some(mailer) = &state.mailer else { return Ok(()) };
    // Gone with what was learned of the child, or with the child.
    let Some(outcome) = sheets::outcome(state, exam_id).await? else { return Ok(()) };
    let child: Option<(Uuid, String)> = child::Entity::find_by_id(outcome.child_id)
        .select_only()
        .column(child::Column::FamilyId)
        .column(child::Column::Nickname)
        .into_tuple()
        .one(&state.db)
        .await?;
    let Some((family_id, nickname)) = child else { return Ok(()) };

    let taken = exam::Entity::update_many()
        .col_expr(exam::Column::ToldAt, Expr::current_timestamp())
        .filter(exam::Column::Id.eq(exam_id))
        .filter(exam::Column::ToldAt.is_null())
        .exec(&state.db)
        .await?;
    // Already told of this sheet: the event came twice.
    if taken.rows_affected == 0 {
        return Ok(());
    }
    for recipient in recipients(state, Purpose::EmailNotices, family_id).await? {
        let language = &recipient.language;
        let (title, body) = text(language, &nickname, outcome.right, outcome.total, outcome.level(language));
        let body = greeted(language, given_name(&recipient.name, &recipient.email), &body);
        let result = if let Some(settings) = &state.config.mail {
            let mut links = links(state, &recipient, settings);
            links.app = plan_url(&settings.public_url, outcome.child_id);
            links.label = Some(see(language).into());
            mailer.send_notice(&recipient.email, &title, &body, &links).await
        } else {
            mailer.send(&recipient.email, &title, &body).await
        };
        // The result is still in the app; the email is not retried.
        if let Err(error) = result {
            tracing::warn!(%exam_id, %error, "an exam's result was not emailed");
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_mail_says_the_count_the_level_and_that_it_is_an_estimate_in_both_languages() {
        let (title, body) = text("es", "Mateo", 16, 20, "Satisfactorio");
        assert_eq!(title, "El diagnóstico de Mateo");
        assert_eq!(
            body,
            "Mateo terminó el diagnóstico de matemática. Respondió bien 16 de 20 preguntas. Nivel: Satisfactorio.\n\nUsamos los niveles de la ENLA, la prueba del Minedu. Es una estimación de Aule, no un resultado oficial."
        );
        let (title, body) = text("en", "Mateo", 16, 20, "Satisfactory");
        assert_eq!(title, "Mateo's check-in");
        assert_eq!(
            body,
            "Mateo finished the math check-in. 16 of 20 questions right. Level: Satisfactory.\n\nWe use the levels of ENLA, the test of Peru's Ministry of Education. This is Aule's estimate, not an official result."
        );
        assert_eq!((see("es"), see("en")), ("Ver el plan de aprendizaje", "See the learning plan"));
    }
}
