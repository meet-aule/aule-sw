ALTER TABLE children ADD COLUMN rapport_request uuid;
ALTER TABLE sessions ADD COLUMN learning_erased boolean NOT NULL DEFAULT false;
