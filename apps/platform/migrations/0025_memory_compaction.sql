-- Related observations stay individually inspectable and forgettable.
ALTER TABLE memories ADD COLUMN related_to uuid REFERENCES memories(id) ON DELETE SET NULL;
CREATE INDEX memories_related ON memories(related_to) WHERE related_to IS NOT NULL;
CREATE UNIQUE INDEX jobs_memory_compaction_day ON jobs ((payload->>'child_id'), (payload->>'day'))
    WHERE kind = 'compact_memories';

CREATE FUNCTION memory_text_key(content text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
    SELECT btrim(regexp_replace(content, '[[:space:]]+', ' ', 'g'))
$$;

CREATE FUNCTION compact_child_memories(who uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    anchor uuid;
BEGIN
    -- Serialize with writes and consent changes for this child only.
    PERFORM id FROM children WHERE id = who FOR UPDATE;
    IF NOT coalesce((SELECT granted FROM consent_records
                     WHERE child_id = who AND purpose = 'memory'
                     ORDER BY created_at DESC, id DESC LIMIT 1), false) THEN
        RETURN;
    END IF;
    DELETE FROM memories WHERE id IN (
        SELECT id FROM (
            SELECT id, row_number() OVER (
                PARTITION BY kind, memory_text_key(content)
                ORDER BY (embedding IS NOT NULL) DESC, created_at DESC, id DESC
            ) AS rn FROM memories WHERE child_id = who
        ) copies WHERE rn > 1
    );

    -- The newest root represents its group. Only unattached roots may join it.
    -- Rebuilding makes retries, new observations and deletion of a root converge.
    UPDATE memories SET related_to = NULL WHERE child_id = who AND related_to IS NOT NULL;
    FOR anchor IN SELECT id FROM memories WHERE child_id = who AND embedding IS NOT NULL
                  ORDER BY created_at DESC, id DESC
    LOOP
        UPDATE memories m SET related_to = a.id FROM memories a
        WHERE a.id = anchor AND a.related_to IS NULL AND m.child_id = who
          AND m.kind = a.kind AND m.related_to IS NULL
          AND (m.created_at, m.id) < (a.created_at, a.id)
          AND (m.embedding <=> a.embedding) < 0.20;
    END LOOP;
END
$$;
