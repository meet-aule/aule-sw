-- Generated from the entities by `cargo run --example migration`.
ALTER TABLE "attempts" ADD COLUMN "session_exercise_id" bigint UNIQUE;
ALTER TABLE "attempts" ADD COLUMN "item_revision" varchar;
ALTER TABLE "attempts" ADD COLUMN "evaluator_revision" varchar;
ALTER TABLE "attempts" ADD COLUMN "hints" integer;
ALTER TABLE "attempts" ADD CONSTRAINT "fk-attempts-session_exercise_id" FOREIGN KEY ("session_exercise_id") REFERENCES "session_exercises" ("id") ON DELETE SET NULL;

-- Historical attempts have no grading snapshot. A checked item supplies all three facts together.
ALTER TABLE attempts ADD CONSTRAINT attempts_checked_item CHECK (
    CASE num_nonnulls(item_revision, evaluator_revision, hints)
        WHEN 0 THEN session_exercise_id IS NULL
        WHEN 3 THEN source IN ('engine', 'tutor') AND hints >= 0
                    AND (session_exercise_id IS NULL OR source = 'tutor')
        ELSE false
    END
);
