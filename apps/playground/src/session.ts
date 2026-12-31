// A playground session: one private room, one person, and a request for the
// tutor to join it.

import { randomBytes } from "node:crypto";

import { AccessToken, RoomAgentDispatch, RoomConfiguration, TrackSource } from "livekit-server-sdk";

import { userAgent } from "./build.ts";
import type { Language, Settings } from "./config.ts";

import type { Session } from "../web/src/contracts/session.ts";
import { MASCOTS, type Mascot, type MethodChoices } from "../web/src/contracts/student.ts";
export type { MethodChoices } from "../web/src/contracts/student.ts";
export type { Session } from "../web/src/contracts/session.ts";

export class PlatformError extends Error {
  readonly status: number;
  /** The platform's own name for the error ("service_full", "plan_limit"), when it gave one. */
  readonly code: string | null;
  /** How many seconds the platform said to wait (Retry-After), when it said. */
  readonly retryAfter: number | null;
  constructor(message: string, status = 502, code: string | null = null, retryAfter: number | null = null) {
    super(message);
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

// `token` is a signed-in guardian's; without one the call is the team's own.
// `more`: a header of the playground's own for the platform, beside those every call carries.
async function answered(
  settings: Settings,
  path: string,
  body?: unknown,
  token?: string,
  method?: "DELETE" | "PUT",
  more: Record<string, string> = {},
  timeoutMs = 10_000,
): Promise<Response> {
  const response = await fetch(`${settings.platform!.url}${path}`, {
    method: method ?? (body === undefined ? "GET" : "POST"),
    headers: {
      ...more,
      Authorization: `Bearer ${token ?? settings.platform!.adminToken}`,
      // Which build of the page asks, for the platform's side of a problem.
      "User-Agent": userAgent(settings.commit),
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) {
    const answer = (await response.json().catch(() => ({}))) as { error?: { code?: unknown; message?: string } };
    const wait = response.headers.get("retry-after");
    throw new PlatformError(
      answer.error?.message ?? `the platform answered ${response.status}`,
      response.status,
      typeof answer.error?.code === "string" ? answer.error.code : null,
      wait !== null && /^\d{1,5}$/.test(wait) ? Number(wait) : null,
    );
  }
  return response;
}

/** What the platform answers a call with, as JSON. */
export async function platform(...call: Parameters<typeof answered>): Promise<unknown> {
  return (await answered(...call)).json().catch(() => ({}));
}

/** A file the platform keeps, asked for as a signed-in guardian: its type and its bytes. */
export async function platformFile(settings: Settings, path: string, token: string): Promise<{ type: string; bytes: Buffer }> {
  const response = await answered(settings, path, undefined, token);
  return { type: response.headers.get("content-type") ?? "", bytes: Buffer.from(await response.arrayBuffer()) };
}

/** The public id of each provider people can sign in with; null where it is not set up. */
export type Providers = {
  google: string | null;
  github: string | null;
  meta: string | null;
  apple: string | null;
  /** Whether a sign-in code can be sent by email. */
  email: boolean;
  /** Whether a new family waits for the team before its sessions (the platform's AULE_CLOSED_BETA). */
  closedBeta: boolean;
};

export async function signInProviders(settings: Settings): Promise<Providers> {
  const none = { google: null, github: null, meta: null, apple: null, email: false, closedBeta: false };
  try {
    const answer = (await platform(settings, "/v1/auth/providers")) as Record<string, unknown>;
    const id = (value: unknown) => (typeof value === "string" && value ? value : null);
    return {
      google: id(answer.google),
      github: id(answer.github),
      meta: id(answer.meta),
      apple: id(answer.apple),
      email: answer.email === true,
      closedBeta: answer.closed_beta === true,
    };
  } catch (error) {
    if (error instanceof PlatformError) return none;
    throw error;
  }
}

/** The family's plan and what is left of it, and whether the person is on Aule's team. */
export type Plan = { standing: Record<string, unknown> | null; team: boolean };

export async function readPlan(settings: Settings, token: string): Promise<Plan> {
  try {
    const { team, ...standing } = (await platform(settings, "/v1/me/plan", undefined, token)) as Record<
      string,
      unknown
    >;
    return { standing, team: team === true };
  } catch (error) {
    // Without it the page shows no plan, and the platform still keeps the limit.
    if (error instanceof PlatformError) return { standing: null, team: false };
    throw error;
  }
}

/**
 * Asks the platform to email a sign-in code, written in `language`: the one the
 * page shows. It answers the same whether or not the address has an account.
 * `client` names who asks (access.ts clientName), so the platform can hold one
 * client to its hour's codes whatever addresses it writes; it reads that name
 * only beside the operator's token, which this call carries. With null the
 * request is limited by its address alone.
 */
export async function emailCode(settings: Settings, email: string, language: Language, client: string | null = null): Promise<void> {
  await platform(settings, "/v1/auth/start", { email, language }, undefined, undefined, client ? { "X-Aule-Client": client } : {});
}

/**
 * Trades an emailed code for a session; a new address needs the guardian's
 * name, and its account keeps `language`, the page's, for what Aule writes to
 * it later. `source` is the link a new family came from (signin.ts).
 */
export async function signInWithEmail(
  settings: Settings,
  email: string,
  code: string,
  language: Language,
  name: string | null,
  source: string | null = null,
): Promise<SignedIn> {
  const answer = (await platform(settings, "/v1/auth/verify", {
    email,
    code,
    language,
    ...(name ? { name } : {}),
    ...(source ? { source } : {}),
  })) as { token?: unknown; expires_in_days?: unknown };
  if (typeof answer.token !== "string") throw new PlatformError("the platform sent no session");
  return { token: answer.token, days: typeof answer.expires_in_days === "number" ? answer.expires_in_days : 1 };
}

/** Trades the code a provider sent back for a session of the person it names. */
export async function signInWithCode(
  settings: Settings,
  provider: "github" | "meta" | "apple",
  code: string,
  redirectUri: string,
  name: string | null,
  source: string | null = null,
): Promise<SignedIn> {
  const answer = (await platform(settings, `/v1/auth/${provider}`, {
    code,
    redirect_uri: redirectUri,
    ...(name ? { name } : {}),
    ...(source ? { source } : {}),
  })) as { token?: unknown; expires_in_days?: unknown };
  if (typeof answer.token !== "string") throw new PlatformError("the platform sent no session");
  return { token: answer.token, days: typeof answer.expires_in_days === "number" ? answer.expires_in_days : 1 };
}

export type SignedIn = { token: string; days: number };

/** Trades what Google gave the page for a session of the person it names; a new account keeps `language`, the page's. */
export async function signIn(
  settings: Settings,
  credential: string,
  language: Language,
  source: string | null = null,
): Promise<SignedIn> {
  const answer = (await platform(settings, "/v1/auth/google", { credential, language, ...(source ? { source } : {}) })) as {
    token?: unknown;
    expires_in_days?: unknown;
  };
  if (typeof answer.token !== "string") throw new PlatformError("the platform sent no session");
  return { token: answer.token, days: typeof answer.expires_in_days === "number" ? answer.expires_in_days : 1 };
}

/**
 * Erases the signed-in guardian's family: the account, its students and what
 * was kept about them. The platform only does it when the address typed is the
 * one the guardian signed in with.
 */
export function eraseAccount(settings: Settings, token: string, email: string): Promise<unknown> {
  return platform(settings, "/v1/me", { confirm_email: email }, token, "DELETE");
}

export function signOut(settings: Settings, token: string): Promise<unknown> {
  return platform(settings, "/v1/auth/signout", {}, token);
}

/**
 * The methods a guardian can say a student's school teaches one subject with,
 * as the platform offers them: the subject as the choice is kept under and as
 * a family asks for it, and each method's id, name and line for families.
 */
export type Account = {
  /** The name the guardian gave; empty when they gave none, so the page greets them without one. */
  name: string;
  familyId: string;
  students: { id: string; name: string }[];
  /** The subjects the platform keeps for a student; null when it keeps none. */
  subjects: string[] | null;
  /** How a student's school may teach, by subject; none when the platform has no methods. */
  schoolMethods: MethodChoices[];
  /** Whether the guardian is written to on a day of class; absent from a platform that keeps no class days. */
  classReminders?: boolean;
  /** What a browser subscribes with to be told of a class; absent where the platform tells none. */
  webPushKey?: string;
};

/** An id as the platform writes a subject's and a method's: short, lower case. */
const METHOD_ID = /^[a-z0-9][a-z0-9._-]{0,79}$/;

/** The methods in what the platform sent, each with an id and a name; anything else is left out. */
function methodChoices(sent: unknown): MethodChoices[] {
  if (!Array.isArray(sent)) return [];
  return sent.flatMap((one: { subject?: unknown; family_subject?: unknown; methods?: unknown }) => {
    if (typeof one?.subject !== "string" || !METHOD_ID.test(one.subject) || !Array.isArray(one.methods)) return [];
    const methods = one.methods.flatMap((method: { id?: unknown; name?: unknown; for_families?: unknown }) =>
      typeof method?.id === "string" && METHOD_ID.test(method.id) && typeof method.name === "string" && method.name
        ? [{ id: method.id, name: method.name, for_families: typeof method.for_families === "string" ? method.for_families : "" }]
        : [],
    );
    const named = typeof one.family_subject === "string" ? one.family_subject : one.subject;
    return methods.length ? [{ subject: one.subject, family_subject: named, methods }] : [];
  });
}

/** Who is signed in and the students of their family. */
export async function account(settings: Settings, token: string): Promise<Account> {
  const answer = (await platform(settings, "/v1/me", undefined, token)) as {
    guardian?: { name?: unknown; name_given?: unknown; class_reminders?: unknown };
    family_id?: unknown;
    children?: { id?: unknown; nickname?: unknown }[];
    subjects?: unknown;
    school_methods?: unknown;
    web_push_key?: unknown;
  };
  if (typeof answer.family_id !== "string") throw new PlatformError("the platform sent no family");
  // An account made without a name is named after its address, which nobody
  // gave; a platform from before that says nothing, and its names were given.
  const given = answer.guardian?.name_given !== false;
  return {
    name: given && typeof answer.guardian?.name === "string" ? answer.guardian.name : "",
    familyId: answer.family_id,
    students: (answer.children ?? []).flatMap((child) =>
      typeof child.id === "string" && typeof child.nickname === "string"
        ? [{ id: child.id, name: child.nickname }]
        : [],
    ),
    subjects: Array.isArray(answer.subjects)
      ? answer.subjects.filter((subject): subject is string => typeof subject === "string")
      : null,
    schoolMethods: methodChoices(answer.school_methods),
    ...(typeof answer.guardian?.class_reminders === "boolean" ? { classReminders: answer.guardian.class_reminders } : {}),
    ...(typeof answer.web_push_key === "string" ? { webPushKey: answer.web_push_key } : {}),
  };
}

/** What the supervisor planned and advised in a session the platform created. */
/**
 * Where a session run by the engine stands: the stage, the route and the card
 * of the exercise. Never the answer. `token` is the guardian's when signed in.
 */
export function step(settings: Settings, sessionId: string, token?: string): Promise<unknown> {
  return platform(settings, `/v1/sessions/${encodeURIComponent(sessionId)}/step`, undefined, token);
}

/** An answer written on the page, checked by the platform like a spoken one. */
export function answer(
  settings: Settings,
  sessionId: string,
  written: { answer: string; explanation?: string },
  token?: string,
): Promise<unknown> {
  return platform(settings, `/v1/sessions/${encodeURIComponent(sessionId)}/answers`, written, token);
}

export function supervisorView(settings: Settings, sessionId: string): Promise<unknown> {
  return platform(settings, `/v1/sessions/${encodeURIComponent(sessionId)}/supervisor`);
}

export type SessionSpeech = { language: Language; speech_locale?: string; tutor_mascot?: Mascot };

export function sessionSpeech(language: Language, edgeHint: unknown, choice: unknown): SessionSpeech {
  const speech: SessionSpeech = { language };
  const mascot = MASCOTS.find((id) => id === choice);
  if (mascot) speech.tutor_mascot = mascot;
  if (typeof edgeHint === "string" && /^([a-z]{2})-(?:[A-Z]{2}|[0-9]{3})$/.exec(edgeHint)?.[1] === language) {
    speech.speech_locale = edgeHint;
  }
  return speech;
}

export async function createSession(settings: Settings, speech: SessionSpeech): Promise<Session> {
  if (settings.platform) {
    // The platform creates the session, so the supervisor plans and follows it.
    const body = { audience: "operator", ...speech, child_id: settings.platform.childId ?? undefined };
    try {
      return (await platform(settings, "/v1/sessions", body)) as Session;
    } catch (error) {
      // A child PLAYGROUND_CHILD_ID names that the platform no longer has (it was
      // erased) must not close the team's way in (2026-12-02: «child not found»):
      // the session starts without one, and the log says the setting is stale.
      if (!settings.platform.childId || !(error instanceof PlatformError) || error.status !== 404) throw error;
      console.error("playground: PLAYGROUND_CHILD_ID names no child the platform has; the session starts without one");
      return (await platform(settings, "/v1/sessions", { audience: "operator", ...speech })) as Session;
    }
  }
  const id = randomBytes(9).toString("base64url");
  const room = `playground-${id}`;
  const expiresInSeconds = settings.sessionMinutes * 60;

  const token = new AccessToken(settings.livekitApiKey, settings.livekitApiSecret, {
    identity: `operator-${id}`,
    name: "Operator",
    ttl: expiresInSeconds,
  });
  token.addGrant({
    room,
    roomJoin: true,
    canPublish: true,
    canSubscribe: true,
    canPublishData: true,
    canPublishSources: [TrackSource.MICROPHONE, TrackSource.CAMERA],
  });
  // The room is created when the person joins, already asking for the tutor.
  // "operator" tells the agent this is an adult on the team: it refuses any
  // other session until the safety gates exist. Whoever holds the token can
  // read it, so the dispatch says only what the page chose and nothing secret.
  // A session the platform creates has its room opened by the platform instead.
  token.roomConfig = new RoomConfiguration({
    emptyTimeout: 30,
    // Keep the room while the client reconnects, as platform-issued rooms do.
    departureTimeout: 120,
    maxParticipants: 2,
    agents: [
      new RoomAgentDispatch({
        agentName: settings.agentName,
        metadata: JSON.stringify({ audience: "operator", ...speech }),
      }),
    ],
  });

  return {
    serverUrl: settings.livekitUrl,
    token: await token.toJwt(),
    room,
    agentName: settings.agentName,
    expiresInSeconds,
  };
}
