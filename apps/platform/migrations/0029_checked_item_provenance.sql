-- Generated from the entities by `cargo run --example migration`.
ALTER TABLE "attempts" ADD COLUMN "session_exercise_id" bigint UNIQUE;
ALTER TABLE "attempts" ADD COLUMN "item_revision" varchar;
ALTER TABLE "attempts" ADD COLUMN "evaluator_revision" varchar;
ALTER TABLE "attempts" ADD COLUMN "hints" integer;
ALTER TABLE "attempts" ADD CONSTRAINT "fk-attempts-session_exercise_id" FOREIGN KEY ("session_exercise_id") REFERENCES "session_exercises" ("id") ON DELETE SET NULL;
