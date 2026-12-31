//! The tables as SeaORM entities. Each one lists the columns the code reads and
//! writes. The entities are where a table or a column is added: at start,
//! `crate::migrate` adds what they have and the database does not, and only
//! adds (`crate::sync_entities`).

pub mod ai_report;
pub mod attempt;
pub mod billing_checkout;
pub mod billing_payment;
pub mod child;
pub mod child_statistics;
pub mod class_plan;
pub mod complaint;
pub mod complaint_year;
pub mod consent_record;
pub mod correction;
pub mod device;
pub mod device_claim;
pub mod exam;
pub mod family;
pub mod family_access_day;
pub mod family_limit_setting;
pub mod firmware;
pub mod guardian;
pub mod guardian_child;
pub mod guardian_session;
pub mod improvement_consent;
pub mod item_difficulty;
pub mod job;
pub mod login_code;
pub mod memory;
pub mod method_gap;
pub mod notice;
pub mod outbox;
pub mod plan_tier;
pub mod primary_pace_setting;
pub mod push_token;
pub mod session;
pub mod session_brief;
pub mod session_engine_input;
pub mod session_exercise;
pub mod session_flag;
pub mod session_guidance;
pub mod session_model_usage;
pub mod session_review;
pub mod session_turn;
pub mod skill;
pub mod statistics_consent;
pub mod subscription;
pub mod team_alert;
pub mod team_passkey;
pub mod tutor_voice_setting;

/// Every entity, in one schema: what the database must have.
pub fn schema() -> sea_orm::SchemaBuilder {
    sea_orm::Schema::new(sea_orm::DbBackend::Postgres)
        .builder()
        .register(family::Entity)
        .register(family_access_day::Entity)
        .register(guardian::Entity)
        .register(child::Entity)
        .register(child_statistics::Entity)
        .register(class_plan::Entity)
        .register(statistics_consent::Entity)
        .register(improvement_consent::Entity)
        .register(guardian_child::Entity)
        .register(skill::Entity)
        .register(item_difficulty::Entity)
        .register(attempt::Entity)
        .register(exam::Entity)
        .register(correction::Entity)
        .register(consent_record::Entity)
        .register(session::Entity)
        .register(session_turn::Entity)
        .register(session_brief::Entity)
        .register(session_guidance::Entity)
        .register(session_review::Entity)
        .register(session_flag::Entity)
        .register(session_exercise::Entity)
        .register(memory::Entity)
        .register(outbox::Entity)
        .register(job::Entity)
        .register(device::Entity)
        .register(device_claim::Entity)
        .register(firmware::Entity)
        .register(login_code::Entity)
        .register(guardian_session::Entity)
        .register(notice::Entity)
        .register(primary_pace_setting::Entity)
        .register(family_limit_setting::Entity)
        .register(tutor_voice_setting::Entity)
        .register(push_token::Entity)
        .register(session_model_usage::Entity)
        .register(session_engine_input::Entity)
        .register(plan_tier::Entity)
        .register(subscription::Entity)
        .register(billing_checkout::Entity)
        .register(billing_payment::Entity)
        .register(complaint::Entity)
        .register(complaint_year::Entity)
        .register(team_passkey::Entity)
        .register(team_alert::Entity)
        .register(ai_report::Entity)
        .register(method_gap::Entity)
}
