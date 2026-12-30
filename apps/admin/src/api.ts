// The console's data, each route one platform call made with the signed-in
// team member's own token: the platform's Staff check decides every one of
// them. Nothing from the request goes to the platform as it came: an id is
// checked to be one, a query value is checked as the platform checks it and
// written again, and a body is built again from the fields that are allowed.

import type { IncomingMessage, ServerResponse } from "node:http";

import { VERSION } from "./build.ts";
import { log } from "./log.ts";
import { createdPasskey, passkeyLabel, startedCeremony } from "./passkeys.ts";
import { type Platform, PlatformError } from "./platform.ts";
import { type Sessions, ceremonyCookie, ceremonyOf, clearedCeremonyCookie } from "./sessions.ts";
import type { Reply } from "./signin.ts";

/** An id as the platform writes it, a UUID. Only this goes into a platform path. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** A family's id. */
export const FAMILY_ID = UUID;
/** The platform's own bounds for a granted plan (plans.rs). */
export const MAX_GRANT_DAYS = 366;
export const MAX_NOTE_CHARS = 500;

export const PRIMARY_PACE = "/api/settings/primary-pace";
export const SPANISH_VOICE = "/api/settings/spanish-tutor-voice";
export const FAMILY_LIMITS = "/api/settings/family-limits";
export const TEACHER = "/api/teacher";
// One mono 16 kHz PCM16 phrase, ten seconds plus the JSON envelope.
const PCM_BYTES = 16_000 * 2 * 10;
export const TEACHER_BYTES = Math.ceil(PCM_BYTES / 3) * 4 + 256;

function phrase(value: unknown): value is string {
  if (typeof value !== "string" || !value || value.length >= TEACHER_BYTES) return false;
  const pcm = Buffer.from(value, "base64");
  return pcm.length > 0 && pcm.length <= PCM_BYTES && pcm.length % 2 === 0 && pcm.toString("base64") === value;
}

function voiceAction(body: Record<string, unknown>) {
  const { action, offer, call, audio } = body;
  if (action === "invite" && typeof offer === "string" && UUID.test(offer)) return { action, offer };
  if (typeof call !== "string" || !UUID.test(call)) return null;
  if (action === "poll" || action === "leave") return { action, call };
  if (action === "voice" && phrase(audio)) return { action, call, audio };
  return null;
}
const VOICE_TARGET = "/v1/admin/settings/spanish-tutor-voice";
const PACE_TARGET = "/v1/admin/settings/primary-pace";
const LIMITS_TARGET = "/v1/admin/settings/family-limits";

/** The data routes a session may read, and the platform path each one reads. */
export const READS: ReadonlyMap<string, string | null> = new Map([
  ["/api/build", null],
  ["/api/metrics/daily", "/v1/metrics/daily?days=14"],
  ["/api/metrics/weekly", "/v1/metrics/weekly?weeks=12"],
  [PRIMARY_PACE, PACE_TARGET],
  [SPANISH_VOICE, VOICE_TARGET],
  [FAMILY_LIMITS, LIMITS_TARGET],
  ["/api/orders", "/v1/admin/orders"],
  ["/api/families", "/v1/admin/families"],
  // Who is in a session now, for «En vivo».
  ["/api/sessions/open", "/v1/admin/sessions/open"],
  // The team member's own passkeys, for «Passkeys».
  ["/api/passkeys", "/v1/admin/passkeys"],
  // Plan tiers for «Planes» and the grant form.
  ["/api/tiers", "/v1/admin/tiers"],
]);

/**
 * A family's plan, «Regalar plan» and «Quitar», the provider that recognizes
 * its speech, and its place in the closed beta: «Aceptar en la beta» and
 * «Quitar de la beta».
 */
export const WRITE = /^\/api\/families\/([^/]+)\/(grant|ungrant|hearing|beta|unbeta)$/;
/** «Guardar plan» on «Planes»: one of the beta's plans, made or changed. */
export const TIER_WRITE = /^\/api\/tiers\/([^/]+)\/save$/;
/** A plan's id, as the platform takes one into its path (plans.rs, plan_tiers_id_check). */
export const TIER_ID = /^[a-z][a-z0-9_-]{0,31}$/;
// The platform's own bounds for a tier (plans.rs, upsert_tier).
export const MAX_TIER_NAME = 60;
const MAX_PRICE_CENTS = 1_000_000;
const MAX_MINUTES_PER_MONTH = 30 * 24 * 60;
const MAX_SESSIONS_PER_WEEK = 7 * 24;
const MAX_POSITION = 1_000;
// The one currency the platform takes for now.
const CURRENCY = "PEN";
/**
 * A speech recognition provider's name as the platform writes one
 * (contracts/speech/hearings.json). Which of them a family can be given is
 * the platform's to say: its page lists them, and it refuses any other.
 */
export const HEARING = /^[a-z][a-z0-9]{1,23}$/;
/** A family's page, and its sessions and notices a page at a time. */
export const FAMILY_READ = /^\/api\/families\/([^/]+)(?:\/(sessions|notices))?$/;
/** «Crear passkey» (its options, then the passkey) and «Borrar». */
export const PASSKEY_WRITE = /^\/api\/passkeys\/(?:(options|create)|([^/]+)\/delete)$/;

/** The most families, and the most of a family's sessions or notices, one page asks for. */
export const MAX_FAMILIES_PAGE = 100;
export const MAX_FAMILY_PAGE = 50;
// The platform's own rules (plans.rs, team.rs, signin::source_code). «waitlist»
// is the families waiting to be let into the closed beta.
const PLANS = new Set(["trial", "diagnosis", "card_trial", "paid", "granted", "none", "team", "free", "waitlist"]);
const SOURCE = /^[a-z][a-z0-9-]{0,23}$/;
const CURSOR = /^\d{1,18}_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_SEARCH_CHARS = 100;

type Rule = (value: string) => string | null;
const search: Rule = (value) => ([...value].length <= MAX_SEARCH_CHARS && !/\p{Cc}/u.test(value) ? value : null);
const matching = (pattern: RegExp): Rule => (value) => (pattern.test(value) ? value : null);
const pageOf = (most: number): Rule => (value) => (/^[1-9]\d{0,2}$/.test(value) && Number(value) <= most ? value : null);
const FAMILIES_QUERY: Record<string, Rule> = {
  q: search,
  source: matching(SOURCE),
  status: (value) => (PLANS.has(value) ? value : null),
  before: matching(CURSOR),
  limit: pageOf(MAX_FAMILIES_PAGE),
};
const PAGE_QUERY: Record<string, Rule> = { before: matching(CURSOR), limit: pageOf(MAX_FAMILY_PAGE) };

/**
 * The query a list passes on: each value its rule allows, written again, and
 * nothing else. An empty value is no value, as a form sends it. Null when a
 * value is refused.
 */
function passedOn(asked: URLSearchParams, rules: Record<string, Rule>): string | null {
  const sent = new URLSearchParams();
  for (const [name, rule] of Object.entries(rules)) {
    const value = (asked.get(name) ?? "").trim();
    if (!value) continue;
    const kept = rule(value);
    if (kept === null) return null;
    sent.set(name, kept);
  }
  const query = sent.toString();
  return query ? `?${query}` : "";
}

const wholeIn = (value: unknown, least: number, most: number): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= least && value <= most;

/**
 * A plan of the beta built again from what the page sent: each field the
 * platform takes, checked, and nothing else. Null when one is no good.
 */
export function tierBody(id: string, body: Record<string, unknown>): Record<string, unknown> | null {
  const { name, price_cents, currency, minutes_per_month, sessions_per_week, active, position } = body;
  if (typeof name !== "string") return null;
  const trimmed = name.trim();
  if (!trimmed || [...trimmed].length > MAX_TIER_NAME || /\p{Cc}/u.test(trimmed)) return null;
  if (!wholeIn(price_cents, 0, MAX_PRICE_CENTS)) return null;
  if (currency !== CURRENCY) return null;
  // Null is no cap: no hours a month, or no sessions a week.
  if (minutes_per_month !== null && !wholeIn(minutes_per_month, 1, MAX_MINUTES_PER_MONTH)) return null;
  if (sessions_per_week !== null && !wholeIn(sessions_per_week, 1, MAX_SESSIONS_PER_WEEK)) return null;
  if (typeof active !== "boolean" || !wholeIn(position, 0, MAX_POSITION)) return null;
  return { id, name: trimmed, price_cents, currency, minutes_per_month, sessions_per_week, active, position };
}

export type ApiParts = { platform: Platform; sessions: Sessions; commit: string; reply: Reply };

export function apiRoutes({ platform, sessions, commit, reply }: ApiParts) {
  /**
   * What a refusal of the platform means here, never in its words. A 409 is
   * told as `conflict` where a route gives one, and is a failure elsewhere.
   */
  async function refusal(request: IncomingMessage, error: PlatformError, conflict?: string): Promise<[number, unknown]> {
    // The platform no longer knows the token: the console's session goes too.
    if (error.status === 401) {
      await sessions.end(request, "refused", false);
      return [401, { error: "signed_out" }];
    }
    // Not on the team at the platform (any more): the session goes, and its platform session with it.
    if (error.status === 403) {
      void sessions.end(request, "refused");
      return [403, { error: "not_team" }];
    }
    if (error.status === 400) return [400, { error: "bad_request" }];
    // The platform's own 404 names what is not there, such as a family it
    // no longer has. A bare one is a route it does not know: an older
    // platform than this console, which is a failure, not a missing family.
    if (error.status === 404 && error.code !== null) return [404, { error: "not_found" }];
    if (error.status === 409 && conflict) return [409, { error: conflict }];
    log("platform_error", { status: error.status });
    return [502, { error: "platform" }];
  }

  /**
   * Answers with what the platform gave, or with what its refusal means here;
   * `cookies` go with either, and a 409 is `conflict` where the route has one.
   */
  async function asTeam(
    request: IncomingMessage,
    response: ServerResponse,
    status: number,
    call: () => Promise<unknown>,
    cookies?: string[],
    conflict?: string,
  ): Promise<void> {
    let answer: unknown;
    try {
      answer = await call();
    } catch (error) {
      if (!(error instanceof PlatformError)) throw error;
      const [refused, body] = await refusal(request, error, conflict);
      return reply(response, refused, body, cookies);
    }
    return reply(response, status, answer, cookies);
  }

  async function read(path: string, asked: URLSearchParams, request: IncomingMessage, response: ServerResponse, token: string): Promise<void> {
    if (path === "/api/build") {
      // Which builds answer, as their logs name them. The session is the team check.
      return reply(response, 200, { admin: { version: VERSION, commit }, platform: await platform.build() });
    }
    if (path === "/api/families") {
      const query = passedOn(asked, FAMILIES_QUERY);
      if (query === null) return reply(response, 400, { error: "bad_request" });
      return asTeam(request, response, 200, () => platform.teamCall(token, "GET", `/v1/admin/families${query}`));
    }
    const family = FAMILY_READ.exec(path);
    if (family) {
      const [, id, list] = family;
      if (!FAMILY_ID.test(id!)) return reply(response, 400, { error: "bad_request" });
      const query = list ? passedOn(asked, PAGE_QUERY) : "";
      if (query === null) return reply(response, 400, { error: "bad_request" });
      const target = `/v1/admin/families/${id}${list ? `/${list}` : ""}${query}`;
      return asTeam(request, response, 200, () => platform.teamCall(token, "GET", target));
    }
    const target = READS.get(path);
    if (!target) return reply(response, 404, { error: "not_found" });
    return asTeam(request, response, 200, () => platform.teamCall(token, "GET", target));
  }

  async function saveVoice(
    request: IncomingMessage, response: ServerResponse, token: string, body: Record<string, unknown>,
  ): Promise<void> {
    const { voice } = body;
    if (typeof voice !== "string") return reply(response, 400, { error: "bad_request" });
    return asTeam(request, response, 200, () => platform.teamCall(token, "PUT", VOICE_TARGET, { voice }));
  }

  async function saveLimits(
    request: IncomingMessage, response: ServerResponse, token: string, body: Record<string, unknown>,
  ): Promise<void> {
    const { trial_sessions, trial_days, sessions_per_day, card_trial_days } = body;
    const count = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value > 0;
    const orNone = (value: unknown) => value === null || count(value);
    // No cap is null and is said: a limit left out is a mistake, not a cap taken away.
    // Only the card's days may be left out, by a page that was not told them: it goes
    // on without them, and a platform that has them refuses it.
    if (!count(trial_days) || ![trial_sessions, sessions_per_day].every(orNone) || (card_trial_days !== undefined && !orNone(card_trial_days))) {
      return reply(response, 400, { error: "bad_request" });
    }
    const limits = { trial_sessions, trial_days, sessions_per_day, ...(card_trial_days === undefined ? {} : { card_trial_days }) };
    // The platform keeps nothing (409) while its database is not prepared for the card trial, which the page says as such.
    return asTeam(request, response, 200, () => platform.teamCall(token, "PUT", LIMITS_TARGET, limits), undefined, "card_trial_not_ready");
  }

  async function savePace(
    request: IncomingMessage, response: ServerResponse, token: string, body: Record<string, unknown>,
  ): Promise<void> {
    const { planned_minutes, extra_minutes } = body;
    if (typeof planned_minutes !== "number" || !Number.isSafeInteger(planned_minutes) || planned_minutes < 1 ||
        typeof extra_minutes !== "number" || !Number.isSafeInteger(extra_minutes) || extra_minutes < 0) {
      return reply(response, 400, { error: "bad_request" });
    }
    // The deployment's ceiling belongs to the platform. It alone checks the sum.
    return asTeam(request, response, 200, () => platform.teamCall(token, "PUT", PACE_TARGET, { planned_minutes, extra_minutes }));
  }

  async function write(
    id: string,
    action: string,
    request: IncomingMessage,
    response: ServerResponse,
    token: string,
    body: Record<string, unknown>,
  ): Promise<void> {
    if (!FAMILY_ID.test(id)) return reply(response, 400, { error: "bad_request" });
    if (action === "hearing") {
      // A provider's name chooses it, null goes back to the server's own; nothing else is sent on.
      const { hearing } = body;
      if (hearing !== null && (typeof hearing !== "string" || !HEARING.test(hearing))) {
        return reply(response, 400, { error: "bad_request" });
      }
      const target = `/v1/admin/families/${id}/hearing`;
      return asTeam(request, response, 200, async () => {
        const chosen = await (hearing === null
          ? platform.teamCall(token, "DELETE", target)
          : platform.teamCall(token, "PUT", target, { hearing }));
        // That it was chosen, never for whom or which: the platform's log names who did.
        log("hearing_chosen", { cleared: hearing === null });
        return chosen;
      });
    }
    // Into the closed beta, or out of it: the platform's log names who did. A
    // family that pays cannot be taken out (409), which the page says as such.
    const beta = `/v1/admin/families/${id}/beta`;
    if (action === "beta") return asTeam(request, response, 200, () => platform.teamCall(token, "POST", beta), undefined, "family_pays");
    if (action === "unbeta") return asTeam(request, response, 200, () => platform.teamCall(token, "DELETE", beta), undefined, "family_pays");
    const grant = `/v1/admin/families/${id}/grant`;
    if (action === "ungrant") return asTeam(request, response, 200, () => platform.teamCall(token, "DELETE", grant));
    const days = body.days;
    if (typeof days !== "number" || !Number.isInteger(days) || days < 1 || days > MAX_GRANT_DAYS) {
      return reply(response, 400, { error: "bad_request" });
    }
    // Cut by characters, as the platform counts them, so no pair of a surrogate is ever split.
    const note = typeof body.note === "string" ? [...body.note.trim()].slice(0, MAX_NOTE_CHARS).join("").trim() : "";
    // A plan of the beta is optional: without one the platform grants as it always has.
    const tier = body.tier_id;
    if (tier !== undefined && tier !== null && tier !== "" && (typeof tier !== "string" || !TIER_ID.test(tier))) {
      return reply(response, 400, { error: "bad_request" });
    }
    const sent = { days, ...(note ? { note } : {}), ...(typeof tier === "string" && tier ? { tier_id: tier } : {}) };
    return asTeam(request, response, 201, () => platform.teamCall(token, "POST", grant, sent));
  }

  /** «Guardar plan»: one plan of the beta, made or changed; a plan is turned off, never deleted. */
  async function saveTier(
    id: string, request: IncomingMessage, response: ServerResponse, token: string, body: Record<string, unknown>,
  ): Promise<void> {
    const tier = TIER_ID.test(id) ? tierBody(id, body) : null;
    if (!tier) return reply(response, 400, { error: "bad_request" });
    return asTeam(request, response, 200, () => platform.teamCall(token, "PUT", `/v1/admin/tiers/${id}`, tier));
  }

  /**
   * «Crear passkey» and «Borrar», on the member's own account. The platform
   * keeps the ceremony and binds it to the member's session; the console
   * keeps its handle in a cookie of its own, so the page never holds it.
   */
  async function passkeyWrite(
    route: RegExpExecArray,
    request: IncomingMessage,
    response: ServerResponse,
    token: string,
    body: Record<string, unknown>,
  ): Promise<void> {
    if (route[1] === "options") {
      let answer: unknown;
      try {
        answer = await platform.teamCall(token, "POST", "/v1/admin/passkeys/options");
      } catch (error) {
        if (!(error instanceof PlatformError)) throw error;
        // A sign-in too long ago to add a passkey: the page says to sign in again.
        const [refused, value] = await refusal(request, error, "sign_in_again");
        return reply(response, refused, value);
      }
      const started = startedCeremony(answer);
      if (!started) {
        log("platform_error", { status: 502 });
        return reply(response, 502, { error: "platform" });
      }
      return reply(response, 200, { publicKey: started.publicKey }, [ceremonyCookie(started.ceremony)]);
    }
    if (route[1] === "create") {
      // The ceremony works once, whatever happens: its cookie goes with every answer.
      const done = [clearedCeremonyCookie];
      const label = passkeyLabel(body.label);
      const credential = createdPasskey(body.credential);
      const ceremony = ceremonyOf(request);
      if (!label || !credential || !ceremony) return reply(response, 400, { error: "bad_request" }, done);
      const made = async () => {
        const passkey = await platform.teamCall(token, "POST", "/v1/admin/passkeys", { ceremony, label, credential });
        log("passkey_created");
        return passkey;
      };
      // The sign-in must still be recent when the passkey is kept, as when it was asked for.
      return asTeam(request, response, 201, made, done, "sign_in_again");
    }
    const id = route[2] ?? "";
    if (!UUID.test(id)) return reply(response, 400, { error: "bad_request" });
    return asTeam(request, response, 200, async () => {
      await platform.teamCall(token, "DELETE", `/v1/admin/passkeys/${id}`);
      log("passkey_deleted");
      return {};
    });
  }

  // The teacher can request a handoff. Accepting one belongs exclusively to
  // the learner in the signed-in room. Keep both requests and replies narrow.
  async function teacher(request: IncomingMessage, response: ServerResponse, token: string, body: Record<string, unknown>) {
    const command = voiceAction(body);
    if (!command) return reply(response, 400, { error: "bad_request" });
    return asTeam(request, response, 200, async () => {
      const result = await platform.teamCall(token, "POST", "/v1/admin/teacher", command);
      if (result && typeof result === "object" && "state" in result) {
        const { state } = result;
        if (state === "idle") return { state };
        if ((state === "pending" || state === "active") && "call" in result && typeof result.call === "string"
          && UUID.test(result.call) && (command.action === "invite" ? state === "pending" : command.call === result.call)) {
          const call = result.call;
          if (!("audio" in result)) return { state, call };
          if (state === "active" && command.action === "poll" && phrase(result.audio)) return { state, call, audio: result.audio };
        }
      }
      return { state: "idle" };
    }, undefined, "call_unavailable");
  }

  return { read, write, passkeyWrite, saveLimits, savePace, saveVoice, saveTier, teacher };
}
