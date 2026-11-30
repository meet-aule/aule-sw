-- Written by hand from the entities, in the form `cargo run --example migration`
-- writes; tests/schema.rs checks that the two agree.
ALTER TABLE "session_exercises" ADD COLUMN "brought" boolean NOT NULL DEFAULT false;
ALTER TABLE "session_turns" ADD COLUMN "verified" jsonb;
