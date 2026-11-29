-- Generated from the entities by `cargo run --example migration`.
ALTER TABLE "sessions" ADD COLUMN "planned_minutes" integer;
ALTER TABLE "sessions" ADD COLUMN "limit_minutes" integer;

-- A null pair marks a room opened by the previous platform version.
ALTER TABLE sessions ADD CONSTRAINT session_pace_bounds CHECK (
    (planned_minutes IS NULL AND limit_minutes IS NULL)
    OR (planned_minutes IS NOT NULL AND limit_minutes IS NOT NULL
        AND planned_minutes BETWEEN 1 AND limit_minutes AND limit_minutes <= 120)
);
