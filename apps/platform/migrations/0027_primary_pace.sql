-- Generated from the entities by `cargo run --example migration`.
CREATE TABLE "primary_pace_settings" ( "id" smallint NOT NULL PRIMARY KEY, "planned_minutes" smallint NOT NULL, "extra_minutes" smallint NOT NULL );

-- One saved preference for the installation. The effective runtime ceiling
-- can be lower and is checked on each read and write.
ALTER TABLE primary_pace_settings
  ADD CONSTRAINT primary_pace_singleton CHECK (id = 1),
  ADD CONSTRAINT primary_pace_window CHECK (
    planned_minutes BETWEEN 1 AND 120 AND extra_minutes BETWEEN 0 AND 120 - planned_minutes
  );
