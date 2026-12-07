-- One receipt buys one entitlement. Renewals can overlap, so membership in a
-- paid interval is tested with EXISTS instead of multiplying sessions.
with periods as (
    select s.family_id, s.starts_at, s.ends_at
    from billing_payments p
    join billing_checkouts b on b.id = p.checkout_id and b.kind in ('plan', 'month')
    join subscriptions s on s.id = p.access_id and s.family_id = b.family_id
    where p.status = 'approved' and s.plan = 'paid'
      and s.starts_at < now() and s.ends_at > now() - interval '30 days'
      and not exists (select 1 from guardians g where g.family_id = s.family_id
                      and g.email = any(string_to_array($1, ',')))
), enrolled as (
    select distinct family_id from periods
), sessions_in_period as (
    select c.family_id, s.id, coalesce(s.agent_metrics->>'llm_model', '') as tutor_model, t.*, s.ended_at is not null and s.reviewed_at is not null
           and t.input_tokens >= t.cached_input_tokens + t.cache_write_tokens
           and t.cached_input_tokens >= 0 and t.cache_write_tokens >= 0 and t.output_tokens >= 0
           and t.stt_seconds >= 0 and t.tts_chars >= 0 as measured
    from sessions s
    join children c on c.id = s.child_id
    cross join lateral jsonb_to_record(s.agent_metrics) t(
        input_tokens float8, cached_input_tokens float8, cache_write_tokens float8,
        output_tokens float8, stt_seconds float8, tts_chars float8
    )
    where s.audience = 'child' and s.started_at >= now() - interval '30 days' and s.started_at < now()
      and exists (select 1 from periods p where p.family_id = c.family_id
                  and s.started_at >= p.starts_at and s.started_at < p.ends_at)
), tutor_by_family as (
    -- The tutor's tokens by the model each session names; '' for none.
    select family_id, jsonb_object_agg(tutor_model, jsonb_build_object(
        'input', input, 'output', output, 'cache_read', cache_read, 'cache_write', cache_write
    )) as models
    from (
        select family_id, tutor_model,
               coalesce(sum(input_tokens - cached_input_tokens - cache_write_tokens), 0) as input,
               coalesce(sum(cached_input_tokens), 0) as cache_read,
               coalesce(sum(cache_write_tokens), 0) as cache_write,
               coalesce(sum(output_tokens), 0) as output
        from sessions_in_period group by family_id, tutor_model
    ) by_model
    group by family_id
), platform_usage as (
    select s.family_id, u.model, sum(u.input_tokens) as input, sum(u.output_tokens) as output,
           sum(u.cache_read_tokens) as cache_read, sum(u.cache_write_tokens) as cache_write
    from sessions_in_period s join session_model_usage u on u.session_id = s.id
    group by s.family_id, u.model
), platform_by_family as (
    select family_id, jsonb_object_agg(model, jsonb_build_object(
        'input', input, 'output', output, 'cache_read', cache_read, 'cache_write', cache_write
    )) as models from platform_usage group by family_id
)
select count(s.id) as sessions, count(*) filter (where s.measured) as measured,
       sum(s.stt_seconds) as heard, sum(s.tts_chars) as spoken,
       coalesce(t.models, '{}'::jsonb) as tutor_models, coalesce(p.models, '{}'::jsonb) as models
from enrolled e left join sessions_in_period s using (family_id)
left join tutor_by_family t on t.family_id = e.family_id
left join platform_by_family p on p.family_id = e.family_id
group by e.family_id, t.models, p.models
