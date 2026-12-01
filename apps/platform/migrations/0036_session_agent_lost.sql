-- Written by hand: a session whose tutor left its room without ending it is
-- closed by the worker as `agent_lost` (src/jobs.rs, `close_lost_agents`).
-- The reasons kept before stay as they are.
ALTER TABLE sessions DROP CONSTRAINT sessions_end_reason_check;
ALTER TABLE sessions ADD CONSTRAINT sessions_end_reason_check CHECK (
    end_reason IN ('child_ended', 'idle', 'budget_reached', 'parent_ended',
                   'device_offline', 'not_working', 'error', 'provider_error', 'agent_lost')
);
