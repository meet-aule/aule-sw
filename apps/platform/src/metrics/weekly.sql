-- Keep one row per family before grouping by sign-up week and source.
with cohort as (
    select f.id, f.source,
           date_trunc('week', (f.created_at at time zone 'UTC') + make_interval(mins => $1))::date as week
    from families f
    where f.created_at >= (date_trunc('week', (now() at time zone 'UTC') + make_interval(mins => $1))
                           - make_interval(weeks => $4 - 1, mins => $1)) at time zone 'UTC'
      and not exists (select 1 from guardians g where g.family_id = f.id
                      and g.email = any(string_to_array($2, ',')))
), counted as (
    select c.family_id, sessions.started_at, sessions.ended_at,
           sessions.ended_at < sessions.created_at + make_interval(hours => $6) as known_length,
           min(sessions.started_at) over (partition by c.family_id) as first
    from sessions join children c on c.id = sessions.child_id
    join cohort on cohort.id = c.family_id
    where {COUNTS}
), activity as (
    select family_id, first,
           bool_or(known_length and ended_at - started_at >= make_interval(mins => $5)) as started,
           count(*) filter (where started_at < first + interval '7 days') >= $7 as repeated,
           bool_or(started_at >= first + interval '21 days' and started_at < first + interval '28 days') as week4,
           count(*) filter (
               where known_length and started_at < first + $10::bigint * interval '1 day'
                 -- A card's free days are not a plan yet: nothing is paid.
                 and not exists (
                     select 1 from subscriptions s where s.family_id = counted.family_id
                       and s.plan <> 'card_trial' and s.starts_at <= counted.started_at and s.ends_at > counted.started_at
                 )
           ) >= $11 as trial_completed
    from counted group by family_id, first
), paid_months as (
    {PAID_MONTHS}
), first_paid as (
    select distinct on (p.family_id) p.family_id, p.ends_at
    from paid_months p join cohort on cohort.id = p.family_id
    order by p.family_id, p.starts_at, p.ends_at desc
), per_family as (
    select c.week, c.source,
           exists (select 1 from children where children.family_id = c.id) as with_profile,
           a.started, a.repeated, a.week4, a.trial_completed,
           a.first <= now() - interval '7 days' as week1_over,
           a.first <= now() - interval '28 days' as week4_over,
           -- Preserve the old access proxy for existing clients. It includes gifts.
           exists (select 1 from subscriptions s where s.family_id = c.id and s.plan <> 'card_trial'
                     and s.ends_at - s.starts_at >= make_interval(hours => $9)
                     and (s.plan = 'paid' or s.starts_at >= a.first + make_interval(days => $8))) as paying,
           f.family_id is not null as paid,
           f.ends_at <= now() as first_month_over,
           exists (select 1 from paid_months p
                   where p.family_id = c.id and p.starts_at = f.ends_at) as renewed
    from cohort c left join activity a on a.family_id = c.id
    left join first_paid f on f.family_id = c.id
)
select week::text as week, source, count(*) as families,
       count(*) filter (where with_profile) as with_profile,
       count(*) filter (where started) as started,
       count(*) filter (where week1_over) as week1_over,
       count(*) filter (where week1_over and repeated) as repeated,
       count(*) filter (where week4_over) as week4_over,
       count(*) filter (where week4_over and week4) as week4,
       count(*) filter (where week1_over and paying) as paying,
       count(*) filter (where trial_completed) as trial_completed,
       count(*) filter (where paid) as paid,
       count(*) filter (where first_month_over) as first_month_over,
       count(*) filter (where first_month_over and renewed) as renewed
from per_family group by week, source order by week desc, source nulls last
