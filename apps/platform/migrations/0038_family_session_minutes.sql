-- Existing families keep the duration set for their grade.
ALTER TABLE families ADD COLUMN session_minutes smallint;
ALTER TABLE families ADD CONSTRAINT families_session_minutes_check
    CHECK (session_minutes BETWEEN 1 AND 90);
