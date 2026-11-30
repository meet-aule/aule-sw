-- Written by hand from the entity (src/entity/team_alert.rs), in the form
-- `cargo run --example migration` writes; tests/schema.rs checks that the two
-- agree.
CREATE TABLE "team_alerts" ( "session_id" uuid NOT NULL, "topic" varchar NOT NULL, "created_at" timestamp with time zone NOT NULL, "mailed_at" timestamp with time zone, CONSTRAINT "pk-team_alerts" PRIMARY KEY ("session_id", "topic"), CONSTRAINT "fk-team_alerts-session_id" FOREIGN KEY ("session_id") REFERENCES "sessions" ("id") ON DELETE CASCADE );
