Stage 2 (the backoff), playground part. Same rules as before: you own apps/playground/** only, no git, nothing run on this Mac. Work in the same worktree once I tell you stage 1 is committed (I will have switched it to branch feat/names-wait, on top of stage 1).

What the platform now does (apps/platform/src/name_readings.rs, error.rs): when a family must wait before another of its names is read it answers POST /v1/families/{id}/children and PUT /v1/children/{id} with HTTP 429 and a Retry-After header in seconds, and one of two codes:
- `name_wait`: names were refused too often in the last hour (after 3 refusals, 1, 2, 4, 8, 16 and at most 30 minutes from the latest);
- `name_day_used`: the family's names were read 20 times in the last 24 hours (Retry-After is when the oldest of them is a day old, up to 24 hours).

The playground must:
- in src/server.ts, pass both on from /api/student and /api/student/save as 429 with `{ error: "<code>", retry_after: <seconds> }` (PlatformError already carries retryAfter from the platform's Retry-After), never the platform's words;
- on the page, show next to the name field a message in Spanish and English with how long to wait, rounded up to whole minutes under an hour and to whole hours from an hour, for example «Probaste varios nombres que Aule no puede usar. Espera 4 minutos antes de probar otro.» and «Aule ya revisó muchos nombres de tu familia hoy. Podrás probar otro en 5 horas.» (improve the wording in the page's voice; keep it short and kind);
- tests: server passes both codes and retry_after on; the page renders each message with the minutes/hours from retry_after (1 minute, 2 minutes, 59 minutes, 1 hour, 24 hours), in both languages;
- README where it lists the profile's errors.
Report the exact messages.
