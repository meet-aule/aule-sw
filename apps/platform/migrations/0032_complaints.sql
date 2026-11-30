-- Written by hand from the entities, in the form `cargo run --example migration`
-- writes; tests/schema.rs checks that the two agree.
CREATE TABLE "complaints" ( "id" uuid NOT NULL PRIMARY KEY, "number" varchar NOT NULL UNIQUE, "year" integer NOT NULL, "seq" integer NOT NULL, "language" varchar NOT NULL, "sheet" jsonb NOT NULL, "created_at" timestamp with time zone NOT NULL );

-- The number is the sheet's place within its year, and nothing else: with the
-- number unique, no two sheets of a year share a place.
ALTER TABLE complaints ADD CONSTRAINT complaints_number CHECK (
    seq > 0 AND number = 'LR-' || year::text || '-' || lpad(seq::text, greatest(6, length(seq::text)), '0')
);
ALTER TABLE complaints ADD CONSTRAINT complaints_language CHECK (language IN ('es', 'en'));
CREATE INDEX complaints_year_seq ON complaints (year, seq);
