-- Written by hand from the entity (src/entity/notice.rs): a unique key changes,
-- and `cargo run --example migration` writes no removal.
--
-- A session could leave one `attention` note, so the second thing a safety
-- gate did was never told: a child who asked about something risky and later
-- talked of dying left the guardian only the first note. `topic` says what a
-- note is about within its kind, and a session leaves one per kind and topic.
ALTER TABLE "notices" ADD COLUMN "topic" varchar NOT NULL DEFAULT '';

-- The attention notes written so far, told apart by their fixed titles, so
-- that an event delivered again after this runs finds its note and adds none.
UPDATE notices SET topic = CASE
    WHEN title LIKE '% puede necesitarte' OR title LIKE '% may need you' THEN 'support'
    ELSE 'adult_help'
END
WHERE kind = 'attention';

ALTER TABLE notices DROP CONSTRAINT notices_session_id_kind_key;
ALTER TABLE notices ADD CONSTRAINT notices_session_id_kind_topic_key UNIQUE (session_id, kind, topic);
