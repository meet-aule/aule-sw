-- First graded bank item per student, across their whole recorded history.
-- A question only qualifies as a follow-up on its first recorded attempt.
with first_items as (
    select distinct on (a.child_id, a.question_id)
           a.child_id, a.session_id, a.skill_id, a.question_id, a.at, a.id,
           s.started_at, a.correct, a.credit, a.choice
    from attempts a
    join sessions s on s.id = a.session_id and s.child_id = a.child_id
    join children c on c.id = a.child_id
    where a.source = 'engine' and a.skill_id like 'fracciones.%'
      and a.question_id <> '' and a.credit is not null
      and s.audience = 'child' and s.started_at is not null
      and not exists (select 1 from guardians g where g.family_id = c.family_id
                      and g.email = any(string_to_array($2, ',')))
    order by a.child_id, a.question_id, a.at, a.id
), anchors as (
    select distinct on (child_id) child_id, session_id, skill_id, at
    from first_items
    order by child_id, at, id
), cohort as (
    select *, at + interval '9 days' <= now() as mature
    from anchors
    where at >= (date_trunc('week', (now() at time zone 'UTC') + make_interval(mins => $3))
                 - make_interval(weeks => $1 - 1, mins => $3)) at time zone 'UTC'
), probes as (
    -- Fix the first qualifying outcome, including partial or zero credit.
    select distinct on (c.child_id) c.child_id, f.correct and f.credit = 1 as independent
    from cohort c join first_items f on f.child_id = c.child_id and f.skill_id = c.skill_id
    where c.mature and f.session_id <> c.session_id and f.started_at > c.at and not f.choice
      and f.at >= c.at + interval '6 days' and f.at < c.at + interval '9 days'
    order by c.child_id, f.at, f.id
)
select count(*) filter (where mature) as eligible,
       count(*) filter (where independent) as independent,
       count(p.child_id) as assessed,
       count(*) filter (where mature and p.child_id is null) as without_followup,
       count(*) filter (where not mature) as pending
from cohort left join probes p using (child_id)
