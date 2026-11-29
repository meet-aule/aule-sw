-- Generated from the entities by `cargo run --example migration`.
CREATE TABLE "family_access_days" ( "day" date NOT NULL PRIMARY KEY, "issued" bigint NOT NULL, "redeemed" bigint NOT NULL );
