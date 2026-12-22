-- Written by hand from the entity (src/entity/child.rs), in the form
-- `cargo run --example migration` writes; tests/schema.rs checks that the two
-- agree.
ALTER TABLE "children" ADD COLUMN "family_about" text;
ALTER TABLE "children" ADD COLUMN "family_hopes" text;
ALTER TABLE "children" ADD COLUMN "family_care" text;
