-- Written by hand from the entity (src/entity/login_code.rs), in the form
-- `cargo run --example migration` writes; tests/schema.rs checks that the two
-- agree.
ALTER TABLE "login_codes" ADD COLUMN "client" varchar;
