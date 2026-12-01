-- Written by hand from the entity (src/entity/family.rs), in the form
-- `cargo run --example migration` writes; tests/schema.rs checks that the two
-- agree.
ALTER TABLE "families" ADD COLUMN "hearing" text;
-- Written by hand: the speech recognition provider the team chose for the
-- family is one of those a family can be given (contracts/speech/hearings.json,
-- `family_choices`), or null for the agent's own setting. Every family from
-- before keeps null.
ALTER TABLE "families" ADD CONSTRAINT "families_hearing_check" CHECK ("hearing" IN ('deepgram', 'assemblyai'));
