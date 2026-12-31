// The playground's HTTP server: a static page and one endpoint that trades the
// access code for a room token. Reload tickets keep only encrypted room routing.

import { EXPERIMENTS } from "../web/src/contracts/student.ts";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createRequire } from "node:module";
import { setTimeout as delay } from "node:timers/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { RoomServiceClient } from "livekit-server-sdk";

import { clientNamer, GuessLimiter, ownOrigin, sameCode } from "./access.ts";
import { type AssetSource, cacheFor, keptUntilEdited, loadAssets, stamp, stillFresh } from "./assets.ts";
import { appCookie, appNamed, appOf, withoutWebPayments } from "./from-app.ts";
import { stamps, VERSION } from "./build.ts";
import { ConfigError, LANGUAGES, readSettings, type Language, type Settings } from "./config.ts";
import {
  account,
  answer,
  createSession,
  sessionSpeech,
  eraseAccount,
  platform,
  PlatformError,
  readPlan,
  emailCode,
  signIn,
  signInProviders,
  signInWithCode,
  signInWithEmail,
  signOut,
  step,
  supervisorView,
} from "./session.ts";
import {
  chooseMascot,
  consentLocaleFrom,
  createStudent,
  forget,
  known,
  memoryPage,
  latestSessions,
  objectiveFrom,
  MASCOTS,
  preferencesFrom,
  profileFrom,
  readStudent,
  restartRapport,
  readStudents,
  removeStudent,
  saveStudent,
  improvement,
  improvementFrom,
  statistics,
  statisticsFrom,
  startSession,
} from "./students.ts";
import { choiceFrom, savePlan, signPlan, tellBrowser } from "./class-plan.ts";
import { RECORDING_TYPE, answerExam, examRecording, finishExam, questionFrom, readExam, replyFrom, startExam } from "./exam.ts";
import {
  appleName,
  authorizeUrl,
  clearedStateCookie,
  CODE_PROVIDERS,
  type CodeProvider,
  newState,
  stateCookie,
  stateMatches,
} from "./providers.ts";
import {
  clearedSourceCookie,
  guardianToken,
  signedInCookie,
  signedOutCookie,
  sourceCode,
  sourceCookie,
  sourceOf,
} from "./signin.ts";
import { RecoveryTickets, recoveryCookie, recoveryTicket, resumeToken, STATUS_GRACE_SECONDS } from "./recovery.ts";
import { paymentRequest } from "./payments.ts";
import { reportOf } from "./ai-report.ts";
import { EXAM_MUSIC } from "../web/src/contracts/music.ts";
import { CLIPS } from "../web/src/contracts/voice.ts";
import { languageNamed } from "../web/src/i18n.ts";
import { matchesPractice } from "../web/src/practice-intent.ts";
import { hearing, readWords, saveWords, speechPass, wordsFrom } from "./family-words.ts";
import { SPEECH_URL } from "../web/src/contracts/family-words.ts";
import { readBoardMaps } from "./board-maps.ts";
import { readTeachingContent } from "./teaching-content.ts";
import { unsubscribe } from "./unsubscribe.ts";
import { appApi, LIMITS, readBody, type Limits } from "./passthrough.ts";
import { Captures, ownerOf, photoProblem } from "./capture.ts";
import { MAX_PHOTO_BYTES, PHOTO_TYPE, type CaptureCode, type PhotoError } from "../web/src/contracts/capture.ts";

const publicDir = new URL("../public/", import.meta.url);
// The browser build that ships inside the livekit-client package.
// The engine of Aule's animated face: one file with no imports and no network calls of its own.
const mascot = join(dirname(createRequire(import.meta.url).resolve("wobnimo/package.json")), "dist", "wobnimo.js");

const livekitClient = join(
  dirname(createRequire(import.meta.url).resolve("livekit-client")),
  "livekit-client.umd.js",
);

// The page's typeface, from its own package: no font is fetched from anywhere
// else. Source Serif 4, for titles, text and the board (FIGMA.md D81).
const serif = join(
  dirname(createRequire(import.meta.url).resolve("@fontsource-variable/source-serif-4/package.json")),
  "files",
);

// The page's scripts, as Vite builds them into public/ (vite.config.ts names
// each), served and fingerprinted with their imports. Third-party bundles have
// their own routes below and are served byte for byte.
const OWN_SCRIPTS = new Set([
  "/main.js",
  "/family.js",
  "/app.js",
  "/language.js",
  "/teaching-resources.js",
  "/docs.js",
  "/resources.js",
  "/foto.js",
  "/capture.js",
]);

const STATIC: Record<string, AssetSource> = {
  "/": { file: new URL("index.html", publicDir), type: "text/html; charset=utf-8" },
  "/?lang=en": { file: new URL("index-en.html", publicDir), type: "text/html; charset=utf-8" },
  "/docs": { file: new URL("docs.html", publicDir), type: "text/html; charset=utf-8" },
  "/docs.css": { file: new URL("docs.css", publicDir), type: "text/css; charset=utf-8" },
  "/resources": { file: new URL("resources.html", publicDir), type: "text/html; charset=utf-8" },
  "/license.txt": { file: new URL("../../../LICENSE", import.meta.url), type: "text/plain; charset=utf-8" },
  "/style.css": { file: new URL("style.css", publicDir), type: "text/css; charset=utf-8" },
  // Aule's logo at the head of the paper screens: its letters in brown and, for the entry's near-dark, in cream.
  "/open-book.svg": { file: new URL("open-book.svg", publicDir), type: "image/svg+xml" },
  "/goya-gallina-ciega.webp": { file: new URL("goya-gallina-ciega.webp", publicDir), type: "image/webp" },
  "/cuy-read.png": { file: new URL("cuy-read.png", publicDir), type: "image/png" },
  "/microphone-meadow.svg": { file: new URL("microphone-meadow.svg", publicDir), type: "image/svg+xml" },
  "/notebook.svg": { file: new URL("notebook.svg", publicDir), type: "image/svg+xml" },
  "/aule-logo.svg": { file: new URL("aule-logo.svg", publicDir), type: "image/svg+xml" },
  "/aule-logo-dark.svg": { file: new URL("aule-logo-dark.svg", publicDir), type: "image/svg+xml" },
  "/icon.svg": { file: new URL("icon.svg", publicDir), type: "image/svg+xml" },
  // The logo's cuy for a phone's home screen and for launchers.
  "/apple-touch-icon.png": { file: new URL("apple-touch-icon.png", publicDir), type: "image/png" },
  "/icon-192.png": { file: new URL("icon-192.png", publicDir), type: "image/png" },
  "/icon-512.png": { file: new URL("icon-512.png", publicDir), type: "image/png" },
  "/icon-maskable-512.png": { file: new URL("icon-maskable-512.png", publicDir), type: "image/png" },
  "/manifest.webmanifest": { file: new URL("manifest.webmanifest", publicDir), type: "application/manifest+json" },
  "/manifest-en.webmanifest": { file: new URL("manifest-en.webmanifest", publicDir), type: "application/manifest+json" },
  // The one-page guide the team sends families, in Spanish and in English.
  "/guia": { file: new URL("guia.html", publicDir), type: "text/html; charset=utf-8" },
  "/guide": { file: new URL("guide.html", publicDir), type: "text/html; charset=utf-8" },
  // The page a phone opens from a session's QR, sent only as PHONE_PAGE says.
  "/foto": { file: new URL("foto.html", publicDir), type: "text/html; charset=utf-8" },
  "/foto.css": { file: new URL("foto.css", publicDir), type: "text/css; charset=utf-8" },
  "/fonts/serif.woff2": { file: join(serif, "source-serif-4-latin-wght-normal.woff2"), type: "font/woff2" },
  "/fonts/serif-italic.woff2": { file: join(serif, "source-serif-4-latin-wght-italic.woff2"), type: "font/woff2" },
  // The handwriting of the sign-in's eyebrow, as on the brand site: Caveat Semi Bold's Latin subset, with its licence.
  "/fonts/caveat-semibold-latin.woff2": { file: new URL("fonts/caveat-semibold-latin.woff2", publicDir), type: "font/woff2" },
  "/fonts/OFL-caveat.txt": { file: new URL("fonts/OFL-caveat.txt", publicDir), type: "text/plain; charset=utf-8" },
  // The digits of the session's clock on one column, drawn for this page (scripts/pixel-font.py).
  "/fonts/aule-pixel.woff2": { file: new URL("fonts/aule-pixel.woff2", publicDir), type: "font/woff2" },
  // The page's service worker: beside the page, whose folder is as far as it reaches.
  "/push.js": { file: new URL("push.js", publicDir), type: "text/javascript; charset=utf-8" },
  "/session-client.js": { file: new URL("session-client.js", publicDir), type: "text/javascript; charset=utf-8" },
  "/session-client-licenses.txt": { file: new URL("session-client-licenses.txt", publicDir), type: "text/plain; charset=utf-8" },
  "/livekit-client.js": { file: livekitClient, type: "text/javascript; charset=utf-8" },
  "/wobnimo.js": { file: mascot, type: "text/javascript; charset=utf-8" },
};

for (const path of OWN_SCRIPTS) {
  STATIC[path] = { file: new URL(path.slice(1), publicDir), type: "text/javascript; charset=utf-8" };
}

for (const clip of Object.values(CLIPS)) {
  for (const { file } of [clip.es, clip.en, clip.fr]) {
    STATIC[`/${file}`] = { file: new URL(file, publicDir), type: "audio/mpeg" };
  }
}

// The music of the exam's sheet, which the page fetches once the sheet shows.
STATIC[`/${EXAM_MUSIC.file}`] = { file: new URL(EXAM_MUSIC.file, publicDir), type: "audio/mpeg" };

const MAX_BODY_BYTES = 2_000;
// A Google credential is a signed token of a couple of thousand characters.
const MAX_SIGN_IN_BYTES = 8_000;
// A student's profile: a name, up to ten interests and a line from the family.
const MAX_PROFILE_BYTES = 4_000;
// Three answers in the family's own words, each letter in up to three bytes.
const MAX_WORDS_BYTES = 20_000;
// The recordings of a student's family written down in an hour: many times three questions.
const SPEECH_AN_HOUR = 30;
// Apple's form: a code, the state, a signed token and, the first time, a name.
const MAX_FORM_BYTES = 8_000;
// An address that looks like one; the platform checks it properly.
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SIGN_IN_PATH = /^\/api\/signin\/(github|meta|apple)\/(start|callback)$/;
const ID = /^[0-9a-f-]{36}$/i;
// A session's own address, <base path>/<its id> (FIGMA.md D41): the page, as at
// "/". Only an id as the platform writes it, a UUID in lower case, is one. Nothing
// here looks it up: which session the page may carry on is still the sign-in's.
const SESSION_PAGE = /^\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// A photo of the homework taken with a phone (capture.ts): the screen asks for
// a code, collects the photo and ends the code; the phone sends its one photo.
const CAPTURE_PATHS = new Set(["/api/capture", "/api/capture/photo", "/api/capture/take", "/api/capture/revoke"]);
// The session a code is for, written one way only: a code and its counts are
// kept by this id, and the platform reads the same id in either case.
const CAPTURE_SESSION = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// What a phone presents: a code's 128 random bits in base64url.
const CAPTURE_BEARER = /^Bearer ([A-Za-z0-9_-]{22})$/;
// A photo is read whole or not at all, and has this long to arrive from a phone on a slow connection.
const PHOTO_LIMITS: Limits = { ...LIMITS, bodyBytes: MAX_PHOTO_BYTES, bodyMs: 20_000 };
const PHOTO_REFUSALS: Record<Exclude<PhotoError, "too_many_attempts" | "wrong_origin">, number> = {
  wrong_code: 401,
  photo_pending: 409,
  too_large: 413,
  not_jpeg: 415,
  has_exif: 422,
  sides_too_long: 422,
  busy: 503,
};

// The page a phone opens from a session's QR (web/src/pages/PhonePhoto.tsx), at
// the address a code goes out in. It is the same for everyone: a GET or a HEAD
// gets it whole, with nothing of the request read (no cookie, query or body)
// and no cookie set. Its policy is narrower than securityHeaders': its own
// files, the one request it makes, and the camera's file it draws the photo
// from (blob:); no Google, no LiveKit, no frame, and no markup written from a
// string.
const PHONE_PAGE = "/foto";
const PHONE_PAGE_HEADERS: Record<string, string> = {
  "Content-Security-Policy": [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "font-src 'self'",
    "img-src 'self' blob:",
    "connect-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
    "require-trusted-types-for 'script'",
  ].join("; "),
  "Cross-Origin-Opener-Policy": "same-origin",
  // The camera opens through the file input; whether a browser counts that as the page's camera, it stays allowed here.
  "Permissions-Policy": "camera=(self), microphone=(), geolocation=()",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex, nofollow",
  "Cache-Control": "no-store",
};

function captureSeconds(value: unknown): number {
  const state = value as { status?: unknown; can_resume?: unknown; remaining_seconds?: unknown } | null;
  if (state?.status !== "active" || state.can_resume !== true) return 0;
  const seconds = state.remaining_seconds;
  return typeof seconds === "number" && Number.isSafeInteger(seconds) && seconds > 0 ? seconds : 0;
}

// What a student writes in the two boxes of an exercise.
const MAX_ANSWER_CHARS = 200;
const MAX_EXPLANATION_CHARS = 600;
// Where the browser gets Google's sign-in button from, and nothing else of Google's.
const GOOGLE = "https://accounts.google.com/gsi/";

function securityHeaders(settings: Settings): Record<string, string> {
  const livekit = new URL(settings.livekitUrl);
  const signalling = `${livekit.protocol}//${livekit.host}`;
  const http = signalling.replace(/^ws/, "http");
  return {
    "Content-Security-Policy": [
      "default-src 'none'",
      `script-src 'self' ${GOOGLE}client`,
      // Google's button sizes itself with styles it writes into the page; without
      // them it draws its logo across the whole screen. Scripts stay strict.
      `style-src 'self' 'unsafe-inline' ${GOOGLE}style`,
      `connect-src 'self' ${signalling} ${http} ${GOOGLE}${settings.assemblyaiApiKey ? ` ${SPEECH_URL}` : ""}`,
      `frame-src ${GOOGLE}`,
      "manifest-src 'self'",
      "font-src 'self'",
      "media-src 'self' blob: mediastream:",
      "img-src 'self' data:",
      "base-uri 'none'",
      "form-action 'none'",
      "frame-ancestors 'none'",
    ].join("; "),
    // Google's sign-in opens a window that has to answer this page.
    "Cross-Origin-Opener-Policy": "same-origin-allow-popups",
    "Permissions-Policy": "camera=(self), microphone=(self)",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "X-Robots-Tag": "noindex, nofollow",
    "Cache-Control": "no-store",
  };
}

async function readBytes(request: IncomingMessage, limit: number) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += (chunk as Buffer).length;
    if (size > limit) throw new Error("body too large");
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

async function readText(request: IncomingMessage, limit: number): Promise<string> {
  return (await readBytes(request, limit)).toString("utf8");
}

async function readJson(request: IncomingMessage, limit = MAX_BODY_BYTES): Promise<Record<string, unknown>> {
  const body: unknown = JSON.parse(await readText(request, limit));
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new Error("not an object");
  }
  return body as Record<string, unknown>;
}

/**
 * The address a request asks for. Its target is a path, so a leading "//" is
 * part of the path, not a host ("//" alone would be a host with no name, which
 * URL refuses). A target that is still no address, like a bad port in a full
 * one, gives nothing.
 */
function addressOf(target: string): URL | undefined {
  try {
    return new URL(target.startsWith("/") ? `http://playground${target}` : target, "http://playground");
  } catch {
    return undefined;
  }
}

// The pages a family may be sent to with a link's code (?src=cesar), which is
// kept until they sign in.
const LINKED_PAGES = new Set(["/", "/guia", "/guide"]);
// Pages reached from an address typed or shared by hand (see the redirects).
const TYPED_PAGES = ["/guia", "/guide", "/resources", "/docs"];
// The team's panel moved to its own console (apps/admin). Its old address
// sends the team there: a fixed address, never one taken from the request.
const TEAM_CONSOLE = "https://admin.meetaule.com/";
// The family app's way to the platform (passthrough.ts).
const APP_API = "/api/v1/";

// How long a family is told to wait when every place is taken, where the platform did not say.
const FULL_RETRY_SECONDS = 120;

/**
 * Whether the platform said it has no such student, or nothing of theirs by
 * that id. It says the same of another family's student as of nobody's, and so
 * does the page: a plain 404 with none of the platform's words, not the 502 of
 * a platform that failed.
 */
const unknownHere = (error: unknown) => error instanceof PlatformError && error.status === 404;
// A name the platform did not keep, passed on by its code for the page to say
// why: one the tutor would not say to a child, or one with what a name does not
// have once cleaned (web/src/typed.js). The family is asked for another.
const NAME_ANSWERS = ["name_refused", "name_invalid"] as const;
const nameAnswer = (error: unknown) => {
  const code = error instanceof PlatformError ? error.code : null;
  return NAME_ANSWERS.find((answer) => answer === code);
};

export function createPlayground(
  settings: Settings,
  rooms: Pick<RoomServiceClient, "listParticipants" | "deleteRoom"> = new RoomServiceClient(
    settings.livekitServiceUrl, settings.livekitApiKey, settings.livekitApiSecret, { requestTimeout: 5 },
  ),
  appLimits: Limits = LIMITS,
  captures: Captures = new Captures(),
): Server {
  const headers = securityHeaders(settings);
  const forApp = appApi(settings, appLimits);
  // Read on the first request and kept in memory until a file in public/
  // changes, so an edit to the page shows on the next reload. The pages say
  // which build they come from.
  const build = stamps(settings.commit);
  const access = settings.freeAccess ? "free" : "paid";
  const renderPage = (html: string) => stamp(html, build).replace(
    /<!-- (free|paid)-access -->([\s\S]*?)<!-- \/access -->/g,
    (_, mode: string, content: string) => mode === access ? content : "",
  );
  const teachingContent = readTeachingContent(settings.contentDir);
  const sources: Record<string, AssetSource> = {
    ...STATIC,
    "/teaching-content.js": {
      body: Buffer.from("export default " + JSON.stringify(teachingContent) + ";\n"),
      type: "text/javascript; charset=utf-8",
    },
    "/board-maps.json": {
      body: Buffer.from(JSON.stringify(readBoardMaps(settings.contentDir))),
      type: "application/json; charset=utf-8",
    },
  };
  const assets = keptUntilEdited(publicDir, () => loadAssets(sources, OWN_SCRIPTS, renderPage));
  const assetFor = async (path: string) => (await assets.get()).get(path);
  const limiter = new GuessLimiter();
  // By student, and only of a family that was signed in: one entry each, gone with a restart.
  const spoken = new Map<string, GuessLimiter>();
  const family = hearing(settings.assemblyaiApiKey);
  // Wrong capture codes, counted apart from wrong access codes: neither locks the other out.
  const captureGuesses = new GuessLimiter();
  const clientName = clientNamer(settings);
  const recoveries = new RecoveryTickets(settings);

  // A family reports what the AI said (ai-report.ts): a signed-in guardian, from
  // the page's own origin, as a photo's code is asked for. Only the report's
  // fixed fields go on to the platform, with the guardian's own token, and the
  // platform says whether the session is that family's. Nothing of it is logged.
  async function aiReport(request: IncomingMessage, response: ServerResponse) {
    const token = guardianToken(request);
    if (!settings.platform || !token) return json(response, 401, { error: "not_signed_in" });
    const origin = request.headers.origin;
    if (!origin || !ownOrigin(origin, settings.publicUrl, request.headers.host)) {
      return json(response, 403, { error: "wrong_origin" });
    }
    if (request.headers["content-type"]?.split(";")[0] !== "application/json") {
      return json(response, 400, { error: "bad_request" });
    }
    let sent: Record<string, unknown>;
    try {
      sent = await readJson(request);
    } catch {
      return json(response, 400, { error: "bad_request" });
    }
    const report = reportOf(sent);
    if (!report) return json(response, 400, { error: "bad_request" });
    try {
      await platform(settings, `/v1/sessions/${report.sessionId}/reports`, report.body, token);
    } catch (error) {
      if (!(error instanceof PlatformError) || error.status >= 500) throw error;
      if (error.status === 401) return json(response, 401, { error: "not_signed_in" });
      // Reported as often as a session can be; or not the family's session, or no summary yet.
      return error.status === 429 ? json(response, 429, { error: "too_many_reports" }) : json(response, 404, { error: "not_reported" });
    }
    return json(response, 201, { reported: true });
  }

  async function lifecycle(path: string, request: IncomingMessage, response: ServerResponse) {
    const token = guardianToken(request);
    if (!settings.platform || !token) return json(response, 401, { error: "not_signed_in" });
    const ticket = recoveryTicket(request);
    const saved = recoveries.get(ticket, token);
    const clear = () => {
      response.setHeader("Set-Cookie", recoveryCookie("", settings.basePath));
    };
    if (!saved?.session.session_id) {
      response.setHeader("Set-Cookie", recoveryCookie("", settings.basePath));
      return json(response, 200, { available: false });
    }
    let body: Record<string, unknown> = {};
    if (request.method === "POST") {
      // The same rule as a billing write (payments.ts). A request that names no
      // origin still needs the sign-in cookie, which no other site's request carries.
      const origin = request.headers.origin;
      if (origin && !ownOrigin(origin, settings.publicUrl, request.headers.host)) {
        return json(response, 403, { error: "wrong_origin" });
      }
      if (request.headers["content-type"]?.split(";")[0] !== "application/json") {
        return json(response, 400, { error: "bad_request" });
      }
      try { body = await readJson(request); } catch { return json(response, 400, { error: "bad_request" }); }
      if (body.session_id !== saved.session.session_id) {
        return json(response, 409, { error: "session_changed" });
      }
    }
    const endpoint = `/v1/sessions/${saved.session.session_id}`;
    let state: { status: string; end_reason: string | null; remaining_seconds: number; can_resume: boolean; language: string };
    try {
      state = await platform(settings, endpoint, undefined, token) as typeof state;
    } catch (error) {
      if (error instanceof PlatformError && [401, 403, 404].includes(error.status)) {
        clear();
        return json(response, error.status === 401 ? 401 : 200, { available: false });
      }
      throw error;
    }
    if (path === "/api/session/end") {
      // A session its tutor never started (the platform still has it "created")
      // has nothing to flush: it closes at once, so a family whose tutor did not
      // arrive can try again (the platform gives the day's session back).
      const started = state.status !== "created";
      // Let the tutor flush its final turns and usage before the platform closes.
      // If room teardown or agent cleanup fails, the authorized stop still wins.
      const removed = await rooms.deleteRoom(saved.session.room).then(() => true, () => false);
      if (removed && started) {
        for (let attempt = 0; attempt < 20; attempt++) {
          const current = await platform(settings, endpoint, undefined, token) as typeof state;
          if (current.status === "ended") break;
          await delay(250);
        }
      }
      await platform(settings, `${endpoint}/end`, {}, token);
      // No photo from a phone outlives the session it was for.
      captures.end(saved.session.session_id);
      clear();
      return json(response, 200, { ended: true });
    }
    const unavailable = {
      available: false, session_id: saved.session.session_id,
      end_reason: state.end_reason, language: state.language,
    };
    const remaining = Math.min(state.remaining_seconds, Math.floor((saved.expires - Date.now()) / 1000));
    if (state.status !== "active" || !state.can_resume || remaining <= 0) return json(response, 200, unavailable);
    let participants: Awaited<ReturnType<RoomServiceClient["listParticipants"]>>;
    try { participants = await rooms.listParticipants(saved.session.room); }
    catch (error) {
      if ((error as { code?: string }).code === "not_found") participants = [];
      else return json(response, 503, { error: "recovery_unavailable" });
    }
    // ParticipantInfo.Kind.AGENT is 4 in LiveKit's protocol.
    if (!participants.some((participant) => participant.kind === 4)) {
      return json(response, 200, unavailable);
    }
    if (path !== "/api/session/resume") {
      return json(response, 200, { available: true, session_id: saved.session.session_id, student_id: saved.student, remaining_seconds: remaining });
    }
    if (body.student_id !== saved.student) return json(response, 409, { error: "session_changed" });
    // Another tab still owns the participant. Wait for its departure before resuming.
    if (participants.some((participant) => participant.kind !== 4)) {
      return json(response, 409, { error: "session_active" });
    }
    const seconds = Math.min(remaining, Math.floor((saved.expires - Date.now()) / 1000));
    if (seconds <= 0) return json(response, 200, unavailable);
    const resumed = await resumeToken(settings, saved, seconds);
    return json(response, 200, { ...saved.session, token: resumed, expiresInSeconds: seconds });
  }

  const send = (response: ServerResponse, status: number, type: string, body: string | Buffer) => {
    response.writeHead(status, { ...headers, "Content-Type": type });
    response.end(body);
  };
  const json = (response: ServerResponse, status: number, body: unknown) =>
    send(response, status, "application/json; charset=utf-8", JSON.stringify(body));

  // Who is signed in, for the page: never the token, only what it shows.
  async function whoIsHere(
    request: IncomingMessage,
    response: ServerResponse,
    entered?: { token: string; cookies: string[] },
  ) {
    const extra = entered ? { "Set-Cookie": entered.cookies } : {};
    const reply = (body: unknown, more: Record<string, string> = {}) => {
      response.writeHead(200, { ...headers, ...extra, ...more, "Content-Type": "application/json; charset=utf-8" });
      response.end(JSON.stringify(body));
    };
    if (!settings.platform) return reply({ google_client_id: null, providers: [], signed_in: false });
    const token = entered?.token ?? guardianToken(request);
    const ids = await signInProviders(settings);
    const clientId = ids.google;
    // The others come back to this page, so they need its public address.
    const providers: string[] = settings.publicUrl ? CODE_PROVIDERS.filter((provider) => ids[provider]) : [];
    if (ids.email) providers.push("email");
    // Signed out, the page also learns whether a new family would wait for the team: it then offers no free
    // session (web/src/screens/Entry/opened.ts). Said only when it is so.
    const closed = ids.closedBeta ? { closed_beta: true } : {};
    const signedOut = { google_client_id: clientId, providers, ...closed, signed_in: false };
    if (!token) return reply(signedOut);
    try {
      const who = await account(settings, token);
      const students = await readStudents(settings, token, who.students);
      const plan = await readPlan(settings, token);
      return reply({
        google_client_id: clientId,
        providers,
        signed_in: true,
        name: who.name,
        students,
        subjects: who.subjects,
        // The methods a student's school may teach with, where the platform has any.
        ...(who.schoolMethods.length ? { school_methods: who.schoolMethods } : {}),
        // Whether they are written to on a day of class, where the platform keeps class days.
        ...(who.classReminders === undefined ? {} : { class_reminders: who.classReminders }),
        ...(who.webPushKey === undefined ? {} : { web_push_key: who.webPushKey }),
        plan: plan.standing,
        team: plan.team,
      });
    } catch (error) {
      if (!(error instanceof PlatformError)) throw error;
      // A session the platform no longer knows: the page starts over signed out.
      return reply(signedOut, { "Set-Cookie": signedOutCookie(settings.basePath) });
    }
  }

  // Signed in, the link a family came from has done its work: it goes.
  const enteredCookies = (token: string, days: number, source: string | null) => [
    signedInCookie(token, settings.basePath, days),
    ...(source ? [clearedSourceCookie(settings.basePath)] : []),
  ];

  async function signedIn(path: string, request: IncomingMessage, response: ServerResponse) {
    if (!settings.platform) return json(response, 404, { error: "not_found" });
    let body: Record<string, unknown>;
    try {
      const limit = path === "/api/signin" ? MAX_SIGN_IN_BYTES
        : path === "/api/student/words" ? MAX_WORDS_BYTES
        : path.startsWith("/api/student") ? MAX_PROFILE_BYTES : MAX_BODY_BYTES;
      body = await readJson(request, limit);
    } catch {
      return json(response, 400, { error: "bad_request" });
    }
    // The language the page shows, or the student's for a session: Spanish for none or one it does not have.
    const language = LANGUAGES.find((known) => known === body.language) ?? ("es" as Language);
    if (path === "/api/signin") {
      if (typeof body.credential !== "string" || !body.credential) {
        return json(response, 400, { error: "bad_request" });
      }
      const source = sourceOf(request);
      let entered;
      try {
        entered = await signIn(settings, body.credential, language, source);
      } catch (error) {
        if (error instanceof PlatformError && error.status < 500) {
          return json(response, 403, { error: "sign_in_refused" });
        }
        throw error;
      }
      return whoIsHere(request, response, {
        token: entered.token,
        cookies: enteredCookies(entered.token, entered.days, source),
      });
    }
    if (path === "/api/signin/email/start") {
      const email = typeof body.email === "string" ? body.email.trim() : "";
      if (!EMAIL.test(email) || email.length > 254) return json(response, 400, { error: "bad_email" });
      try {
        await emailCode(settings, email, language, clientName(request));
      } catch (error) {
        // The client has had its hour's codes, whatever addresses it wrote: the
        // platform counts them by the name sent with the request. Said as the
        // edge says its own limit, which the page has words for.
        if (error instanceof PlatformError && error.status === 429) return json(response, 429, { error: "too_many_attempts" });
        if (error instanceof PlatformError && error.status < 500) return json(response, 400, { error: "bad_email" });
        throw error;
      }
      return json(response, 200, { sent: true });
    }
    if (path === "/api/signin/email/verify") {
      const email = typeof body.email === "string" ? body.email.trim() : "";
      const code = typeof body.code === "string" ? body.code.trim() : "";
      const name = typeof body.name === "string" && body.name.trim() ? body.name.trim().slice(0, 120) : null;
      if (!EMAIL.test(email) || !/^\d{6}$/.test(code)) return json(response, 400, { error: "bad_request" });
      const source = sourceOf(request);
      let entered;
      try {
        entered = await signInWithEmail(settings, email, code, language, name, source);
      } catch (error) {
        if (!(error instanceof PlatformError) || error.status >= 500) throw error;
        // A platform from before 16 Dec 2026 needs a name for a new address (FIGMA.md D2); a wrong or used code is refused.
        if (error.status === 400 && error.message.includes("name")) return json(response, 400, { error: "name_needed" });
        return json(response, 403, { error: "wrong_code" });
      }
      return whoIsHere(request, response, {
        token: entered.token,
        cookies: enteredCookies(entered.token, entered.days, source),
      });
    }
    const token = guardianToken(request);
    if (path === "/api/signout") {
      if (token) await signOut(settings, token).catch(() => undefined);
      response.writeHead(200, {
        ...headers,
        "Set-Cookie": [signedOutCookie(settings.basePath), recoveryCookie("", settings.basePath)],
        "Content-Type": "application/json; charset=utf-8",
      });
      return response.end(JSON.stringify({ signed_in: false }));
    }
    if (!token) return json(response, 401, { error: "not_signed_in" });
    if (path === "/api/student") {
      const profile = profileFrom(body);
      const locale = consentLocaleFrom(body.consent_locale);
      // Nothing is created without the guardian's explicit yes on the page.
      if (!profile || locale === null || body.consent !== true) return json(response, 400, { error: "bad_request" });
      const choice = body.statistics === undefined ? undefined : statisticsFrom(body.statistics);
      if (choice === null || choice?.granted === false) return json(response, 400, { error: "bad_request" });
      const improve = body.improvement === undefined ? undefined : improvementFrom(body.improvement);
      if (improve === null || improve?.granted === false) return json(response, 400, { error: "bad_request" });
      const who = await account(settings, token);
      try {
        return json(response, 201, await createStudent(settings, token, who.familyId, profile, locale, choice, improve));
      } catch (error) {
        const refused = nameAnswer(error);
        if (refused) return json(response, 422, { error: refused });
        throw error;
      }
    }
    if (path === "/api/account/erase") {
      // The address is typed again on the page; the platform checks it is theirs.
      if (typeof body.email !== "string" || !body.email.trim() || body.email.length > 320) {
        return json(response, 400, { error: "bad_request" });
      }
      try {
        await eraseAccount(settings, token, body.email.trim());
      } catch (error) {
        if (error instanceof PlatformError && error.status === 400) {
          return json(response, 400, { error: "wrong_email" });
        }
        throw error;
      }
      response.writeHead(200, {
        ...headers,
        "Set-Cookie": [signedOutCookie(settings.basePath), recoveryCookie("", settings.basePath)],
        "Content-Type": "application/json; charset=utf-8",
      });
      return response.end(JSON.stringify({ signed_in: false, erased: true }));
    }
    if (path === "/api/account/browser") {
      const { endpoint, on } = body;
      if (typeof endpoint !== "string" || !endpoint || typeof on !== "boolean") return json(response, 400, { error: "bad_request" });
      return json(response, 200, await tellBrowser(settings, token, endpoint, on));
    }
    // Everything below is about one student of the guardian's family.
    const id = body.student_id;
    if (typeof id !== "string" || !ID.test(id)) return json(response, 400, { error: "bad_request" });
    try {
      if (path === "/api/student/read") return json(response, 200, await readStudent(settings, token, id));
      if (path === "/api/student/statistics") {
        const choice = body.statistics === undefined ? undefined : statisticsFrom(body.statistics);
        if (choice === null) return json(response, 400, { error: "bad_request" });
        return json(response, 200, await statistics(settings, token, id, choice));
      }
      if (path === "/api/student/improvement") {
        const choice = body.improvement === undefined ? undefined : improvementFrom(body.improvement);
        if (choice === null) return json(response, 400, { error: "bad_request" });
        return json(response, 200, await improvement(settings, token, id, choice));
      }
      if (path === "/api/student/save") {
        const profile = body.scope === "preferences" ? preferencesFrom(body) : profileFrom(body);
        if (!profile) return json(response, 400, { error: "bad_request" });
        return json(response, 200, await saveStudent(settings, token, id, profile));
      }
      // What the family tells Aule: read without answers in the body, kept with the three of them.
      if (path === "/api/student/words") {
        if (body.about === undefined) {
          const [words, voice] = await Promise.all([readWords(settings, token, id), family.hears()]);
          return json(response, 200, { ...words, voice });
        }
        const words = wordsFrom(body);
        if (!words) return json(response, 400, { error: "bad_request" });
        return json(response, 200, { ...(await saveWords(settings, token, id, words)), voice: await family.hears() });
      }
      if (path === "/api/student/hear") {
        if (!settings.assemblyaiApiKey) return json(response, 404, { error: "not_found" });
        // Only for a student of the family's own: the platform refuses anyone else here.
        await readWords(settings, token, id);
        const asked = spoken.get(id) ?? new GuessLimiter(SPEECH_AN_HOUR, 3_600_000);
        spoken.set(id, asked);
        if (asked.blocked()) return json(response, 429, { error: "too_many_attempts" });
        asked.recordFailure();
        try {
          return json(response, 200, { token: await speechPass(settings.assemblyaiApiKey) });
        } catch {
          family.refused();
          return json(response, 502, { error: "speech" });
        }
      }
      if (path === "/api/student/known") return json(response, 200, await known(settings, token, id, body.scope === "summaries"));
      // The tutor's mascot the student chose on A05, for their next session to offer first.
      if (path === "/api/student/mascot") {
        const mascot = MASCOTS.find((one) => one === body.mascot);
        if (!mascot) return json(response, 400, { error: "bad_request" });
        return json(response, 200, await chooseMascot(settings, token, id, mascot));
      }
      if (path === "/api/student/memories") {
        if (body.before !== undefined && (typeof body.before !== "string" || body.before.length > 100)) {
          return json(response, 400, { error: "bad_request" });
        }
        return json(response, 200, await memoryPage(settings, token, id, body.before));
      }
      // The student's latest sessions as facts, for the home (never what was said).
      if (path === "/api/student/sessions") return json(response, 200, await latestSessions(settings, token, id));
      // The days the student has class (class-plan.ts), and that they signed them: the date, never the drawing.
      if (path === "/api/student/days") {
        const choice = choiceFrom(body);
        const { reminders } = body;
        if (!choice || (reminders !== undefined && typeof reminders !== "boolean")) return json(response, 400, { error: "bad_request" });
        return json(response, 200, await savePlan(settings, token, id, choice, reminders));
      }
      if (path === "/api/student/days/sign") return json(response, 200, await signPlan(settings, token, id));
      if (path === "/api/student/exam") return json(response, 200, await readExam(settings, token, id));
      if (path === "/api/student/exam/start") return json(response, 200, await startExam(settings, token, id));
      if (path === "/api/student/exam/answer" || path === "/api/student/exam/finish" || path === "/api/student/exam/audio") {
        const exam = body.exam_id;
        if (typeof exam !== "string" || !ID.test(exam)) return json(response, 400, { error: "bad_request" });
        if (path === "/api/student/exam/finish") return json(response, 200, await finishExam(settings, token, exam));
        const question = questionFrom(body.question);
        // A question read aloud: the platform's recording, for the sheet's own guardian and no one else.
        if (path === "/api/student/exam/audio") {
          if (question === null) return json(response, 400, { error: "bad_request" });
          return send(response, 200, RECORDING_TYPE, await examRecording(settings, token, exam, question));
        }
        const reply = replyFrom(body.reply);
        if (question === null || !reply) return json(response, 400, { error: "bad_request" });
        return json(response, 200, await answerExam(settings, token, exam, question, reply, body.shown_ms));
      }
      if (path === "/api/student/forget") {
        if (typeof body.memory_id !== "string" || !ID.test(body.memory_id)) {
          return json(response, 400, { error: "bad_request" });
        }
        await forget(settings, token, id, body.memory_id);
        return json(response, 200, { forgotten: body.memory_id });
      }
      if (path === "/api/student/rapport") {
        if (typeof body.forget !== "boolean") return json(response, 400, { error: "bad_request" });
        await restartRapport(settings, token, id, body.forget);
        return json(response, 200, { ready: true });
      }
      if (path === "/api/student/remove") {
        await removeStudent(settings, token, id);
        return json(response, 200, { removed: id });
      }
    } catch (error) {
      if (unknownHere(error)) return json(response, 404, { error: "not_found" });
      if (path.startsWith("/api/student/exam") && error instanceof PlatformError) {
        // An answer the platform cannot read, or a sheet that is not where the page has it.
        if (error.status === 400) return json(response, 422, { error: "unreadable" });
        if (error.status === 409) return json(response, 409, { error: "exam_moved" });
        if (error.status === 503) return json(response, 503, { error: "exam_unavailable" });
      }
      // The days were removed from another screen: there is nothing left to sign.
      if (path === "/api/student/days/sign" && error instanceof PlatformError && error.status === 409) {
        return json(response, 409, { error: "no_days" });
      }
      if (path === "/api/student/rapport" && error instanceof PlatformError) {
        if (error.code === "session_open") return json(response, 409, { error: "session_active" });
        if (error.status === 409) return json(response, 409, { error: "review_pending" });
        if (error.status === 400) return json(response, 400, { error: "rapport_profile" });
        if (error.status === 503) return json(response, 503, { error: "rapport_unavailable" });
      }
      const refused = nameAnswer(error);
      if (refused) return json(response, 422, { error: refused });
      throw error;
    }
    // "/api/session" for a signed-in guardian.
    const objective = objectiveFrom(body.objective);
    if (objective === null) return json(response, 400, { error: "bad_request" });
    const practicing = body.practice !== undefined;
    if (practicing && (body.language !== language || !matchesPractice(teachingContent, body.practice, language, objective))) {
      return json(response, 400, { error: "bad_request" });
    }
    const experiment = EXPERIMENTS.find((id) => id === body.experiment);
    if (body.experiment !== undefined && (!experiment || objective || practicing || language !== "es")) {
      return json(response, 400, { error: "bad_request" });
    }
    // A question of the student's diagnosis to go over, in place of anything else.
    const asked = body.exam_question as { exam?: unknown; question?: unknown } | null | undefined;
    const number = questionFrom(asked?.question);
    const examQuestion = typeof asked?.exam === "string" && ID.test(asked.exam) && number !== null
      ? { exam: asked.exam, question: number } : undefined;
    if (asked !== undefined && (!examQuestion || objective || practicing || experiment)) {
      return json(response, 400, { error: "bad_request" });
    }
    try {
      const previous = recoveryTicket(request);
      const saved = recoveries.get(previous, token);
      if (saved?.session.session_id) {
        const state = await platform(settings, `/v1/sessions/${saved.session.session_id}`, undefined, token) as { status: string; remaining_seconds: number };
        if (state.status !== "ended" && state.remaining_seconds > 0) {
          return json(response, 409, { error: "session_active" });
        }
      }
      if (practicing && (await readStudent(settings, token, id)).language !== language) {
        return json(response, 400, { error: "bad_request" });
      }
      const speech = sessionSpeech(language, request.headers["x-aule-speech-locale"], body.tutor_mascot);
      const started = await startSession(settings, token, id, speech, objective, practicing, experiment, examQuestion);
      const ticket = recoveries.remember(token, id, started);
      response.setHeader("Set-Cookie", recoveryCookie(ticket, settings.basePath, started.expiresInSeconds + STATUS_GRACE_SECONDS));
      return json(response, 200, started);
    } catch (error) {
      // The family has no session left now, by its plan or its day; the platform says which limit.
      if (error instanceof PlatformError && error.status === 402) {
        return json(response, 402, { error: "plan_limit", reason: error.message });
      }
      // The student already has a session, which this browser does not hold (another
      // device's, or one just left).
      if (error instanceof PlatformError && error.status === 409 && error.code === "session_open") {
        return json(response, 409, { error: "session_elsewhere" });
      }
      // Every place is taken: nothing was opened, and the page is told how long
      // to wait before the same request can be sent again.
      if (error instanceof PlatformError && error.status === 503 && error.code === "service_full") {
        response.writeHead(503, {
          ...headers,
          "Retry-After": String(error.retryAfter ?? FULL_RETRY_SECONDS),
          "Content-Type": "application/json; charset=utf-8",
        });
        return response.end(JSON.stringify({ error: "service_full" }));
      }
      if (unknownHere(error)) return json(response, 404, { error: "not_found" });
      throw error;
    }
  }

  // A session the engine runs: where it stands, and an answer written on the
  // page. A signed-in guardian asks with their own session; the team, with the
  // access code. The platform decides whose session it is.
  async function engine(path: string, request: IncomingMessage, response: ServerResponse) {
    if (!settings.platform) return json(response, 404, { error: "not_found" });
    let body: Record<string, unknown>;
    try {
      body = await readJson(request);
    } catch {
      return json(response, 400, { error: "bad_request" });
    }
    const token = guardianToken(request) ?? undefined;
    if (!token) {
      if (limiter.blocked()) return json(response, 429, { error: "too_many_attempts" });
      if (typeof body.code !== "string" || !sameCode(body.code, settings.accessCode)) {
        limiter.recordFailure();
        return json(response, 401, { error: "wrong_code" });
      }
    }
    const id = body.session_id;
    if (typeof id !== "string" || !ID.test(id)) return json(response, 400, { error: "bad_request" });
    try {
      if (path === "/api/step") return json(response, 200, await step(settings, id, token));
      const written = typeof body.answer === "string" ? body.answer.trim() : "";
      const explanation = typeof body.explanation === "string" ? body.explanation.trim() : "";
      if (!written || written.length > MAX_ANSWER_CHARS || explanation.length > MAX_EXPLANATION_CHARS) {
        return json(response, 400, { error: "bad_request" });
      }
      const sent = explanation ? { answer: written, explanation } : { answer: written };
      return json(response, 200, await answer(settings, id, sent, token));
    } catch (error) {
      // Not the engine's session, or it is over: the page stops asking.
      if (error instanceof PlatformError && [403, 404, 409].includes(error.status)) {
        return json(response, 409, { error: "no_step" });
      }
      throw error;
    }
  }

  // A phone has no sign-in. The server reads only the lifecycle of the session
  // it recorded when the guardian asked for a code. No part of the upload goes
  // to the platform. A failed check is a retry, never permission to keep a photo.
  async function captureActive(id: string): Promise<boolean | null> {
    try {
      return captureSeconds(await platform(settings, `/v1/sessions/${id}`)) > 0;
    } catch (error) {
      return unknownHere(error) ? false : null;
    }
  }

  // A photo of the homework taken with a phone (capture.ts). The screen's
  // requests carry the sign-in cookie; the phone's one carries the code, and
  // is answered with an empty 204 or an error's name: nothing of the session
  // or of the student. Every one comes from the page's own Origin.
  async function capture(path: string, request: IncomingMessage, response: ServerResponse) {
    // The address a code goes out in is the page's public one, never one read from a request.
    if (!settings.platform || !settings.publicUrl) return json(response, 404, { error: "not_found" });
    const origin = request.headers.origin;
    const own = origin !== undefined && ownOrigin(origin, settings.publicUrl, request.headers.host);
    const empty = () => {
      response.writeHead(204, headers);
      response.end();
    };
    if (path === "/api/capture/photo") {
      const refuse = (error: keyof typeof PHOTO_REFUSALS) => {
        // What is left of a photo that was not read goes with its connection.
        response.writeHead(PHOTO_REFUSALS[error], {
          ...headers,
          ...(error === "too_large" ? { Connection: "close" } : {}),
          "Content-Type": "application/json; charset=utf-8",
        });
        response.end(JSON.stringify({ error }));
      };
      if (captureGuesses.blocked()) return json(response, 429, { error: "too_many_attempts" });
      if (!own) return json(response, 403, { error: "wrong_origin" });
      const code = CAPTURE_BEARER.exec(request.headers.authorization ?? "")?.[1];
      const refused = code === undefined ? "wrong_code" : await captures.confirm(code, captureActive);
      // One answer for no code, one that never was, an expired one and a spent one.
      if (code === undefined || refused === "wrong_code") {
        captureGuesses.recordFailure();
        return refuse("wrong_code");
      }
      if (request.headers["content-type"] !== PHOTO_TYPE) return refuse("not_jpeg");
      if (refused) return refuse(refused);
      const read = await readBody(request, PHOTO_LIMITS);
      // The phone went away before its photo was in: there is no one to answer.
      if (read === "gone") return;
      if (read === "too large") return refuse("too_large");
      // The tutor or the family app could have ended the session during the upload.
      const problem = photoProblem(read.bytes)
        ?? await captures.confirm(code, captureActive)
        ?? captures.store(code, read.bytes);
      return problem ? refuse(problem) : empty();
    }
    const token = guardianToken(request);
    if (!token) return json(response, 401, { error: "not_signed_in" });
    if (!own) return json(response, 403, { error: "wrong_origin" });
    if (request.headers["content-type"]?.split(";")[0] !== "application/json") {
      return json(response, 400, { error: "bad_request" });
    }
    let body: Record<string, unknown>;
    try {
      body = await readJson(request);
    } catch {
      return json(response, 400, { error: "bad_request" });
    }
    const id = body.session_id;
    if (typeof id !== "string" || !CAPTURE_SESSION.test(id)) return json(response, 400, { error: "bad_request" });
    const owner = ownerOf(token);
    if (path === "/api/capture/revoke") {
      captures.revoke(id, owner);
      return empty();
    }
    const minting = path === "/api/capture";
    if (!minting) {
      const waiting = captures.waiting(id, owner);
      if (waiting === "gone") return json(response, 410, { error: "capture_gone" });
      if (waiting === "none") return empty();
    }
    // Before a code goes out, and before a photo does, the platform says
    // whether the session is this guardian's and still running, asked with
    // the guardian's own token. Another family's session and nobody's are one answer.
    let seconds: number;
    try {
      seconds = captureSeconds(await platform(settings, `/v1/sessions/${id}`, undefined, token));
    } catch (error) {
      if (!(error instanceof PlatformError) || ![401, 403, 404].includes(error.status)) throw error;
      captures.revoke(id, owner);
      return error.status === 401 ? json(response, 401, { error: "not_signed_in" }) : json(response, 404, { error: "not_found" });
    }
    if (!seconds) {
      // However the session ended, its code and the photo waiting with it go.
      captures.revoke(id, owner);
      return minting ? json(response, 409, { error: "session_over" }) : json(response, 410, { error: "capture_gone" });
    }
    if (minting) {
      const minted = captures.mint(id, owner, seconds);
      if (!minted) return json(response, 429, { error: "capture_limit" });
      // The code is the address's fragment, which a browser sends to no server.
      const answer: CaptureCode = { url: `${settings.publicUrl}${settings.basePath}/foto#${minted.code}`, expires_in: minted.seconds };
      return json(response, 200, answer);
    }
    const photo = captures.collect(id, owner);
    if (photo === "gone") return json(response, 410, { error: "capture_gone" });
    return photo === "none" ? empty() : send(response, 200, PHOTO_TYPE, photo);
  }

  async function session(path: string, request: IncomingMessage, response: ServerResponse) {
    if (limiter.blocked()) return json(response, 429, { error: "too_many_attempts" });
    let body: Record<string, unknown>;
    try {
      body = await readJson(request);
    } catch {
      return json(response, 400, { error: "bad_request" });
    }
    if (typeof body.code !== "string" || !sameCode(body.code, settings.accessCode)) {
      limiter.recordFailure();
      return json(response, 401, { error: "wrong_code" });
    }
    const language = LANGUAGES.find((known) => known === body.language) ?? ("es" as Language);
    // With a platform, the page may also ask what the supervisor is doing.
    if (path === "/api/supervisor") {
      if (!settings.platform || typeof body.session_id !== "string") {
        return json(response, 404, { error: "not_found" });
      }
      return json(response, 200, await supervisorView(settings, body.session_id));
    }
    const speech = sessionSpeech(language, request.headers["x-aule-speech-locale"], body.tutor_mascot);
    return json(response, 200, await createSession(settings, speech));
  }

  // GitHub, Meta and Apple: "start" sends the person there, "callback" is where
  // they come back with a code. Whatever goes wrong, they land on the page,
  // which says so; the code itself is never logged.
  async function codeSignIn(
    provider: CodeProvider,
    step: string,
    query: URLSearchParams,
    request: IncomingMessage,
    response: ServerResponse,
  ) {
    if (!settings.platform || !settings.publicUrl) return json(response, 404, { error: "not_found" });
    const redirectUri = `${settings.publicUrl}${settings.basePath}/api/signin/${provider}/callback`;
    if (step === "start") {
      if (request.method !== "GET") return json(response, 405, { error: "method_not_allowed" });
      const clientId = (await signInProviders(settings))[provider];
      if (!clientId) return json(response, 404, { error: "not_found" });
      const state = newState();
      response.writeHead(303, {
        ...headers,
        "Set-Cookie": stateCookie(provider, state, settings.basePath),
        Location: authorizeUrl(provider, clientId, redirectUri, state),
      });
      return response.end();
    }
    let answer: URLSearchParams;
    if (request.method === "GET") {
      answer = query;
    } else if (request.method === "POST" && provider === "apple") {
      try {
        answer = new URLSearchParams(await readText(request, MAX_FORM_BYTES));
      } catch {
        return json(response, 400, { error: "bad_request" });
      }
    } else {
      return json(response, 405, { error: "method_not_allowed" });
    }
    const back = (cookies: string[], outcome?: string) => {
      response.writeHead(303, {
        ...headers,
        "Set-Cookie": [...cookies, clearedStateCookie(settings.basePath)],
        Location: `${settings.basePath}/${outcome ? `?signin=${outcome}` : ""}`,
      });
      response.end();
    };
    const code = answer.get("code");
    if (!stateMatches(request, provider, answer.get("state") ?? "")) return back([], "failed");
    // Without a code the person said no at the provider, or it failed there.
    if (!code) return back([], answer.get("error") ? "cancelled" : "failed");
    try {
      const source = sourceOf(request);
      const entered = await signInWithCode(settings, provider, code, redirectUri, appleName(answer.get("user")), source);
      return back(enteredCookies(entered.token, entered.days, source));
    } catch (error) {
      if (!(error instanceof PlatformError)) throw error;
      console.error(`sign-in with ${provider} failed: ${error.message}`);
      return back([], "failed");
    }
  }

  const server = createServer((request, response) => {
    const url = addressOf(request.url ?? "/");
    // Refused, never thrown: here, outside handle()'s catch, a throw ends the process.
    if (!url) return json(response, 400, { error: "bad_request" });
    // Doubled slashes are folded, so "/" as the base path and a probe of
    // "//healthz" mean the same thing.
    const pathname = url.pathname.replace(/\/{2,}/g, "/");
    const reading = request.method === "GET" || request.method === "HEAD";
    const redirect = (status: number, location: string) => {
      response.writeHead(status, { ...headers, Location: location });
      response.end();
    };
    // The team's old panel, as bookmarked, with or without the base path or a
    // trailing slash: the team's console, with nothing from the request.
    const panel = `${settings.basePath}/admin`;
    if (reading && [panel, `${panel}/`, ...(settings.basePath ? ["/admin", "/admin/"] : [])].includes(pathname)) {
      return redirect(302, TEAM_CONSOLE);
    }
    // The family guide is an address people type and share: with a trailing
    // slash, or without the base path, it still reaches the page, and keeps
    // the query (a guide's ?src=).
    for (const page of TYPED_PAGES) {
      const target = `${settings.basePath}${page}`;
      if (reading && (pathname === `${target}/` || (settings.basePath && [page, `${page}/`].includes(pathname)))) {
        return redirect(308, target + url.search);
      }
    }
    const missing = () => {
      const wantsPage = (request.headers.accept ?? "").split(",").some((type) => type.trim().split(";")[0] === "text/html");
      const api = ["/api", `${settings.basePath}/api`].some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
      // Only a page visit comes home: missing API routes and files keep their error.
      if (reading && wantsPage && !api && !/\/[^/]*\.[^/]*$/.test(pathname)) {
        return redirect(302, `${settings.basePath}/`);
      }
      return json(response, 404, { error: "not_found" });
    };
    if (pathname === settings.basePath && settings.basePath) {
      return redirect(308, `${settings.basePath}/${url.search}`);
    }
    if (!pathname.startsWith(`${settings.basePath}/`)) {
      return missing();
    }
    const path = pathname.slice(settings.basePath.length);

    const handle = async () => {
      if (path === "/api/payments/webhook" || path === "/api/billing" || path.startsWith("/api/billing/")) {
        const answer = await paymentRequest(request, settings, path, url.searchParams);
        response.writeHead(answer.status, { ...headers, "Cache-Control": "no-store", "Content-Type": answer.type ?? "application/json" });
        return response.end(answer.body);
      }
      if (path === "/unsubscribe") return unsubscribe(request, response, settings, url);
      if (path === PHONE_PAGE) {
        if (!reading) return json(response, 405, { error: "method_not_allowed" });
        const page = await assetFor(PHONE_PAGE);
        if (!page) return json(response, 404, { error: "not_found" });
        response.writeHead(200, { ...PHONE_PAGE_HEADERS, "Content-Type": page.type });
        return response.end(page.body);
      }
      if (path.startsWith(APP_API)) {
        const answer = await forApp(request, path.slice(APP_API.length), url.searchParams);
        // Null: the app went away before its request was in.
        if (!answer) return;
        response.writeHead(answer.status, {
          ...headers,
          ...(answer.type ? { "Content-Type": answer.type } : {}),
          ...(answer.close ? { Connection: "close" } : {}),
        });
        return response.end(answer.body);
      }
      // Watchers read only the status; a person can read which build answers.
      if (path === "/healthz" && request.method === "GET") {
        return json(response, 200, { ok: true, version: VERSION, commit: settings.commit });
      }
      // The platform's build, for the footer beside the page's own (app.js showBuilds).
      if (path === "/api/version" && request.method === "GET") {
        let engine: string | null = null;
        if (settings.platform) {
          try {
            const answer = await fetch(`${settings.platform.url}/healthz`, { signal: AbortSignal.timeout(2000) });
            const body = (await answer.json()) as { commit?: unknown };
            if (typeof body.commit === "string" && /^[0-9a-f]{4,40}$/.test(body.commit)) engine = body.commit;
          } catch {
            engine = null;
          }
        }
        return json(response, 200, { web: settings.commit, engine });
      }
      if (path === "/api/account" && request.method === "GET") return whoIsHere(request, response);
      if (["/api/session/recovery", "/api/session/resume", "/api/session/end"].includes(path)) {
        const expected = path === "/api/session/recovery" ? "GET" : "POST";
        if (request.method !== expected) return json(response, 405, { error: "method_not_allowed" });
        return lifecycle(path, request, response);
      }
      const signingIn = SIGN_IN_PATH.exec(path);
      if (signingIn) return codeSignIn(signingIn[1] as CodeProvider, signingIn[2]!, url.searchParams, request, response);
      if (
        path === "/api/signin" ||
        path === "/api/signin/email/start" ||
        path === "/api/signin/email/verify" ||
        path === "/api/signout" ||
        path === "/api/student" ||
        path === "/api/student/read" ||
        path === "/api/student/statistics" ||
        path === "/api/student/improvement" ||
        path === "/api/student/save" ||
        path === "/api/student/words" ||
        path === "/api/student/hear" ||
        path === "/api/student/known" ||
        path === "/api/student/mascot" ||
        path === "/api/student/memories" ||
        path === "/api/student/sessions" ||
        path === "/api/student/days" ||
        path === "/api/student/days/sign" ||
        path === "/api/student/exam" ||
        path === "/api/student/exam/start" ||
        path === "/api/student/exam/answer" ||
        path === "/api/student/exam/finish" ||
        path === "/api/student/exam/audio" ||
        path === "/api/student/forget" ||
        path === "/api/student/remove" ||
        path === "/api/student/rapport" ||
        path === "/api/account/browser" ||
        path === "/api/account/erase"
      ) {
        if (request.method !== "POST") return json(response, 405, { error: "method_not_allowed" });
        return signedIn(path, request, response);
      }
      if (path === "/api/step" || path === "/api/answer") {
        if (request.method !== "POST") return json(response, 405, { error: "method_not_allowed" });
        return engine(path, request, response);
      }
      if (CAPTURE_PATHS.has(path)) {
        if (request.method !== "POST") return json(response, 405, { error: "method_not_allowed" });
        return capture(path, request, response);
      }
      if (path === "/api/ai-report") {
        if (request.method !== "POST") return json(response, 405, { error: "method_not_allowed" });
        return aiReport(request, response);
      }
      if (path === "/api/session/report" && request.method === "POST") {
        // Whether the tutor's voice plays, and in which browser (app.js reportVoice):
        // plain words checked before they are logged, and nothing else kept.
        let note = "";
        for await (const chunk of request) {
          note += chunk;
          if (note.length > 200) break;
        }
        if (/^[\w .;:/-]{1,120}$/.test(note)) console.log(`session report: ${note}`);
        response.writeHead(204, headers);
        return response.end();
      }
      if (path === "/api/session" && request.method === "POST") {
        // The browser a session starts in, as the page sums it up (app.js
        // browserNote): engine, system, versions and home-screen app or tab.
        // Nothing about the person; it tells why a voice stays silent somewhere.
        const browser = request.headers["x-aule-browser"];
        if (typeof browser === "string" && /^[\w .;:/-]{1,120}$/.test(browser)) console.log(`session from: ${browser}`);
      }
      if (path === "/api/session" || path === "/api/supervisor") {
        if (request.method !== "POST") return json(response, 405, { error: "method_not_allowed" });
        // Signed in, a session is for one of the family's students; the access
        // code stays as the team's way in, and the only way to the supervisor.
        if (path === "/api/session" && guardianToken(request)) return signedIn(path, request, response);
        return session(path, request, response);
      }
      // Shared links need their card and manifest before a browser runs the language picker.
      const entry = path === "/" || SESSION_PAGE.test(path);
      const entryPage = entry && languageNamed(url.searchParams.get("lang")) === "en" ? "/?lang=en" : "/";
      const asset = reading ? await assetFor(entry ? entryPage : path) : undefined;
      if (asset) {
        // A fingerprinted address is kept for a year and any other file is
        // checked against its ETag on every load. A page is never kept, so it
        // has nothing to be checked against.
        const cache = cacheFor(asset, url.searchParams.get("v"));
        const etag = cache === "no-store" ? undefined : `"${asset.hash}"`;
        // A family who has not signed in keeps the link it came from; a code
        // that is not a short lower-case one is ignored.
        const source = LINKED_PAGES.has(path) && !guardianToken(request) ? sourceCode(url.searchParams.get("src")) : null;
        // A page the family app opened (?app=android or ios) is kept as one for a
        // day, and shows nothing of paying on the web (from-app.ts).
        const page = asset.type.startsWith("text/html");
        const opened = page ? appNamed(url.searchParams.get("app")) : null;
        const inApp = page && (opened ?? appOf(request)) !== null;
        const cookies = [
          ...(source ? [sourceCookie(source, settings.basePath)] : []),
          ...(opened ? [appCookie(opened, settings.basePath)] : []),
        ];
        const sent = {
          ...headers,
          "Cache-Control": cache,
          ...(etag ? { ETag: etag } : {}),
          ...(cookies.length ? { "Set-Cookie": cookies } : {}),
        };
        if (etag && stillFresh(request.headers["if-none-match"], etag)) {
          response.writeHead(304, sent);
          return response.end();
        }
        response.writeHead(200, { ...sent, "Content-Type": asset.type });
        return response.end(inApp ? withoutWebPayments(asset.body.toString("utf8")) : asset.body);
      }
      return missing();
    };
    handle().catch((error: unknown) => {
      if (error instanceof PlatformError && !response.headersSent) {
        // Where and how it failed; never the message, which could quote what the family sent, nor an id.
        console.error(`platform failed: ${path.split("/").slice(0, 3).join("/")} ${error.status} ${error.code ?? "-"}`);
        // Session pages use their own translated error codes. Leave provider diagnostics off this wire.
        if (path === "/api/session" || path.startsWith("/api/session/")) return json(response, 502, { error: "platform" });
        return json(response, 502, { error: "platform", message: error.message });
      }
      console.error("request failed:", error instanceof Error ? error.message : error);
      if (!response.headersSent) json(response, 500, { error: "internal" });
      else response.end();
    });
  });
  server.on("close", () => assets.close());
  return server;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let settings: Settings;
  try {
    settings = readSettings(process.env);
  } catch (error) {
    if (error instanceof ConfigError) {
      console.error(`aule-playground: ${error.message}`);
      process.exit(1);
    }
    throw error;
  }
  const server = createPlayground(settings);
  server.listen(settings.port, settings.host, () => {
    console.log(`aule-playground ${VERSION} (${settings.commit}) on http://${settings.host}:${settings.port}${settings.basePath}/`);
  });
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => server.close(() => process.exit(0)));
  }
}
