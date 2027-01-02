// The playground page: lets the child choose who keeps them company and check
// their microphone, on this device only (A05 Antes de empezar, in steps), asks
// the server for a room token, joins the room, and shows what the tutor is
// doing (SE01 Empezamos: «La sesión empezó.», or A16 Hola, soy Aule on a first
// run): Aule's face on a stage, which a drawing or the camera takes while it
// shows (D30, D31).

import { classDays } from "./screens/ClassDays/state.ts";
import { exam } from "./screens/Exam/state.ts";
import { farewell } from "./screens/Farewell/state.ts";
import { mountConversation } from "./screens/LiveSession/hydrate.tsx";
import { mountMascotChoices } from "./screens/DeviceLobby/hydrate.tsx";
import { mountSceneryControls } from "./components/Scenery/Scenery.tsx";
import { LobbyEntry, connectFromLobby } from "./lobby-entry.ts";
import { firstRun, foundAtLoad, hasStudied, openedSession, purposeAsked, sessionRequest } from "./home.ts";
import { addressFor, back, current, getAccount, go, goStep, leaveScreen, need, onAccount, onHide, onShow, onStep, readdress, sessionAddress } from "./screens.ts";
import { TOPIC as VISUAL_TOPIC, renderVisual, selectVisualPart } from "./visuals.ts";
import { loadMaps } from "./visuals/maps.ts";
import { mountControls } from "./visuals/tools.ts";
import { setupBoardFocus } from "./board-focus.ts";
import { setupBoardDock } from "./board-dock.ts";
import { BoardHistory } from "./board-history.ts";
import { clearBoardPrint, printBoardSteps } from "./board-print.ts";
import { Board } from "./board.ts";
import { changedDiagramParts, perimeterWidths } from "./board-scene.ts";
import { BOARD_RPC, registerBoard } from "./board-rpc.ts";
import { BoardAnswers, RPC as ANSWER_RPC, replyOf } from "./board-answer.ts";
import { REFRESH_LIMIT_MS, REFRESH_RPC, askForTheBoard } from "./board-refresh.ts";
import { TOPIC as CHOICES_TOPIC, boardOfferKey, choicesItem, choicesOf, exerciseChoices, keyOf, restores } from "./choices.ts";
import { hearRightAnswers } from "./right-answer.ts";
import { hearNotYet } from "./not-yet.ts";
import { cardNotices, hearNotices } from "./notices.ts";
import { setupCardInfo } from "./card-info.ts";
import { inBold } from "./emphasis.ts";
import { soundContext } from "./sound-context.ts";
import { notYet, rightSound } from "./answer-sounds.ts";
import { TutorGone } from "./tutor-gone.ts";
import { ReplyWatch } from "./reply-watch.ts";
import { playRecording, stopClip } from "./question-voice.ts";
import { SESSION_CLIPS, type SessionClip } from "./contracts/voice.ts";
import { setupHandoff, TEACHER } from "./teacher-handoff.ts";
import { browserFamily, followLink } from "./link-stats.ts";
import { seeYou } from "./class-days.ts";
import { GOOD_ENDINGS, farewellLines, farewellTitle } from "./farewell-words.ts";
import { endedMessage, languageOf, recoveryMessage, sessionClock } from "./session-messages.ts";
import { BAR_MOVES, BAR_STILL_MS, COACH_HOLD_MS, HINTS_MS, VOICE, WINDOW_MS, cameraProblem, heard, isTap, levelOf, micProblem, words } from "./first-steps.ts";
import { aule, customCharacters, unmarked } from "./characters/index.ts";
import { Faces } from "./faces.ts";
import { DEFAULT_MASCOT, MASCOTS, mascotOr, offeredMascot } from "./mascots.ts";
import { canDrawFaces, dress, leaveOut, pixelate } from "./pixels.ts";
import { count, onLanguage, t, wordsIn } from "./i18n.ts";
import { limitKey } from "./steps.ts";
import { hideWebOnly } from "./in-app.ts";
import { setupSessionTools } from "./session-tools.ts";
import { photoCanvas, setupHomeworkPhoto } from "./homework-photo.ts";
import { HOMEWORK_ATTRIBUTE, HOMEWORK_RPC, HOMEWORK_TOPIC } from "./contracts/homework.ts";
import { reportAnswers } from "./ai-report.ts";

import type { LocalVideoTrack, Participant, RemoteTrack, Room as SessionRoom, VideoCaptureOptions } from "livekit-client";
import type { WobnimoMascotElement } from "wobnimo/element";
import type { Session } from "./contracts/session.ts";
import type { SessionFacts } from "./contracts/student.ts";
import { call } from "./api.ts";
import type { Refreshed } from "./board-refresh.ts";
import type { BoardFrame, RenderOptions, Visual } from "./board-types.ts";
import type { Choices } from "./choices.ts";
import type { Note } from "./answer-sounds.ts";

declare const LivekitClient: typeof import("./session-client.ts");
type TextStreamHandler = Parameters<SessionRoom["registerTextStreamHandler"]>[1];
type TextReader = Parameters<TextStreamHandler>[0];
type RecoveryOffer = { session_id: string; student_id: string };
type ClosedSession = { available: false; session_id?: string; end_reason?: string | null; language?: string };
type RecoveryResponse = (RecoveryOffer & { available: true; end_reason?: never; language?: never }) | ClosedSession;
type SessionError = { error: string; reason?: string };
type EndOptions = { resumable?: boolean; restart?: boolean; language?: string };
type RouteStop = { name: string; detail?: string; state: string };
type ExerciseCard = {
  title?: string; statement?: string; visual?: Visual | null; mode?: string;
  asks_answer?: boolean; asks_explanation?: boolean; format_help?: string;
};
type EngineStep = { stage?: string; route?: RouteStop[]; card?: ExerciseCard | null; choices?: Choices | null; closed?: boolean };
type ChoiceControls = ReturnType<typeof choicesItem>;
type BoardQuestion = { current: boolean; key: string; offerKey: string; controls: ChoiceControls; card: HTMLElement };
type LobbyCheck = {
  levels: { at: number; level: number }[];
  since: number; voiceAt: number | null; movedAt: number | null; heard: boolean;
};
type Meter = ReturnType<typeof startMeter>;
type SynthOptions = {
  wave?: OscillatorType; loud?: number; spread?: number; open?: number;
  close?: number; q?: number; pan?: number; slide?: number; attack?: number; dry?: boolean;
};

const { Room, RoomEvent, Track, ParticipantKind, DisconnectReason, ConnectionState, createLocalVideoTrack } = LivekitClient;

// Opened from the family app: what only the web offers is not shown (in-app.js).
hideWebOnly();

// LiveKit names each RPC call and text stream with crypto.randomUUID, and the
// board its revisions; Safari has it only from 15.4. Where it is missing, a
// version 4 UUID is made from getRandomValues, as the browser's own would be.
if (typeof crypto.randomUUID !== "function") {
  crypto.randomUUID = () => {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  };
}

const TRANSCRIPTION_TOPIC = "lk.transcription";
const AGENT_STATE = "lk.agent.state";
// Set by the tutor when a turn lasts while a button is held, like on the
// device, instead of ending when the person goes quiet.
const TURNS = "aule.turns";
// Set by the tutor when it can be shown a piece of work on request. The camera
// is then for one picture at a time, not for watching.
const SHOW_WORK = "aule.show_work";
const PHOTO_TOPIC = "aule.photo";
// The picture is taken from the first frame after the request; the camera
// stays on a moment longer so the student sees what was shown.
const SHOWN_MS = 1500;
// How long the camera waits for «Listo» once «Mostrar mi tarea» turned it on.
const AIM_MS = 30_000;
// The camera is for showing work: the one facing the table when there are
// two, and sharp enough to read handwriting.
const CAMERA = { facingMode: "environment", resolution: { width: 1280, height: 720 } } satisfies VideoCaptureOptions;
// How long the microphone stays open after the button is let go, so the last
// syllable is not cut.
const TALK_TAIL_MS = 200;
// How long the page waits for the tutor before it says Aule did not arrive.
const TUTOR_WAIT_MS = 15_000;
// How long a new session waits for an attempt that is still closing (see retry-session),
// and after how long of that wait A05 says «Un momento…».
const ENDING_WAIT_MS = 8000;
const CLOSING_NOTE_MS = 300;

// The tutor's states that the line under Aule's face has words for, in the
// student's language (first-steps.js state_*); Aule not arriving is said in
// session-messages.js's.
const STATE_KEYS = ["waiting", "initializing", "listening", "thinking", "speaking", "left", "reconnecting"];

// Ways a session ends that nobody asked for.
const LOST = new Set([
  DisconnectReason.JOIN_FAILURE,
  DisconnectReason.SIGNAL_CLOSE,
  DisconnectReason.STATE_MISMATCH,
  DisconnectReason.CONNECTION_TIMEOUT,
  DisconnectReason.MEDIA_FAILURE,
]);

// How often the page asks where an engine-run session stands. The tutor's own
// words arrive by voice; this only keeps the strip and the card in step.
const STEP_POLL_MS = 3000;
// Typed messages go to the tutor on the topic LiveKit agents read.
const CHAT_TOPIC = "lk.chat";

// Why a session could not start, by the server's error, in the interface's
// language: the family's plan has none left now (the platform's reason, in the
// plan's own words: words/es.js `plan` limit_*), or the sign-in or the session
// changed meanwhile (`session`).
const PLAN_LIMITS = ["trial_used", "week_used", "trial_over", "day_used", "free_today_full", "month_hours_used", "beta_pending", "card_needed"];
const ERRORS: Record<string, string> = {
  not_signed_in: "common.session_closed",
  session_active: "session.session_active",
  session_elsewhere: "session.session_elsewhere",
  session_changed: "session.session_changed",
  recovery_unavailable: "session.recovery_unavailable",
};

function errorText(error: unknown, field: "name" | "message"): string | undefined {
  if (!error || typeof error !== "object") return undefined;
  const value: unknown = Reflect.get(error, field);
  return typeof value === "string" ? value : undefined;
}

/** The words for a session the server did not start; undefined for an error with none of its own. */
function startError(body: SessionError) {
  if (body.error === "plan_limit") return body.reason && PLAN_LIMITS.includes(body.reason) ? t(limitKey(body.reason)) : undefined;
  return Object.prototype.hasOwnProperty.call(ERRORS, body.error) ? t(ERRORS[body.error]) : undefined;
}

// These controls are mounted by the session and lobby page components.
function $(id: "mascot" | "entry-face" | "ended-face" | "check-face" | "sign-face" | `pet-${string}`): WobnimoMascotElement;
function $(id: "answer-send" | "board-live" | "board-next" | "board-prev" | "board-toggle" | "cam" | "cam-cancel" | "cam-send" | "join" | "lobby-next" | "lobby-talk" | "mic-activate" | "mic-retry" | "mic" | "restart" | "resume" | "talk" | "type-send" | "upload"): HTMLButtonElement;
function $(id: "answer-text" | "board-width" | "typed" | "upload-file"): HTMLInputElement;
function $(id: "explanation-text"): HTMLTextAreaElement;
function $(id: "board-width-value"): HTMLOutputElement;
function $(id: "camera"): HTMLVideoElement;
function $(id: "board-focus" | "end-confirm"): HTMLDialogElement;
function $(id: "board-speed"): HTMLSelectElement;
function $(id: string): HTMLElement;
function $(id: string): HTMLElement {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing session element #${id}`);
  return element;
}
const message = $("message");

// What the person chose before joining: the microphone starts on. A05 has no
// camera (D61): the session's own «Cámara» asks for it when the child does (D12).
const wanted = { mic: true };
// A05's microphone and its meter.
let preview: MediaStream | null = null;
let meter: Meter = null;

// Push-to-talk, when the tutor works that way.
let tutorIdentity: string | null = null;
// The tutor takes a picture when asked, so the camera is off between pictures.
let photos = false;
let showing = false;
// «Mostrar mi tarea» turned the camera on and the child is pointing it (D31):
// a track of this device only until «Listo» publishes it; «Cancelar», or AIM_MS
// with nothing, turns it off.
let aiming = false;
let aimTimer = 0;
let aimTrack: LocalVideoTrack | null = null;
// How long «La cámara se apagó.» stays once the wait for «Listo» is over.
let aimNoteTimer = 0;
// The camera «Listo» published, or is publishing, and the room it went to, until it is taken back.
let sent: { room: SessionRoom; track: LocalVideoTrack } | null = null;
// True once the tutor is in the session and has said how turns work. Until
// then the microphone stays closed: nobody is listening yet, and the page does
// not know whether it should be open at all.
let tutorReady = false;
let manualTurns = false;
let talking = false;
let connectionLost = false;
// Whether the tutor's voice reached this page in this session, for its report.
let tutorVoiceCame = false;
// Whether the tutor looks at a photo the child chose («Subir una foto»).
let uploads = false;
// The tutor said it looks at no picture (a first meeting, an experiment): no camera is offered.
let noPictures = false;
// The card of a session on a script, as its tutor sent it (keepCard).
let cardKept = "";
// Whether the tutor reads a photo of the homework into a sheet the student approves (D59,
// homework-photo.ts): then «Cámara» offers this device's camera or the family's phone.
let homeworkReady = false;
let turnGeneration = 0;
let talkStarted = Promise.resolve(false);
let closingTurn = false;
let teacherTimer = 0;
// Whether the tutor has come into this session at all; until it has, the clock
// does not show and the session's «Cámara» cannot be pressed.
let tutorCame = false;
// Whether Aule did not arrive in time (tutorMissing): the session says so until it does.
let tutorLate = false;
// A first run (home.js firstRun()): A16's words in the title, and the coach.
let firstSession = false;
// The standing notices Aule has said in this session (notices.ts): they are behind the card's (i), in
// place of the card's own introduction (D83, D84).
const notices = cardNotices();
// The stages of a guided first meeting, as the platform's step names them
// (apps/platform/src/engine/first/mod.rs, Phase): rapport, T1, the wait before
// the screening, the screening and its end. A meeting never says right or
// wrong, so once a step names one of them no answer sounds in the session.
const FIRST_MEETING = new Set(["rapport", "t1", "ready", "t2", "finished", "declined"]);
let firstMeeting = false;
// The right answers in a row the tutor told of in this session; a wrong one ends the run.
let answerStreak = 0;
// An attempt Aule did not arrive at, while the platform closes it.
let ending: Promise<void> = Promise.resolve();
// Until that close is done, or for ENDING_WAIT_MS at most: the platform starts no other
// session until then, and the closing one must not be offered to carry on.
const closing = () => Promise.race([ending, new Promise((resolve) => setTimeout(resolve, ENDING_WAIT_MS))]);

let room: SessionRoom | null = null;
// The session's audio link as this browser measures it, sent to the tutor (link-stats.js).
let link: ReturnType<typeof followLink> | null = null;
let clock: number | undefined;
let tutorTimer: number | undefined;
let stepTimer: number | undefined;
let stepOnCue: (() => void) | undefined;
// What the card last showed, so a poll that changes nothing leaves a
// half-written answer alone.
let cardShown = "";
// The platform's id for the session being shown, when there is one.
let sessionId: string | null = null;
// A session a reload left open, as api/session/recovery offers it; null when
// there is none, undefined while A05 asks.
let recoverable: RecoveryOffer | null | undefined = null;
// A pending or unavailable microphone still allows a typed session.
let mediaReady = false;
let joiningLobby = false;
const lobbyEntry = new LobbyEntry();
// The language a session's words are in: the student's, when the page has
// words in it, else Spanish, the page's own.
const sessionLanguage = () => languageOf(sessionRequest()?.language);
mountSceneryControls(sessionLanguage);
// The (i) of Aule's card, and the words about Aule behind it (card-info.ts, D84).
const cardInfo = setupCardInfo($, sessionLanguage);
// The tutor left the room while the session shows: the page asks the platform
// until it comes back or the session is closed (tutor-gone.js). Only the
// platform's word ends the page, so a tutor that drops for a moment does not.
const tutorGone = new TutorGone<RecoveryResponse>({
  ask: async () => {
    const id = sessionId;
    if (!id) return null;
    const response = await fetch("api/session/recovery");
    if (!response.ok) return null;
    const answer: RecoveryResponse = await response.json();
    // Another session is this sign-in's now, or this one ended for this page already.
    return answer.session_id === id && sessionId === id ? answer : null;
  },
  ended: (answer) => {
    if (!room || answer.session_id !== sessionId) return;
    const language = answer.language ?? sessionRequest()?.language;
    leave(endedMessage(answer.end_reason, language), recoveryText("ended", language), endedOptions(answer.end_reason, language));
    if (GOOD_ENDINGS.has(answer.end_reason)) void sayGoodbye(languageOf(language));
  },
});
// Nobody is left in silence: a turn after which Aule is not heard (reply-watch.ts).
const replies = new ReplyWatch({ silent: (times) => (times === 1 ? askToRepeat() : tutorSilent()) });
// Aule's recorded lines for it, fetched as the session starts: by then there may be no network.
let sessionClips: Record<SessionClip, Promise<ArrayBuffer | null>> | null = null;

function keepSessionClips() {
  const language = sessionLanguage();
  const kept = ({ file }: { file: string }) =>
    fetch(file).then((answer) => (answer.ok ? answer.arrayBuffer() : null)).catch(() => null);
  sessionClips = { again: kept(SESSION_CLIPS.again[language]), silent: kept(SESSION_CLIPS.silent[language]) };
}

function sayRecorded(key: SessionClip) {
  // A copy each time: decoding takes the bytes away.
  playRecording(async () => new Response((await sessionClips?.[key])?.slice(0) ?? null, { status: 200 }), () => undefined);
}

/** Aule was not heard after the student's turn: its recorded voice asks for it again, and it is their turn. */
function askToRepeat() {
  if (!room || handoff.active || connectionLost) return;
  report("no reply after a turn; asked again");
  sayRecorded("again");
  const line = item(SESSION_CLIPS.again[sessionLanguage()].text);
  line.dataset.who = "tutor";
  line.dataset.name = "Aule";
  $("transcript").append(line);
  followTranscript();
  setTutorState("listening");
}

/** Nor after the next one: Aule's card says so, and «Intentar otra vez» starts another session. */
function tutorSilent() {
  if (!room || handoff.active || connectionLost || tutorLate) return;
  report("no reply after two turns");
  sayRecorded("silent");
  tutorLate = true;
  setTutorState("missing");
  showIntro();
  writeWords($("retry-session"), "retry");
  $("retry-session").hidden = false;
}

/** Aule speaks: what the page was saying for it stops. */
function tutorHeard() {
  replies.heard();
  stopClip();
  if (!tutorLate || !tutorCame) return;
  tutorLate = false;
  hideKeepingFocus($("retry-session"), $("session-title"));
  showIntro();
}

// The words for how a session ends or goes on, in that language unless another is given.
const recoveryText = (key: string, language: string = sessionLanguage()) => recoveryMessage(key, language);

/**
 * Writes words of session-messages.js into an element and marks it with the
 * language they are in, so a screen reader reads English words in English on
 * a page that is otherwise Spanish (WCAG 3.1.2).
 */
function write(element: HTMLElement, text: string, language: string = sessionLanguage()) {
  element.textContent = text;
  element.lang = languageOf(language);
}

/** first-steps.js's words for `key`, in the session's language, written as write() does. */
function writeWords(element: HTMLElement, key: string) {
  const language = sessionLanguage();
  write(element, words(key, language), language);
}

// Check the fields the room and the clock need before starting either.
function joinable(session: Session) {
  return !!session && typeof session === "object" && !("error" in session)
    && typeof session.token === "string" && session.token.trim().length > 0
    && typeof session.serverUrl === "string" && /^wss?:\/\/\S+$/.test(session.serverUrl)
    && Number.isSafeInteger(session.expiresInSeconds) && session.expiresInSeconds > 0
    && (session.session_id === undefined || (typeof session.session_id === "string" && session.session_id.length > 0));
}

// Carrying on or closing a session; what went wrong is always one of the fixed
// messages, never the browser's or a server's own words.
type SessionActionBody = { session_id: string; student_id?: string };
function sessionAction(action: "end", body: SessionActionBody): Promise<ClosedSession | { ended: true }>;
function sessionAction(action: "resume", body: SessionActionBody): Promise<Session | ClosedSession>;
async function sessionAction(action: "end" | "resume", body: SessionActionBody): Promise<Session | ClosedSession | { ended: true }> {
  let response;
  let answer;
  try {
    response = await fetch(`api/session/${action}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    answer = await response.json() as Session | ClosedSession | { ended: true } | SessionError;
  } catch {
    throw new Error(recoveryText("failed"));
  }
  if (!answer || typeof answer !== "object") throw new Error(recoveryText("failed"));
  if ("error" in answer) throw new Error(recoveryText(typeof answer.error === "string" ? answer.error : "failed"));
  if (response.ok) {
    if ("available" in answer && answer.available === false && !("token" in answer)) return answer;
    if (action === "end" && "ended" in answer && answer.ended === true) return answer;
    if (action === "resume" && "token" in answer && answer.session_id === body.session_id && joinable(answer)) return answer;
  }
  throw new Error(recoveryText("failed"));
}

/**
 * A05, or its web-only state when this student's session is still open: on its
 * last step, «¿Seguimos donde nos quedamos?», what carrying on keeps, «Seguir
 * con la sesión» where «Empezar la sesión» was, and a link to start another.
 * Both titles are in the student's language.
 */
function showRecoverable(answer: RecoveryOffer | null | undefined) {
  recoverable = answer;
  const open = Boolean(answer);
  // A session left open is carried on from a last step of its own: A05 goes straight there.
  if (open && lobbyStep !== "ready") toLobbyReady();
  // The status line is never hidden, only empty, so it is in the accessibility
  // tree before its words arrive and a screen reader reads them as they come
  // (empty, style.css takes it out of the flow).
  write($("recovery-note"), open ? recoveryText("available") : "");
  showLobbyStep(lobbyStep);
  readdress();
}

async function offerRecovery() {
  const student = sessionRequest()?.student_id;
  const visit = lobbyShown;
  // A second visit may still be waiting for its first resume to settle. Keep
  // the action the student chose; resume itself rechecks the session on the server.
  // After a reload, the home has just found theirs open.
  const known = recoverable?.student_id === student ? recoverable : foundAtLoad(student);
  showRecoverable(known);
  // An answer for another student, or one that comes after A05 was left, is not shown.
  const stale = () => visit !== lobbyShown || student !== sessionRequest()?.student_id || room || joiningLobby || current() !== "a05";
  // An attempt Aule did not arrive at is not offered to carry on while it closes.
  await lobbyEntry.settled;
  await closing();
  if (stale()) return;
  try {
    const response = await fetch("api/session/recovery");
    if (!response.ok) throw new Error("unavailable");
    const answer: RecoveryResponse = await response.json();
    if (stale()) return;
    if (answer.available && answer.student_id === student) {
      // The title had the focus with the words it has without a session open:
      // it takes it again, so a screen reader names the state A05 is in now.
      const title = $("a05-title");
      const focused = document.activeElement === title;
      showRecoverable(answer);
      if (focused) {
        title.blur();
        title.focus({ preventScroll: true });
      }
      return;
    }
    showRecoverable(null);
  } catch {
    if (stale()) return;
    showRecoverable(known ?? null);
    write($("recovery-note"), recoveryText("check_failed"));
  }
}

/**
 * Each screen's address (FIGMA.md D41): a session's own while it shows, and
 * while A05 offers to carry it on; the session page's own everywhere else, the
 * end screen too. It stays as it is while A05 asks whether a session is open,
 * and while the home asks about the one the page was opened at.
 */
function screenAddress(screen: string | null) {
  if (screen === "session") return sessionAddress(sessionId);
  if (screen === "a05") return recoverable === undefined ? undefined : sessionAddress(recoverable?.session_id);
  if (screen === "home" && openedSession()) return undefined;
  // The family's students and its pages beside them: the address names the page (?page=billing), or none.
  if (screen === "home" || screen === "billing" || screen === "account" || screen === "schedule") return sessionAddress(null, screen);
  if (screen === "days") return sessionAddress(null, screen, classDays.get().student?.id);
  if (screen === "plan") return sessionAddress(null, screen, exam.get().student?.id);
  return sessionAddress(null);
}
addressFor(screenAddress);

// Why a session that was not ended here ended, or whether it can still go on.
// A session the platform did not start has nothing to ask about.
async function explainClose(id: string | null, connectionLost: boolean) {
  for (const delay of id ? [0, 500, 1500] : []) {
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    if (room) return;
    try {
      const response = await fetch("api/session/recovery");
      if (!response.ok) break;
      const answer: RecoveryResponse = await response.json();
      if (room) return;
      // Another session is this sign-in's now: this one's reason is not known here.
      if (answer.session_id && answer.session_id !== id) break;
      if (answer.available) return tellEnded(recoveryText("lost_title"), recoveryText("lost"), { resumable: true });
      if (answer.end_reason) {
        // In the session's language as the platform kept it: the title and the line alike.
        const language = answer.language ?? sessionRequest()?.language;
        if (GOOD_ENDINGS.has(answer.end_reason)) return void sayGoodbye(languageOf(language));
        return tellEnded(recoveryText("ended", language), endedMessage(answer.end_reason, language), endedOptions(answer.end_reason, language));
      }
    } catch { break; }
  }
  if (room) return;
  if (connectionLost) tellEnded(recoveryText("lost_title"), recoveryText("lost_unknown"));
  else tellEnded(recoveryText("ended"), endedMessage(null, sessionRequest()?.language));
}

// «Terminar», or the time is up: the platform is told, and the end screen says
// so. A session Aule never came to says that it does not count, and it does
// not: the platform counts only a session that started (plans.rs).
function finishSession(line?: string) {
  // Leaving forgets both.
  const id = sessionId;
  const came = tutorCame;
  leave(line ?? (came ? endedMessage("child_ended", sessionRequest()?.language) : recoveryText("no_tutor")));
  const closing = id ? sessionAction("end", { session_id: id }) : Promise.resolve();
  closing.catch(() => {
    if (!room) tellEnded(recoveryText("ended"), recoveryText("close_failed"));
  });
  if (came) void sayGoodbye(sessionLanguage(), closing);
}

/**
 * A session that ended well (farewell-words.ts): Aule's title and the student's next class (D95) at once, and
 * what they did once the platform has closed it. The end screen may be gone, or say something else, by then.
 */
async function sayGoodbye(language: string, closing: Promise<unknown> = Promise.resolve()) {
  const student = sessionRequest()?.student_id;
  const title = farewellTitle(language);
  const next = seeYou(getAccount().students?.find(({ id }) => id === student)?.classPlan, new Date(), language);
  const say = (line: string, practised = "") => {
    ended = { resumable: false, restart: false };
    farewell.set({ title, line: next || line, practised, done: true, language, onward: false, action: "" });
    return ended;
  };
  const mine = say("");
  let sessions: SessionFacts[] = [];
  try {
    await closing;
    if (student) sessions = (await call("api/student/sessions", { student_id: student })).sessions ?? [];
  } catch {
    // Without the facts, the plain line.
  }
  if (room || ended !== mine) return;
  const { line, practised } = farewellLines(sessions, language, Date.now());
  say(line, practised);
}

// `language`: given when the words are session-messages.js's, in the session's
// language. They go in a span marked with it, which leaves with them as soon as
// anything else writes the line (screens.js, students.js), so the mark never
// outlives its words.
function showMessage(text: string, tone = "error", language?: string) {
  // The adult's line under a camera's problem goes with the line it is under.
  writeWords($("session-help"), "");
  if (text && language) {
    const words = document.createElement("span");
    write(words, text, language);
    message.replaceChildren(words);
  } else {
    message.textContent = text;
  }
  message.hidden = !text;
  message.dataset.tone = tone;
  if (manualTurns) showCoach();
}

// For something that went wrong once and can be tried again: it does not stay
// on the screen for the rest of the session.
const PASSING_MS = 8000;
function showPassingMessage(text: string, language?: string, tone = "error", shown = PASSING_MS) {
  showMessage(text, tone, language);
  setTimeout(() => {
    if (message.textContent === text) showMessage("");
  }, shown);
}

/**
 * A camera the session could not use, by the browser's error: the child's line
 * on the message line and, under it in smaller type and not live, what an adult
 * can do (first-steps.js camera_*_help; none for a camera that is merely
 * missing), as A05 does for the microphone (D33). Both pass.
 */
function cameraTrouble(errorName?: string) {
  const key = cameraProblem(errorName);
  const language = sessionLanguage();
  showPassingMessage(words(key, language), language);
  writeWords($("session-help"), `${key}_help`);
}

/**
 * Hides a button that goes when what it offers is done. If it has the focus,
 * the screen's title takes it, so the keyboard's place is not lost to the page.
 */
function hideKeepingFocus(button: HTMLElement, title: HTMLElement) {
  if (button.hidden) return;
  if (document.activeElement === button) title.focus({ preventScroll: true });
  button.hidden = true;
}

// --- Aule's mouth moves while Aule's voice sounds ------------------------------
//
// The tutor says it is speaking for the whole of an answer, its pauses too. A
// meter on the voice that is being played tells when it really sounds, so the
// face talks then and rests in between. Like A05's meter it reads a level, in
// this browser only: nothing it hears is kept or sent. Until the meter has
// heard the voice once, the face talks for the whole of «speaking», as it does
// in a browser where the voice cannot be measured.

// The level a voice has, and how long the mouth keeps going after it: the gap
// in a word is not a pause.
const AULE_VOICE = 0.05;
const AULE_PAUSE_MS = 220;
let voiceMeter: Meter = null;
let voiceAt = -Infinity;
let voiceSounds = false;

/** Safari's engine on an iPhone or an iPad; an iPad also says it is a Mac, one with touch. */
function appleTouch() {
  return /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

/**
 * The browser in a few words, for the server's log when a session starts:
 * engine and version, system and version, and whether the page runs as a
 * home-screen app. Nothing about the person; it tells why a voice stays silent
 * on one device (2026-12-01, an iPad on iPadOS 15.8 used as a web app).
 */
function browserNote() {
  const agent = navigator.userAgent;
  const found = (pattern: RegExp) => agent.match(pattern)?.[1]?.replace(/_/g, ".") ?? "";
  const engine = /Firefox\//.test(agent)
    ? `Firefox ${found(/Firefox\/([\d.]+)/)}`
    : /Chrome\/|CriOS\//.test(agent)
      ? `Chrome ${found(/(?:Chrome|CriOS)\/([\d.]+)/)}`
      : `Safari ${found(/Version\/([\d.]+)/)}`;
  const system = appleTouch() ? `iOS ${found(/OS (\d+[_\d]*) like Mac/) || (beforeIOS16() ? "15 or older" : "16+")}` : /Android/.test(agent) ? `Android ${found(/Android ([\d.]+)/)}` : /Windows/.test(agent) ? "Windows" : /Mac OS X/.test(agent) ? "macOS" : "other";
  return `${engine}; ${system}; ${homeScreenApp() ? "app" : "tab"}`.replace(/[^\w .;:/-]/g, "").slice(0, 120);
}

// How long after the tutor's voice arrives the page says whether it plays.
const VOICE_REPORT_MS = 8000;

/**
 * Tells the server's log, once, whether the tutor's voice is playing a few
 * seconds after it arrived, with the browser (browserNote): «playing»,
 * «paused» or the browser holding sound back. Nothing of what is heard.
 */
function reportVoice(element: HTMLMediaElement, reportedRoom: SessionRoom) {
  setTimeout(() => {
    if (room !== reportedRoom) return;
    const state = element.paused ? "paused" : "playing";
    const playback = reportedRoom.canPlaybackAudio ? "allowed" : "blocked";
    report(`voice ${state}; playback ${playback}; sounds ${sounds?.state ?? "none"}`);
  }, VOICE_REPORT_MS);
}

// How long after joining a tutor that came but whose voice never arrived is reported.
const NO_VOICE_MS = 20_000;
// Reports a session sends, so one that fails somewhere cannot flood the log.
const MAX_REPORTS = 8;
let reportsLeft = MAX_REPORTS;

/**
 * One line about a session's sound for the server's log, with the browser
 * (2026-12-02: an iPad on iOS 15.8 never reported the tutor's voice playing,
 * which may mean it never received it). Plain words only, and a few a session.
 */
function report(note: string) {
  if (reportsLeft <= 0) return;
  reportsLeft -= 1;
  sendReport(note);
}

/** `note` and the browser (browserNote) to the server's log, as plain words; nothing waits for it. */
function sendReport(note: string) {
  const body = `${note}; ${browserNote()}`.replace(/[^\w .;:/-]/g, "").slice(0, 120);
  fetch("api/session/report", { method: "POST", headers: { "Content-Type": "text/plain" }, body }).catch(() => undefined);
}

/**
 * Reads how the audio travels in this browser while `connected` is the
 * session's room, and sends it to the tutor (link-stats.js, AUL-8).
 */
function followSessionLink(connected: SessionRoom) {
  return followLink(connected, {
    tutor: () => (room === connected ? tutorIdentity : null),
    audioTracks: sessionAudio,
    browser: browserFamily(navigator.userAgent),
  });
}

/** The microphone's track and the tutor's voices in `connected`, for link-stats.js. */
function sessionAudio(connected: SessionRoom) {
  const mic = connected.localParticipant.getTrackPublication(Track.Source.Microphone)?.track;
  const voices = [...connected.remoteParticipants.values()]
    .filter((p) => p.kind === ParticipantKind.AGENT)
    .flatMap((p) => [...p.audioTrackPublications.values()])
    .map((publication) => publication.track)
    .filter(track => track !== undefined);
  return { mic, voices };
}

/**
 * How a session the tutor's voice never reached stood when it ended, for the
 * log (2026-12-02: the iPad on iOS 15.8 joined, its tutor said a greeting, and
 * the child ended after 11 s with no line between): whether the tutor came,
 * its voice tracks subscribed of those published, the connection and the sound.
 */
function silentEnd(leaving: SessionRoom) {
  const tutors = [...leaving.remoteParticipants.values()].filter((p) => p.kind === ParticipantKind.AGENT);
  const voices = tutors.flatMap((p) => [...p.audioTrackPublications.values()]);
  const subscribed = voices.filter((voice) => voice.isSubscribed).length;
  const tutor = tutorCame ? "came" : tutors.length ? "unseen" : "absent";
  const playback = leaving.canPlaybackAudio ? "allowed" : "blocked";
  return `silent end; tutor ${tutor}; voice ${subscribed}/${voices.length}; ${leaving.state}; playback ${playback}; sounds ${sounds?.state ?? "none"}`;
}

/**
 * The element a voice plays in. Where LiveKit cannot attach it (2026-12-02: on
 * the iPad on iOS 15.8 the tutor's voice never sounded and nothing reached the
 * log, as if what ran after attach() never did), a plain <audio> plays the
 * track itself, and the log says why.
 */
function attachVoice(track: RemoteTrack) {
  try {
    return track.attach();
  } catch (error) {
    report(`voice attach failed ${errorText(error, "name") ?? "Error"}`);
    const voice = document.createElement("audio");
    voice.autoplay = true;
    voice.srcObject = new MediaStream([track.mediaStreamTrack]);
    voice.play().catch(() => undefined);
    return voice;
  }
}

// What LiveKit itself warns of while a session shows, its message only and a few
// a session (2026-12-02: the iPad on iOS 15.8 never subscribed to the tutor's
// voice, «voice 0/1», and nothing else reached the log).
const LIVEKIT_NOTES = 3;
let liveKitNotes = LIVEKIT_NOTES;
LivekitClient.setLogExtension?.((level, message) => {
  if (!room || level < LivekitClient.LogLevel.warn || liveKitNotes <= 0) return;
  liveKitNotes -= 1;
  report(`livekit ${String(message)}`);
});

// What went wrong in the page while a session shows, by the error's kind only.
window.addEventListener("error", (event) => {
  if (room) report(`page error ${event.error?.name ?? "Error"}`);
});
window.addEventListener("unhandledrejection", (event) => {
  if (room) report(`page rejection ${event.reason?.name ?? "Error"}`);
});

// Which builds answer, in the footer: the platform's (the engine) once the page
// loads, and the tutor's once it is in a session (its «aule.version» attribute).
function shortCommit(commit: unknown) {
  return typeof commit === "string" && /^[0-9a-f]{4,40}$/.test(commit) ? commit.slice(0, 7) : null;
}
let engineBuild: string | null = null;
let tutorBuild: string | null = null;
function writeBuilds() {
  if (engineBuild) $("build-engine").textContent = ` · ${t("footer.engine", { commit: engineBuild })}`;
  if (tutorBuild) $("build-tutor").textContent = ` · ${t("footer.tutor", { commit: tutorBuild })}`;
}
onLanguage(writeBuilds);
fetch("api/version")
  .then((response) => response.json())
  .then((answer: { engine?: unknown }) => {
    engineBuild = shortCommit(answer.engine);
    writeBuilds();
  })
  .catch(() => undefined);

/** The tutor's build, from its attributes, beside the others in the footer. */
function showTutorBuild(participant: Participant) {
  const tutor = shortCommit(participant.attributes?.["aule.version"]);
  if (tutor) {
    tutorBuild = tutor;
    writeBuilds();
  }
}

/** Whether the page runs from a home-screen icon rather than a browser tab. */
function homeScreenApp() {
  return window.matchMedia?.("(display-mode: standalone)").matches === true || ("standalone" in navigator && navigator.standalone === true);
}

/**
 * Safari's engine before iOS 16. An iPad says it is a Mac, and from a home-screen
 * icon Safari names no version, so the engine is asked instead: toSorted came with 16.
 */
function beforeIOS16() {
  return !("toSorted" in Array.prototype);
}

/**
 * How this browser connects to the room: LiveKit's default single peer
 * connection, or its classic two, one to send and one to receive, where the
 * single one is known not to work. On Safari 15 (2026-12-02, an iPad on iPadOS
 * 15.8.8) the single connection sent the microphone and carried the tutor's
 * text, but never took its voice: LiveKit's log held one connection, the page
 * reported «voice 0/1». The two connections are what LiveKit gave every
 * browser before its 2.x default changed, so any browser too old to have
 * Array.prototype.toSorted (Safari 15, Chrome 109, Firefox 114 and earlier)
 * gets them. Decided by what the browser can do, before the room is made; the
 * name goes in the session's report.
 */
function roomConnection() {
  return beforeIOS16()
    ? { name: "two connections", options: { singlePeerConnection: false } }
    : { name: "one connection", options: {} };
}

/** An iPhone or an iPad on iOS 15 or earlier, opened from its home-screen icon: there the call's voice can stay silent. */
function oldAppleApp() {
  return appleTouch() && homeScreenApp() && beforeIOS16();
}

function followVoice(track: RemoteTrack) {
  forgetVoice();
  // On an iPhone or an iPad the voice of a call goes silent once Web Audio
  // reads it too (2026-12-01, an iPad on iPadOS 15.8: the tutor heard the
  // child, who heard nothing). There it is not measured, and the face talks
  // for the whole of «speaking», as where the voice cannot be measured.
  if (appleTouch()) return;
  voiceMeter = startMeter(new MediaStream([track.mediaStreamTrack]), null, (level, now) => {
    if (level >= AULE_VOICE) voiceAt = now;
    const sounds = now - voiceAt < AULE_PAUSE_MS;
    if (sounds === voiceSounds) return;
    voiceSounds = sounds;
    setTutorState();
  });
}

// Where the voice is not measured (an iPhone or an iPad), the room's own word of
// who is speaking, worked out by LiveKit's server, tells the pauses instead: the
// face rests between sentences and comes back with a hop, as it does elsewhere.
function heardTutor(sounding: boolean) {
  if (sounding) voiceAt = performance.now();
  if (sounding === voiceSounds) return;
  voiceSounds = sounding;
  setTutorState();
}

function forgetVoice() {
  stopMeter(voiceMeter);
  voiceMeter = null;
  voiceAt = -Infinity;
  voiceSounds = false;
}

// What Aule's face does in each state of the session.
const MASCOT_STATE: Record<string, string> = {
  waiting: "sleeping",
  initializing: "thinking",
  listening: "listening",
  thinking: "thinking",
  speaking: "speaking",
  missing: "sad",
  left: "sleeping",
  reconnecting: "surprised",
};

// Which faces are drawn (faces.js): each only while a screen it is on shows,
// and of A05's tiles only the chosen mascot's moves, the others being stills.
// The entry's face is beside two screens (index.html, style.css .entry-picture).
const FACE_SCREENS = { "entry-face": ["p01", "p03"], "check-face": ["a05"], mascot: ["session"], "ended-face": ["session-end"], "sign-face": ["days-sign"] };
const faces = new Faces({ screens: FACE_SCREENS, tiles: MASCOTS.map((id) => `pet-${id}`), tilesOn: "a05", find: $ });
for (const screen of new Set(Object.values(FACE_SCREENS).flat())) {
  onShow(screen, () => faces.show(screen));
  onHide(screen, () => faces.hide());
}

// The moving face replaces Aule's icon when the browser can draw it.
//
// The engine draws with WebGL2, and where there is none it throws each time a
// face is built or told a new state. So the page asks once, here, before the
// engine's script runs (index.html loads it after this one): a browser with no
// WebGL2 has its faces left out, the engine finds none, and the dot stays.
// Hydrate while the server-rendered faces exist. The no-WebGL fallback removes them below.
const drawPets = mountMascotChoices($("pets"), selectPet);
if (canDrawFaces()) {
  customElements.whenDefined("wobnimo-mascot").then(() => {
    for (const face of [$("mascot"), $("check-face"), $("ended-face"), $("entry-face"), $("sign-face")]) {
      face.spec = aule;
      pixelate(face);
    }
    // Give Aule's own characters their models before any tile gets its first frame.
    for (const id of MASCOTS) {
      const face = $(`pet-${id}`);
      const custom = customCharacters[id];
      if (custom) face.spec = custom;
      // A tile's face is drawn once for each size its box has, as a still, unless it is the one that moves.
      pixelate(face, () => faces.still(face.id));
    }
    $("pets").classList.add("has-mascot");
    // A05 may have shown before the engine was ready: the mascot chosen there is worn now.
    wear(worn);
    dressPromise();
    $("tutor").classList.add("has-mascot");
    $("mic-check").classList.add("has-mascot");
    $("ended-face").parentElement?.classList.add("ready");
    $("sign-face").parentElement?.classList.add("ready");
    // Beside the sign-in (FIGMA.md D45) the panel shows only once its cuy can be drawn.
    $("entry-face").parentElement?.classList.add("ready");
    // The engine builds every face moving: only those of the screen showing are drawn.
    faces.draw();
  });
} else {
  leaveOut(document.querySelectorAll("wobnimo-mascot"));
}

/** The face beside a signed promise (FIGMA.md D95) is the mascot of the student who signed it. */
function dressPromise() {
  dress($("sign-face"), $(`pet-${offeredMascot(classDays.get().student, petsChosen)}`)?.spec);
}
onShow("days-sign", dressPromise);

// --- A05's mascots (AUL-11, FIGMA.md D53) ---------------------------------------
//
// Aule's face can be any animal of mascots.js, chosen on A05 before each
// session. The one the student's latest session had is chosen already, so
// starting keeps it; a tap on another dresses the session's faces at once, and
// its tile is then the one that moves, the others being stills (faces.js). The
// session's start, not the tap, has the platform keep it for the student's next
// one (api/student/mascot), never this browser: every start, the cuy too.

// The faces that are the session's mascot: A05's check, the session's and the farewell's.
// The entry's stays the cuy: it is Aule's, before anyone chose.
const WORN_BY = ["check-face", "mascot", "ended-face"] as const;
// What was chosen on this page since the account was read, by student id ("" for no student's session).
const petsChosen = new Map<string, string>();
let worn: (typeof MASCOTS)[number] = DEFAULT_MASCOT;
// Where the session's card is a scene (TutorScene.module.css, D90); a window that changes dresses Aule again.
const scene = matchMedia("(max-width: 900px), (max-height: 500px)");
scene.addEventListener("change", () => wear(worn));
// When a face on A05 last hopped by itself, from a tap on it.
let petPokedAt = -Infinity;

/** The student A05 is for, as the account has them; null for a session that is no student's. */
function lobbyStudent() {
  const id = sessionRequest()?.student_id;
  if (!id) return null;
  return (getAccount().students ?? []).find((student) => student.id === id) ?? { id };
}

/**
 * Has the session's faces look like `mascot`, at once where the engine draws
 * them, else once it can. Its tile is the one that moves on A05; a face that
 * was built again for it is drawn only if its screen shows (faces.js).
 */
function wear(mascot: string) {
  worn = mascotOr(mascot);
  const spec = $(`pet-${worn}`)?.spec;
  if (!spec) return;
  for (const id of WORN_BY) dress($(id), id === "mascot" && scene.matches ? unmarked(spec) : spec);
  faces.move(`pet-${worn}`);
}

/** A05's mascots, named in the student's language, with the one they would have chosen already. */
function showPets() {
  const mascot = offeredMascot(lobbyStudent(), petsChosen);
  drawPets(sessionLanguage(), mascot);
  wear(mascot);
}

$("pets").addEventListener("poke", () => {
  petPokedAt = performance.now();
});

function selectPet(id: string) {
  const mascot = mascotOr(id);
  drawPets(sessionLanguage(), mascot);
  wear(mascot);
  // Chosen with the keys, or by its name: the face hops as a tap on it makes it.
  if (performance.now() - petPokedAt > 300) $(`pet-${mascot}`)?.mascot?.poke();
  petsChosen.set(lobbyStudent()?.id ?? "", mascot);
}

/**
 * As a session starts from A05: has the platform keep the mascot it starts
 * with for the student's next session, every time, the cuy included. The
 * platform answers a student who never chose with the cuy (families.rs), so
 * the page cannot tell «kept the cuy» from «never chose»: skipping the cuy
 * left children.tutor_mascot NULL after a session started with it (AUL-11).
 * If that fails, this session still has it, and the next offers the last one kept.
 */
function keepMascot() {
  const student = lobbyStudent();
  if (!student) return;
  fetch("api/student/mascot", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ student_id: student.id, mascot: worn }),
  }).catch(() => undefined);
}

// Signed out, nothing chosen here is offered to whoever signs in next.
onAccount((next) => {
  if (!next.signed_in) petsChosen.clear();
});

// Every way a session starts from A05 keeps its mascot first; a tap A05 ignores (screens.js) keeps nothing.
for (const id of ["join", "restart", "resume"]) $(id).addEventListener("click", keepMascot);

/**
 * Aule's face and the one line under it, for the tutor's state; with no state,
 * the one it has again, for a hold that started or ended. With held turns the
 * line says «Tu turno» until the button is held, then «Te escucho» until Aule
 * has the turn (the tail after letting go and end_turn included: until then
 * it is not the child's turn again); with an open microphone, «Te escucho».
 * Each is written only when it changes, so the status is said once.
 */
function setTutorState(state = $("tutor").dataset.state ?? "waiting") {
  if (state === "thinking") nextTutorQuestion();
  $("tutor").dataset.state = state;
  const line = $("tutor-state");
  let key = STATE_KEYS.includes(state) ? state : "waiting";
  if (state === "missing") {
    // Said once, politely, in the title and the line under it (showIntro): under
    // the sad face the line says nothing more.
    delete line.dataset.cue;
    line.setAttribute("aria-live", "off");
    write(line, "");
  } else {
    if (state === "listening") {
      if (!wanted.mic) key = "ready_to_read";
      else if (manualTurns && !talking && !closingTurn) key = "your_turn";
    }
    const idle = state === "waiting" || state === "initializing" || (state === "listening" && !talking && !closingTurn);
    const brief = line.dataset.cue === "started" || line.dataset.cue === "teacher_back";
    if (!brief || !idle) {
      line.removeAttribute("aria-live");
      if (line.dataset.cue !== key) line.dataset.cue = key;
      const language = sessionLanguage();
      const text = words(`state_${key}`, language);
      if (line.textContent !== text || line.lang !== language) write(line, text, language);
    }
  }
  // The tutor is speaking for a whole answer; the mouth moves while its voice sounds.
  const pause = state === "speaking" && Number.isFinite(voiceAt) && !voiceSounds;
  const face = pause || key === "ready_to_read" ? "idle" : (MASCOT_STATE[state] ?? "idle");
  if ($("mascot").getAttribute("state") !== face) $("mascot").setAttribute("state", face);
  // Where the card is a scene (D90) Aule strolls while the turn is the student's and while it
  // thinks, and what the student talks with, or writes in, glows on their turn.
  $("tutor").toggleAttribute("data-strolls", state === "thinking" || key === "your_turn" || key === "ready_to_read");
  $("talk").toggleAttribute("data-turn", key === "your_turn");
  $("type").toggleAttribute("data-turn", key === "ready_to_read");
  labelTalk(state);
}

// Aule is not here to be talked to: the bar to talk cannot be pressed, and says why.
const AWAY: Record<string, string> = {
  waiting: "talk_coming", initializing: "talk_coming", reconnecting: "state_reconnecting", left: "state_left",
};

/** What the bar to talk says: how to use it, that it listens, or where Aule is while it cannot be pressed for that. */
function labelTalk(state: string) {
  const away = handoff.active ? undefined : AWAY[state];
  const voice = talking ? (handoff.active ? "teacher_listening" : "talk_listening") : "talk_hold";
  const key = !wanted.mic ? "talk_off" : (away ?? voice);
  const label = $("talk-label"), language = sessionLanguage();
  if (label.textContent !== words(key, language)) write(label, words(key, language), language);
}

// The icon a compact toggle (Botón/Compacto 191:1396) shows beside its label,
// crossed when it is off, as on A05.
const TOGGLE_ICONS: Record<"camera", string> = { camera: "videocam" };

/** An icon of Íconos · Aparato e-ink 410:742, in the colour of the control it is in. */
function iconOf(name: string) {
  const icon = document.createElement("span");
  icon.className = "icon";
  icon.dataset.icon = name;
  icon.setAttribute("aria-hidden", "true");
  return icon;
}

/** A switch under the stage, the camera's: pressed or not, and what it is now in the interface's words. */
function setToggle(button: HTMLElement, name: "camera", on: boolean) {
  button.setAttribute("aria-pressed", String(on));
  // «Cámara apagada»: off has its own words (words/es.js `session`).
  const words = t(`session.${name}_${on ? "on" : "off"}`);
  const base = TOGGLE_ICONS[name];
  button.replaceChildren(iconOf(on ? base : CROSSED[base]), words);
}

// A round control (Botón/Micrófono 193:709): black with its icon when on,
// white with the icon crossed when off. Its name stays («Micrófono»,
// «Cámara»); the sentence next to it, which describes it, says which: «Tu
// micrófono está encendido.», in the student's language (its data-on and
// data-off name the words).
const CROSSED: Record<string, string> = { mic: "mic_off", videocam: "videocam_off" };
function setRound(button: HTMLElement, on: boolean) {
  button.setAttribute("aria-pressed", String(on));
  const icon = button.querySelector<HTMLElement>(".icon");
  const base = icon?.dataset.icon?.replace("_off", "");
  if (icon && base) icon.dataset.icon = on ? base : CROSSED[base];
  const describedBy = button.getAttribute("aria-describedby");
  if (!describedBy) return;
  const says = $(describedBy);
  writeWords(says, (on ? says.dataset.on : says.dataset.off) ?? "");
}

/** A round control's name (`key`, first-steps.js), in the student's language. */
function nameRound(button: HTMLElement, key: string) {
  const language = sessionLanguage();
  button.setAttribute("aria-label", words(key, language));
  button.lang = language;
}

function startClock(seconds: number, optionalSeconds?: number) {
  const endsAt = Date.now() + seconds * 1000;
  const tick = () => {
    const left = Math.max(0, Math.round((endsAt - Date.now()) / 1000));
    $("clock").textContent = sessionClock(left, optionalSeconds);
    if (left === 0) finishSession(endedMessage("budget_reached", sessionRequest()?.language));
  };
  tick();
  clock = setInterval(tick, 1000);
}

// One line per transcription segment; a segment is streamed, so its line grows.
const lines = new Map<string, HTMLLIElement>();
// A reply of the tutor's can reach the page as pieces with nothing between
// them, one sentence ending against the next («…relajarte.Volvamos a la
// tarea.»). A space goes where a sentence's end meets an opening mark, or a
// capital followed by a small letter: «EE.UU.», «3.5» and «a.m.» stay as they are.
const spaced = (text: string) => text.replace(/([.!?…]["'»”)\]]*)(?=[¿¡]|\p{Lu}\p{Ll})/gu, "$1 ");
// The person's lines since they last pressed the talk button. A hold's words can
// arrive twice, once as the turn is sent and again when the speech service
// finishes late, so a line that only repeats another is not shown.
let heldLines: HTMLLIElement[] = [];

function showHeldLines() {
  const texts = heldLines.map((line) => line.textContent.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ""));
  heldLines.forEach((line, i) => {
    line.hidden = texts.some(
      (other, j) => j !== i && other.startsWith(texts[i]) && (other.length > texts[i].length || j < i),
    );
  });
}

async function onTranscription(reader: TextReader, participant: { identity: string }, isTutor: (identity: string) => boolean) {
  const sourceRoom = room;
  const stepAtStart = boardHistory.steps[boardHistory.steps.length - 1];
  const attributes = reader.info.attributes ?? {};
  const id = attributes["lk.segment_id"] ?? reader.info.id;
  const local = room?.localParticipant;
  // The agent may publish the person's words itself, naming the track it heard.
  const mine =
    participant.identity === local?.identity ||
    [...(local?.trackPublications.values() ?? [])].some(
      (publication) => publication.trackSid === attributes["lk.transcribed_track_id"],
    );
  let line = lines.get(id);
  if (!line) {
    // The conversation moves on: what Aule offered to tap before cannot be pressed now.
    closeChoices();
    if (mine) {
      lately = [];
      boardQuestion?.controls.close();
    } else nextTutorQuestion();
    line = document.createElement("li");
    line.dataset.who = mine ? "you" : "tutor";
    line.dataset.name = mine ? words("you", sessionLanguage()) : "Aule";
    lines.set(id, line);
    if (mine && manualTurns) heldLines.push(line);
    $("transcript").append(line);
    followTranscript();
  }
  // The person's speech arrives as whole revisions; the tutor's as increments,
  // which are written with a space between two sentences that came without one.
  let text = "";
  for await (const chunk of reader) {
    if (room !== sourceRoom) return;
    text = mine ? text + chunk : spaced(text + chunk);
    line.textContent = text;
    // A notice Aule is saying is behind the (i) of its card (D83, D84): the line that says it stays out of the conversation.
    if (!mine && isTutor(participant.identity)) line.hidden = notices.saying(text);
    if (heldLines.includes(line)) showHeldLines();
    if (!mine) writeOnce();
    followTranscript();
  }
  if (room !== sourceRoom) return;
  if (!mine && isTutor(participant.identity)) notices.said(text);
  // The publisher can also transcribe a student's audio track. Only attach a
  // completed tutor segment from this room to a lesson step.
  const track = attributes["lk.transcribed_track_id"];
  const speaker = room?.remoteParticipants.get(participant.identity);
  if (!mine && isTutor(participant.identity) && attributes["lk.transcription_final"] !== "false" &&
      (!track || [...(speaker?.trackPublications.values() ?? [])].some(publication => publication.trackSid === track)) &&
      !line.dataset.captioned) {
    // Only a finished line from the tutor can pose an exercise (D40).
    const beforePosed = boardHistory.steps[boardHistory.steps.length - 1];
    aulePosed(`voice:${plain(text)}`);
    const currentStep = boardHistory.steps[boardHistory.steps.length - 1];
    boardHistory.narrate(beforePosed !== currentStep ? currentStep : stepAtStart ?? currentStep, text);
    line.dataset.captioned = "true";
    writeOnce();
  }
}

// The page stays where the person left it; only the conversation's own column
// follows the newest words. It stops following when the person moves it to
// read something earlier, and starts again when they come back to the end.
let following = true;
let followFrame = 0;

// Where the session scrolls as a page (D30: the whole of it on one column, the
// stage's column on two), two things are brought into sight by themselves,
// since the student must see them to go on: a new exercise, at the top of what
// scrolls, and answers to tap. Never while they are writing: a box with words
// half written in it stays where it is.
const writing = () => !!document.activeElement && ["INPUT", "TEXTAREA"].includes(document.activeElement.tagName) && "value" in document.activeElement && document.activeElement.value !== "";

function showFromTheTop() {
  if (writing()) return;
  boardDock.reveal();
  for (const box of document.querySelectorAll(".session-main, .work")) box.scrollTop = 0;
}

// Only the person stops it, by going up: a wheel turned up, a finger drawn
// down, a key that goes up, or the list's own scroll bar held. The list is also
// short of its end when words arrive between its going there and the browser
// saying so, or when its box changes height: neither is the person reading
// something earlier, and neither stops it.
const WENT_UP_MS = 1000;
const UP_KEYS = ["ArrowUp", "PageUp", "Home"];
let wentUpAt = -Infinity;
let touchedAt = 0;
let holdingBar = false;
const wentUp = () => {
  wentUpAt = performance.now();
};
$("transcript").addEventListener("wheel", (event) => {
  if (event.deltaY < 0) wentUp();
}, { passive: true });
$("transcript").addEventListener("touchstart", (event) => {
  touchedAt = event.touches[0].clientY;
}, { passive: true });
$("transcript").addEventListener("touchmove", (event) => {
  if (event.touches[0].clientY > touchedAt + 4) wentUp();
}, { passive: true });
$("transcript").addEventListener("keydown", (event) => {
  if (UP_KEYS.includes(event.key)) wentUp();
});
// On the list itself, not on a line or a button in it: its scroll bar.
$("transcript").addEventListener("pointerdown", (event) => {
  holdingBar = event.target === event.currentTarget;
});
for (const type of ["pointerup", "pointercancel"]) {
  window.addEventListener(type, () => {
    holdingBar = false;
  });
}
$("transcript").addEventListener("scroll", () => {
  const list = $("transcript");
  if (list.scrollHeight - list.scrollTop - list.clientHeight < 48) following = true;
  else if (holdingBar || performance.now() - wentUpAt < WENT_UP_MS) following = false;
  $("chat-latest").hidden = following;
});

// Its box changes height with the screen and with what shows over it; while it
// follows, its newest words stay in sight.
new ResizeObserver(() => followTranscript()).observe($("transcript"));

mountConversation($("type").closest<HTMLElement>(".talking")!, () => {
  $("transcript").focus({ preventScroll: true });
  followTranscript(true);
}, sendDraft);

// «Reportar» under each answer of Aule's (ai-report.ts, FIGMA.md D57), in a family's session:
// an access-code session has no family to report for, and no platform to keep it.
reportAnswers($("transcript"), {
  session: () => (getAccount().signed_in === true ? sessionId : null),
  language: sessionLanguage,
  say: (key, language) => words(key, language),
});

function followTranscript(always = false) {
  if (always) {
    following = true;
    $("chat-latest").hidden = true;
  }
  if (!following || followFrame) return;
  // Once per frame, after the new words have their height.
  followFrame = requestAnimationFrame(() => {
    followFrame = 0;
    if (!following) return;
    const list = $("transcript");
    list.scrollTop = list.scrollHeight;
  });
}

// --- a session run by the engine: its stages and the exercise in hand ---------

/**
 * Where a session the engine runs is now (D39): the stop in hand, after a dot
 * for each stop done. The stops still to come are not shown: a child on the
 * first one saw every level ahead of it. Out of sight, a screen reader hears
 * «Ahora: Refuerzo Nivel 2. Ya hiciste 2 partes.», in the interface's words
 * around the engine's names. With no stop in hand (before the first, after the
 * last) it hides.
 */
function showRoute(route: RouteStop[]) {
  const now = route.find((stop) => stop.state === "current");
  $("route").hidden = !now;
  if (!now) return $("route").replaceChildren();
  const done = route.filter((stop) => stop.state === "done").length;
  const unseen = (text: string) => {
    const words = document.createElement("span");
    words.className = "sr-only";
    words.textContent = text;
    return words;
  };
  const dots = document.createElement("span");
  dots.className = "route-done";
  dots.setAttribute("aria-hidden", "true");
  dots.append(...Array.from({ length: done }, () => document.createElement("i")));
  const name = document.createElement("strong");
  name.textContent = now.name;
  const detail = document.createElement("span");
  detail.textContent = now.detail ?? "";
  const tally = done ? ` ${count("session.route_done", done)}` : "";
  $("route").replaceChildren(unseen(`${t("session.route_now")} `), dots, name, ...(now.detail ? [" ", detail] : []), unseen(`.${tally}`));
}

// Follow the exercise Aule poses by voice or drawing (D40). If the cue
// was missed, confirm the same step again once both speakers have stopped.
// Only the current turn can pose a new exercise. Further steps in the
// same exercise can go straight on the card.
let cardOnScreen: ExerciseCard | null = null;
let cardWaiting: ExerciseCard | null = null;
let lately: string[] = [];
const LATELY_KEPT = 12;
// A session carried on after a reload: Aule posed the card it is on before the reload.
let trustCard = false;
// The looks at the step, as they were asked for and as they were shown: one that arrives after a
// later one is not shown, so the card never steps back to an exercise already answered, with
// its answer box emptied once more.
let stepAsked = 0;
let stepShown = 0;

/** Ignore sentence punctuation and wrapping, preserving whole numbers, fractions and operators. */
const plain = (text: unknown) => String(text ?? "").normalize().toLowerCase().replace(/−/g, "-").match(/\p{N}+(?:[.,]\p{N}+)?|\p{L}+|[\p{Sm}*/%^-]/gu)?.join(" ") ?? "";

/** What Aule showed, as one string: an exercise's words, or a drawing's description, its keys in order. */
function shownAs(visual: Visual) {
  if (visual.kind === "exercise") return `words:${plain((visual.lines ?? []).join(" "))}`;
  return `drawing:${drawingKey(visual)}`;
}

/** Compare the drawing itself, including the order of the items, independent of JSON field order. */
function drawingKey(visual?: Visual | null) {
  if (!visual) return "";
  const ordered = (_: string, value: unknown): unknown =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : value;
  return JSON.stringify(visual, ordered);
}

/** Two questions can use identical words about different diagrams. */
function exerciseKey(card: ExerciseCard) {
  return JSON.stringify([card.mode, plain(card.statement), drawingKey(card.visual)]);
}

function cardKey(card: ExerciseCard) {
  return JSON.stringify([exerciseKey(card), card.title, card.statement, card.asks_answer, card.asks_explanation, card.format_help]);
}

/** Find whole words without accepting just one operand of a worked example. */
function saysStatement(speech: string, words: string) {
  const text = ` ${speech} `, question = ` ${words} `;
  const operator = /[\p{Sm}*/%^-]/u;
  for (let at = text.indexOf(question); at >= 0; at = text.indexOf(question, at + 1)) {
    if (!operator.test(text[at - 1] ?? "") && !operator.test(text[at + question.length] ?? "")) return true;
  }
  return false;
}

function posedCard(card: ExerciseCard) {
  if (trustCard || (cardOnScreen && exerciseKey(card) === exerciseKey(cardOnScreen))) return true;
  const words = plain(card.statement);
  if (card.visual && lately.includes(shownAs(card.visual))) return true;
  if (!words) return true;
  // The last question's words are ambiguous when only its diagram changes.
  if (card.visual && cardOnScreen && words === plain(cardOnScreen.statement)) return false;
  let speech = "";
  for (const cue of lately) {
    // Consecutive final segments can make one question. A separate drawing
    // or example is never part of that sentence.
    if (cue === `words:${words}`) return true;
    speech = cue.startsWith("voice:") ? speech + " " + cue.slice(6) : "";
    if (speech && saysStatement(speech, words)) return true;
  }
  return false;
}

/** Something Aule showed or said: a card that waited for it shows. */
function aulePosed(what: string) {
  lately = [...lately.slice(1 - LATELY_KEPT), what];
  if (cardWaiting && posedCard(cardWaiting)) presentCard(cardWaiting);
  else if (!cardWaiting && !cardOwn(what)) stepOnCue?.();
}

function stopSteps() {
  clearTimeout(stepTimer);
  stepTimer = undefined;
  stepOnCue = undefined;
  stepShown = ++stepAsked;
  delete $("avatar-card").dataset.landscape;
  presentCard(null);
  lately = [];
  trustCard = false;
  $("route").hidden = true;
}

function followSteps(id: string, resumed = false) {
  stopSteps();
  trustCard = resumed;
  // A drawing or a finished utterance often beats the poll. Bring the next
  // read forward once per burst, even if the previous read is still in flight.
  let reading = false;
  let queued = false;
  function schedule() {
    clearTimeout(stepTimer);
    stepTimer = setTimeout(ask, queued ? 200 : STEP_POLL_MS);
  }
  function sooner() {
    if (queued) return;
    queued = true;
    if (!reading) schedule();
  }
  async function ask() {
    reading = true;
    queued = false;
    await showStep(id).catch(() => undefined);
    reading = false;
    if (stepOnCue === sooner) schedule();
  }
  stepOnCue = sooner;
  void ask();
}

async function engineCall(path: string, id: string, more: { answer?: string; explanation?: string } = {}): Promise<EngineStep | null> {
  // A stalled read must not stop the next poll. Submitting an answer has
  // different semantics and must never be retried by the polling loop.
  const read = path === "api/step" ? new AbortController() : null;
  const timeout = read ? setTimeout(() => read.abort(), 10_000) : undefined;
  try {
    const response = await fetch(path, {
      method: "POST",
      signal: read?.signal,
      headers: { "Content-Type": "application/json" },
      // A family is known by its sign-in.
      body: JSON.stringify({ session_id: id, ...more }),
    });
    if (response.status === 409) return null;
    if (!response.ok) throw new Error("step");
    return await response.json();
  } finally {
    clearTimeout(timeout);
  }
}

function showLandscape(stage: string) {
  const card = $("avatar-card");
  let landscape: string;
  switch (stage.split(":", 1)[0]) {
    case "rapport": landscape = "dawn"; break;
    case "t1": landscape = "forest"; break;
    case "t2":
    case "tamizaje": landscape = "river"; break;
    case "simulacion": landscape = "night"; break;
    // Keep the last scene while the student pauses, decides or says goodbye.
    case "ready": case "pausa": case "siguiente": case "finished": case "declined": case "terminada": return;
    default:
      delete card.dataset.landscape;
      return;
  }
  if (card.dataset.landscape !== landscape) card.dataset.landscape = landscape;
}

async function showStep(id: string, given?: EngineStep) {
  const asked = ++stepAsked;
  const step = given ?? (await engineCall("api/step", id));
  if (id !== sessionId || asked < stepShown) return;
  stepShown = asked;
  // Not the engine's session, or it is over: nothing more to follow, and the
  // platform is asked whether the session ended (the tutor that would have said so may be gone).
  if (!step) {
    stopSteps();
    return tutorGone.check();
  }

  if (FIRST_MEETING.has(step.stage ?? "")) firstMeeting = true;
  // Practice handed the room back (aule-platform, lesson): the tutor draws and asks from here on.
  if (step.stage === "released") {
    engineBoard = false;
    stopSteps();
  }
  if (step.stage) showLandscape(step.stage);
  showRoute(step.route ?? []);
  showCard(step.closed ? null : step.card ?? null);
  restoreChoices(step.closed ? null : step.choices);
}

/**
 * The engine's card, once Aule has posed its exercise (D40). Until then the
 * card keeps the exercise Aule posed before, without its answer box: what is
 * typed there is checked against the engine's exercise, not the one shown.
 */
function showCard(card: ExerciseCard | null) {
  if (!card) return presentCard(null);
  const key = cardKey(card);
  if (key === cardShown) {
    // Nothing new: a half-written answer stays, and the box comes back if a card waited.
    if (cardWaiting) {
      cardWaiting = null;
      $("answer").hidden = !card.asks_answer;
    }
    return;
  }
  // Speech can spell out a number the board writes in digits. Don't leave a
  // missed cue waiting forever, or advance on a lone poll while Aule speaks.
  const confirmed = cardWaiting && cardKey(cardWaiting) === key;
  const listening = $("tutor").dataset.state === "listening" && !closingTurn && !connectionLost;
  // The board checks both push-to-talk and an open microphone for a student still speaking.
  if (posedCard(card) || (confirmed && listening && progressiveBoard?.canApply())) return presentCard(card);
  cardWaiting = card;
  $("answer").hidden = true;
}

/** Puts `card` on the screen, or takes the card away: its answer box empty, the board back to its exercise. */
function presentCard(card: ExerciseCard | null) {
  cardWaiting = null;
  if (!card && !cardOnScreen) return;
  cardShown = card ? cardKey(card) : "";
  $("card").hidden = !card;
  $("card-title").textContent = card?.title ?? "";
  $("card-statement").textContent = card?.statement ?? "";
  $("card-help").textContent = card?.format_help ?? "";
  $("answer").hidden = !card?.asks_answer;
  $("answer-text").value = "";
  $("explanation-text").value = "";
  if (!card) {
    // A new example can arrive before the poll retiring the old exercise.
    // Only remove the drawing belonging to the card that just went away.
    if (boardHistory.live && cardOwn(shownAs(boardHistory.live.visual))) clearCardDrawing();
    else showStage();
    cardOnScreen = null;
    return;
  }
  const previous = cardOnScreen;
  cardOnScreen = card;
  trustCard = false;
  lately = [];
  $("explanation-line").hidden = !card.asks_explanation;
  $("card-help").hidden = !card.format_help;
  boardToCard(card);
  // Screening has no repeated heading (AUL-9). During the first meeting the
  // exercise is drawn and there is no form at all. Keep readable text when
  // the platform could not make a visual or the browser could not draw it.
  const screening = card.mode === "tamizaje";
  $("card-title").hidden = screening;
  $("card-statement").hidden = screening && (boardShows === "exercise" || Boolean(card.asks_answer && boardShows));
  $("card").hidden = !card.asks_answer && $("card-statement").hidden;
  // An exercise shown again after an attempt stays where the student was reading.
  if (card.statement !== previous?.statement || drawingKey(card.visual) !== drawingKey(previous?.visual)) showFromTheTop();
}

/** Clear live work only. A step the student is reviewing stays in view until they return. */
function clearCardDrawing() {
  boardQuestion?.controls.close();
  boardQuestion = null;
  boardAnswers.drawn(null);
  progressiveBoard?.reset();
  boardHistory.live = null;
  if (!boardHistory.selected) {
    boardControls?.();
    boardControls = undefined;
    $("board-adjust").hidden = true;
    $("board-drawing").replaceChildren();
    $("board").hidden = true;
  }
  boardShows = null;
  boardSays = "";
  showStage();
  updateBoardPlayback(false);
}

/** The card carries the words except in screening, where the on-screen question can differ from speech. */
function boardToCard(card: ExerciseCard) {
  // Older screening steps send the statement separately from the answer
  // form. Use the same frame for the live drawing and for review.
  const visual: Visual | null = card.visual ??
    (card.mode === "tamizaje" && card.asks_answer && card.statement ? { kind: "exercise", lines: [card.statement] } : null);
  const show = visual && (visual.kind !== "exercise" || card.mode === "tamizaje" || !card.statement);
  // The room may have delivered this exact drawing before the poll. Keep
  // its revision, selected part and single history entry intact.
  const live = boardHistory.live?.visual;
  if (show && live && drawingKey(visual) === drawingKey(live)) return;
  clearCardDrawing();
  if (show) {
    try {
      draw(visual);
    } catch {
      // The statement below remains readable without a drawing.
    }
  }
  // The card already displays its problem live. It is still a step the student
  // can revisit with the other drawings when the engine moves on.
  if (!boardShows && card.statement) {
    if (live?.kind === "exercise" && cardOwn(shownAs(live))) return;
    const frame: Visual<"exercise"> = !show && card.visual?.kind === "exercise" ? card.visual : {
      kind: "exercise", title: card.title, lines: [card.statement],
    };
    boardHistory.record({ visual: frame, options: undefined, scene: null, point: null }, false);
  }
}

$("answer").addEventListener("submit", async (event) => {
  event.preventDefault();
  const id = sessionId;
  const written = $("answer-text").value.trim();
  if (handoff.active || handoff.changing || !id || !written || $("answer-send").disabled || cardWaiting || !cardOnScreen?.asks_answer) return;
  lately = [];
  progressiveBoard?.ask();
  $("answer-send").disabled = true;
  showMessage("");
  try {
    const explanation = $("explanation-text").value.trim();
    const next = await engineCall("api/answer", id, explanation ? { answer: written, explanation } : { answer: written });
    // The session ended while the answer was on its way: its words went with it.
    if (id !== sessionId) return;
    // What they wrote is part of the conversation too.
    const line = item(explanation ? `${written}. ${explanation}` : written);
    line.dataset.who = "you";
    line.dataset.name = words("you_typed", sessionLanguage());
    $("transcript").append(line);
    followTranscript(true);
    // The tutor says what the engine answered: tell it there is something waiting.
    if (room && tutorIdentity) {
      room.localParticipant
        .performRpc({ destinationIdentity: tutorIdentity, method: "answered", payload: "" })
        .catch(() => undefined);
    }
    cardShown = "";
    await showStep(id, next ?? undefined);
  } catch {
    if (id !== sessionId) return;
    const language = sessionLanguage();
    showMessage(wordsIn(language, "session.answer_failed"), "error", language);
  } finally {
    if (id === sessionId) $("answer-send").disabled = false;
  }
});

function item(text: string) {
  const element = document.createElement("li");
  element.textContent = text;
  return element;
}

// --- answers to tap under Aule's question (D44) -----------------------------------

// What Aule offered to tap last, while it can still be pressed; which choices
// were drawn last on this page; and the choices of the engine's step, with how
// many looks in a row have found them waiting (choices.js restores).
let choicesNow: ChoiceControls | null = null;
let choicesDrawn = "";
let stepChoices = { key: "", looks: 0 };
// Independent of playback: revisiting a drawing must never reopen an answered question.
let boardQuestion: BoardQuestion | null = null;
let answeredChatOffer: ChoiceControls | null = null;

// A duplicate on the other room channel belongs to the previous question until
// the tutor starts its next reply. The same options can be offered again then.
function nextTutorQuestion() {
  answeredChatOffer = null;
  if (boardQuestion?.controls.closed) boardQuestion.current = false;
}

/**
 * The conversation moved on: what Aule offered to tap cannot be pressed, and
 * leaves the conversation. Answered, the student's own line says what was
 * chosen; passed over, its question is behind. Left there, old buttons piled up
 * under every question and still looked like something to press. On the board
 * they stay to be read with their exercise (prepareBoardQuestion). The
 * keyboard's place, when it was on one of them, goes to the conversation.
 */
function closeChoices() {
  if (!choicesNow) return;
  const { item } = choicesNow;
  choicesNow.close();
  choicesNow = null;
  if (item.parentNode !== $("transcript")) return;
  const placed = item.contains(document.activeElement);
  item.remove();
  if (placed) $("transcript").focus({ preventScroll: true });
}

/**
 * Answers to tap, sent by the tutor once it has said its question: drawn under
 * that line, as the conversation's newest item. A tap is the student's turn,
 * sent as typed words are (sendTyped), and written in the conversation as theirs.
 */
async function onChoices(reader: TextReader, sourceRoom = room) {
  try {
    const offered = choicesOf(JSON.parse(await reader.readAll()));
    if (!offered || !sourceRoom || room !== sourceRoom) return;
    // Already drawn from the step and still to be answered: not drawn twice.
    const key = keyOf(offered);
    const boardKey = boardOfferKey(offered);
    if (answeredChatOffer?.boardKey === boardKey || (boardQuestion?.current && boardQuestion.offerKey === boardKey) ||
        (choicesNow && !choicesNow.closed && choicesNow.key === key)) return;
    drawChoices(offered);
  } catch {
    // What this page cannot read is skipped: the answer can still be said or typed.
  }
}

function choiceControls(offered: Choices) {
  const language = sessionLanguage();
  return choicesItem(document, offered, {
    language,
    say: (key) => words(key, language),
    send: (text) => sendTyped(text, "you"),
  });
}

function drawChoices(offered: Choices) {
  closeChoices();
  answeredChatOffer = null;
  if (boardQuestion) {
    boardQuestion.controls.close();
    boardQuestion.current = false;
  }
  choicesNow = choiceControls(offered);
  choicesDrawn = keyOf(offered);
  $("transcript").append(choicesNow.item);
  followTranscript();
  showChoices();
}

/**
 * Where the session scrolls (D30), brings the answers to tap into sight: after
 * the conversation has gone to its end, the page too, as far as they need. Not
 * those the conversation has left behind by then.
 */
function showChoices() {
  if (!following || writing()) return;
  const offered = choicesNow;
  requestAnimationFrame(() => {
    if (offered && offered === choicesNow && offered.open) offered.item.scrollIntoView({ block: "nearest" });
  });
}

/**
 * The answers to tap that the engine's step carries, drawn from it when the
 * tutor's message with them never reached this page: after a reload, or a
 * message lost on the way (choices.js restores).
 */
function restoreChoices(carried: unknown) {
  const offered = choicesOf(carried ?? null);
  const key = keyOf(offered);
  stepChoices = { key, looks: key && key === stepChoices.key ? stepChoices.looks + 1 : key ? 1 : 0 };
  // No question waits: the next one is new, even with the same answers.
  if (!key) choicesDrawn = "";
  const state = $("tutor").dataset.state ?? "";
  if (offered && room && !(boardQuestion?.current && boardOfferKey(offered) === boardQuestion.offerKey) &&
      restores({ key, looks: stepChoices.looks, showing: Boolean(choicesNow), drawn: choicesDrawn, state })) {
    drawChoices(offered);
  }
}

/**
 * Sends the student's words to the tutor as typed, which judges them as it
 * judges speech, and writes them in the conversation as theirs: `who` is how
 * the line is named. True once they have gone.
 */
async function sendDraft(text: string) {
  const sending = room;
  const button = $("type-send");
  if (!sending || button.disabled) return false;
  button.disabled = true;
  try {
    const delivered = await sendTyped(text, "you_typed");
    if (!delivered || sending !== room) return false;
    if (message.textContent === words("message_failed", sessionLanguage())) showMessage("");
    return true;
  } finally {
    if (sending === room) button.disabled = false;
  }
}

async function sendTyped(text: string, who: string) {
  const sending = room;
  if (!text || !sending || handoff.active || handoff.changing) return false;
  lately = [];
  const transcriptOffer = choicesNow;
  const boardOffer = boardQuestion;
  progressiveBoard?.ask();
  try {
    await sending.localParticipant.sendText(text, { topic: CHAT_TOPIC });
    replies.expect();
    // The session ended while the message was on its way: its words went with it.
    if (sending !== room) return true;
    // Typed words are not transcribed back, so the page writes them itself.
    const line = item(text);
    line.dataset.who = "you";
    line.dataset.name = words(who, sessionLanguage());
    if (transcriptOffer === choicesNow) {
      if (transcriptOffer) answeredChatOffer = transcriptOffer;
      closeChoices();
    }
    boardOffer?.controls.close();
    $("transcript").append(line);
    // Their own message: back to the end, wherever they had scrolled to.
    followTranscript(true);
    return true;
  } catch {
    if (sending !== room) return false;
    const language = sessionLanguage();
    showMessage(words("message_failed", language), "error", language);
    return false;
  }
}

// The tutor describes what to show; the page draws it on the stage, where it
// stays until the next drawing, a new exercise or the end of the session, as
// on the device's panel.
// What the board shows: a drawing's kind, or null when empty.
let boardShows: Visual["kind"] | null = null;
// The words of the exercise drawn on the board now, as plain() leaves them; none with any other drawing.
let boardSays = "";
let progressiveBoard: Board | null = null;
let engineBoard = false;
const boardFocus = setupBoardFocus($, sessionLanguage);
const boardDock = setupBoardDock($, sessionLanguage);
const boardHistory = new BoardHistory(updateBoardPlayback);
// What the student answers on the drawing up (board-answer.ts): the tutor checks it in code.
const boardAnswers = new BoardAnswers({
  enabled: () => progressiveBoard !== null && !engineBoard,
  // Every session on the page is the web's, the team's too: a drawing that takes an
  // answer shows its widget (FIGMA.md D69).
  interactive: () => true,
  language: sessionLanguage,
  say: (key, values) => wordsIn(sessionLanguage(), key, values),
  revision: () => progressiveBoard?.drawn ?? "",
  send: async (answer) => {
    if (!room || !tutorIdentity) return null;
    try {
      const reply = replyOf(await room.localParticipant.performRpc({ destinationIdentity: tutorIdentity, method: ANSWER_RPC, payload: JSON.stringify(answer) }));
      if (reply?.accepted) replies.expect();
      return reply;
    } catch {
      return null;
    }
  },
});
$("board-width").addEventListener("input", () => {
  if (!engineBoard) progressiveBoard?.adjustWidth(Number($("board-width").value));
});

function rememberBoard() {
  const frame = progressiveBoard?.frame(!engineBoard);
  if (frame) boardHistory.record(frame);
}

function updateBoardPlayback(repaint: boolean) {
  const { steps, selected, live, index, timer, speed } = boardHistory;
  const language = sessionLanguage();
  const label = (name: string, values?: Record<string, string | number>) => wordsIn(language, `session.board_${name}`, values);
  $("board-controls").hidden = !steps.length;
  $("board-controls").lang = language;
  $("board-controls").setAttribute("aria-label", label("controls"));
  $("board-focus").setAttribute("aria-label", label("expanded"));
  $("board-focus").lang = language;
  const expand = $("board-focus").open ? "shrink" : "expand";
  for (const [id, key] of [["board-prev", "previous"], ["board-next", "next"], ["board-expand", expand], ["board-speed", "speed"], ["board-print", "print"]]) {
    $(id).setAttribute("aria-label", label(key));
    $(id).title = label(key);
  }
  $("board-live").textContent = label("live");
  for (const option of $("board-speed").options) {
    const speedKey = { "0.5": "speed_half", "1": "speed_normal", "2": "speed_double" }[option.value];
    if (!speedKey) continue;
    option.textContent = label(speedKey);
  }
  $("board-prev").disabled = index < 1 && !(steps.length && !live && !selected);
  $("board-next").disabled = !selected || index >= steps.length - 1;
  $("board-toggle").disabled = steps.length < 2;
  const action = label(timer == null ? "play" : "pause");
  $("board-toggle-label").textContent = action;
  $("board-toggle").dataset.playing = String(timer != null);
  $("board-toggle").setAttribute("aria-label", action);
  $("board-toggle").title = action;
  $("board-live").disabled = !selected;
  $("board-live").hidden = !selected;
  $("board-speed").value = String(speed);
  $("board-position").textContent = steps.length ? label("position", { step: index + 1, total: steps.length }) : "";
  $("board-narration").textContent = selected?.narration || "";
  $("board-narration").hidden = !selected?.narration;
  if (repaint) {
    progressiveBoard?.interrupt();
    const frame = selected ?? live;
    if (frame) drawBoardFrame(frame, Boolean(selected));
    else {
      $("board-adjust").hidden = true;
      $("board-drawing").replaceChildren();
      $("board").hidden = true;
    }
    showStage();
  }
}

$("board-prev").addEventListener("click", () => boardHistory.move(!boardHistory.live && !boardHistory.selected ? 0 : -1));
$("board-next").addEventListener("click", () => boardHistory.move(1));
$("board-toggle").addEventListener("click", () => boardHistory.toggle());
$("board-live").addEventListener("click", () => boardHistory.follow());
$("board-speed").addEventListener("change", () => boardHistory.setSpeed(Number($("board-speed").value)));
$("board-print").addEventListener("click", () => printBoardSteps(boardHistory.notes(), sessionLanguage()));
$("board").addEventListener("click", event => selectVisualPart(event, progressiveBoard));
$("board").addEventListener("keydown", event => selectVisualPart(event, progressiveBoard));

// --- "Actualizar pizarra" -------------------------------------------------------------
//
// Sometimes the board does not follow the tutor to a new exercise by itself, and the student can
// bring it up to date. First with what this page holds, at once: the newest drawing it received,
// drawn again (out of a step it was going back over, as "Volver al directo" does). Then by asking.
// In a session the tutor runs, the tutor, which knows what it drew last and what it is asking
// (board-refresh.ts). In one the engine runs, the platform for its step now, with its exercise put
// on the card even where the page did not hear Aule pose it (posedCard). The child reads what came
// of it on the board's notice.
let reloading = false;
// "Actualizando…" stays this long at the least, so a reload that is done at once is still seen.
const RELOAD_SHOWN_MS = 800;
// What came of it stays this long on the notice.
const RELOADED_SHOWN_MS = 5000;
// The first taps of a session go to the server's log as plain words (sendReport): how often the
// board missed, and what the reload found. Nothing of the child's.
const RELOADS_REPORTED = 3;
let reloadsFor: string | null = null;
let reloadsLeft = 0;

/**
 * Brings the board up to date (above). Says what it found, in plain words for the log, and what
 * became of the board, for the child: null when nobody could be asked.
 */
async function refreshBoard(): Promise<{ note: string; found: Refreshed | null }> {
  const reviewing = boardHistory.selected !== null;
  if (reviewing) boardHistory.follow();
  else if (boardHistory.live) {
    drawBoardFrame(boardHistory.live, false);
    showStage();
  }
  const note = `board reload; ${engineBoard ? "engine" : "tutor"}; reviewing ${reviewing ? "yes" : "no"}`;
  const id = sessionId;
  if (!engineBoard) {
    const tutor = room?.localParticipant;
    if (!tutor || !tutorIdentity || !progressiveBoard) return { note, found: null };
    const destinationIdentity = tutorIdentity;
    const found = await askForTheBoard(payload => tutor.performRpc({
      destinationIdentity, method: REFRESH_RPC, payload, responseTimeout: REFRESH_LIMIT_MS,
    }), progressiveBoard.held);
    return { note: `${note}; answer ${found ?? "none"}`, found };
  }
  if (!id) return { note, found: null };
  try {
    await showStep(id);
  } catch {
    // The platform did not answer: the card stays as it is, and the poll carries on.
    return { note: `${note}; step failed`, found: "unavailable" };
  }
  const waited = id === sessionId && cardWaiting !== null;
  if (waited && cardWaiting) presentCard(cardWaiting);
  return { note: `${note}; card waited ${waited ? "yes" : "no"}`, found: waited ? "sent" : "current" };
}

/** Says it on the board's notice for a moment, unless something that went wrong is there. */
function sayOfReload(key: string) {
  if (!message.hidden && message.dataset.tone === "error") return;
  const language = sessionLanguage();
  showPassingMessage(wordsIn(language, `session.${key}`), language, "info", RELOADED_SHOWN_MS);
}

/** "Actualizar pizarra" in the session's language; "Actualizando…", and not to be pressed, while it works. */
function showReload() {
  const language = sessionLanguage();
  const text = wordsIn(language, reloading ? "session.board_reloading" : "session.board_reload");
  const button = $("board-reload");
  $("board-reload-label").textContent = text;
  button.setAttribute("aria-label", text);
  button.setAttribute("aria-disabled", String(reloading));
  button.lang = language;
}

$("board-reload").addEventListener("click", async () => {
  if (reloading || current() !== "session") return;
  reloading = true;
  showReload();
  const started = performance.now();
  const id = sessionId;
  // On a phone the button is only its icon: while it takes long, the notice has its words.
  const long = setTimeout(() => {
    if (!$("board-reload-label").offsetWidth) sayOfReload("board_reloading");
  }, RELOAD_SHOWN_MS);
  let note = "board reload; error";
  let found: Refreshed | null = "unavailable";
  try {
    ({ note, found } = await refreshBoard());
  } catch {
    // Said below, as any other that could not be.
  }
  clearTimeout(long);
  if (found && id === sessionId && current() === "session") sayOfReload(`board_refresh_${found}`);
  if (reloadsFor !== sessionId) {
    reloadsFor = sessionId;
    reloadsLeft = RELOADS_REPORTED;
  }
  if (reloadsLeft > 0) {
    reloadsLeft -= 1;
    sendReport(note);
  }
  setTimeout(() => {
    reloading = false;
    showReload();
  }, Math.max(0, RELOAD_SHOWN_MS - (performance.now() - started)));
});
onShow("session", showReload);

/**
 * What the stage shows (D30): the camera while it is on, else the ways to take a photo of the
 * homework (D59), else the drawing, a text-only card or the empty stage.
 */
function showStage() {
  const covered = !$("camera-view").hidden || !$("photo-choose").hidden;
  if (["camera", "choose"].includes($("stage").dataset.shows ?? "") !== covered) progressiveBoard?.interrupt();
  // Written on every call, the same value too: the enlarged board (board-focus.ts) closes on these
  // records when a drawing comes without its controls. session-tools.ts reads the old value.
  $("stage").dataset.shows = !$("camera-view").hidden ? "camera" : !$("photo-choose").hidden ? "choose" :
    !$("board").hidden ? "drawing" : !$("card").hidden ? "card" : "face";
  // Beside bars that have the page's four colours, the answers to tap have none (D93).
  $("transcript").toggleAttribute("data-plain", $("board-drawing").querySelectorAll("svg[data-tones]").length > 0);
  if (coaching) showCoach();
  writeOnce();
}

/**
 * A question the board has written is not written again in the conversation (D80): the line that
 * says it is marked, and only out of sight (the style sheet's), so a screen reader follows the
 * conversation as before. It is back in its place, with its «Reportar», once the board goes on to
 * something else, is covered or goes back over an earlier step. While Aule is saying it, its words
 * so far have to be the board's from the first one on; once finished, all of them: «12» is not
 * «12 + 8».
 */
function writeOnce() {
  const written = $("stage").dataset.shows === "drawing" && !boardHistory.selected ? boardSays : "";
  for (const line of $("transcript").querySelectorAll<HTMLElement>('li[data-who="tutor"]')) {
    const said = written && plain(line.textContent);
    line.toggleAttribute("data-on-board", said !== "" && (line.dataset.captioned ? said === written : written.startsWith(said)));
  }
}

function draw(visual: Visual) {
  if (progressiveBoard) progressiveBoard.replace(visual);
  else paintBoard(visual);
}

function paintBoard(visual: Visual, options?: RenderOptions) {
  // Validate even while reviewing. Incoming drawings advance live history,
  // independently of the historical frame the student is reading.
  const drawing = renderVisual(visual, visual.kind === "perimeter" ? { language: sessionLanguage() } : options, sessionLanguage());
  boardAnswers.drawn(visual);
  // An exercise answered on the board has its own card (board-answer.ts), its options the widget's.
  if (boardAnswers.current) {
    boardQuestion?.controls.close();
    boardQuestion = null;
  } else prepareBoardQuestion(visual);
  boardShows = visual.kind;
  boardSays = visual.kind === "exercise" ? plain((visual.lines ?? []).join(" ")) : "";
  if (!boardHistory.selected) drawBoardFrame({ visual, options }, false, drawing);
  showStage();
  // Something new on the board: it comes back big over an approved homework (D59), and open tools
  // go, so the child sees what Aule just put up.
  homework.painted();
  sessionTools.close();
  if ((boardAnswers.current || boardQuestion?.current) && !writing()) boardDock.reveal();
}

/** Mount a single set of native buttons for a live tutor question. Graded cards keep their answer form. */
function prepareBoardQuestion(visual: Visual) {
  const question = !engineBoard && room && exerciseChoices(visual, sessionLanguage());
  const key = question ? JSON.stringify(visual) : "";
  if (boardQuestion?.current && boardQuestion.key === key) return;
  boardQuestion?.controls.close();
  boardQuestion = null;
  if (!question) return;
  const offerKey = boardOfferKey(question.choices);
  // An offer can arrive on either room channel first. Move the same controls,
  // including any pending tap, from the conversation onto the board.
  const chatControls = choicesNow?.boardKey === offerKey ? choicesNow : null;
  const answered = answeredChatOffer?.boardKey === offerKey ? answeredChatOffer : null;
  const controls = chatControls ?? answered ?? choiceControls(question.choices);
  if (chatControls || answered) controls.useBoardLabels(question.choices.options);
  if (controls !== choicesNow) closeChoices();
  choicesNow = null;
  const card = document.createElement("section");
  card.className = "board-question";
  card.lang = sessionLanguage();
  if (visual.title) {
    const heading = document.createElement("h3");
    heading.textContent = visual.title;
    card.append(heading);
  }
  for (const line of question.lines) {
    const prompt = document.createElement("p");
    prompt.textContent = line;
    card.append(prompt);
  }
  const list = document.createElement("ul");
  list.append(controls.item);
  card.append(list);
  boardQuestion = { key, offerKey, controls, card, current: true };
}

let boardControls: (() => void) | undefined;

/** A definition's tap, a ruler to move: what the drawing on the board does on its own, apart from any answer. */
function controlBoard(visual: Visual) {
  boardControls?.();
  const svg = $("board-drawing").querySelector("svg");
  boardControls = svg ? mountControls(svg, visual, { language: sessionLanguage(), ask: (question) => void sendTyped(question, "you") }) : undefined;
}

/** A frame on the board, and on the live drawing the widget to answer it (board-answer.ts). */
function drawBoardFrame(frame: Pick<BoardFrame, "visual" | "options">, reviewing: boolean, drawing?: string) {
  renderBoardFrame(frame, reviewing, drawing);
  controlBoard(frame.visual);
  boardAnswers.shown($("board-drawing"), frame.visual, !reviewing);
}

function renderBoardFrame(frame: Pick<BoardFrame, "visual" | "options">, reviewing: boolean, drawing?: string) {
  const { visual } = frame;
  const options = reviewing && visual.kind === "diagram" ? {
    ...frame.options, language: sessionLanguage(),
    drawParts: changedDiagramParts(visual, boardHistory.steps[boardHistory.index - 1]?.scene),
  } : visual.kind === "perimeter" ? { language: sessionLanguage() } : frame.options;
  const element = $("board-drawing");
  const active = document.activeElement;
  const focused = active && element.contains(active) ? active.getAttribute("data-part") : null;
  if (!reviewing && boardQuestion) {
    if (element.firstElementChild !== boardQuestion.card) element.replaceChildren(boardQuestion.card);
  } else element.innerHTML = drawing ?? renderVisual(visual, options, sessionLanguage());
  const adjust = $("board-adjust");
  adjust.hidden = visual.kind !== "perimeter" || reviewing || engineBoard;
  if (visual.kind === "perimeter" && !adjust.hidden) {
    const { min, max } = perimeterWidths(visual);
    const slider = $("board-width"), value = `${visual.width} ${visual.unit}`;
    adjust.lang = sessionLanguage();
    const widthLabel = adjust.querySelector("label");
    if (widthLabel) widthLabel.textContent = wordsIn(adjust.lang, "session.board_width");
    slider.min = String(min);
    slider.max = String(max);
    slider.value = String(visual.width);
    slider.disabled = min === max;
    slider.setAttribute("aria-valuetext", value);
    $("board-width-value").value = value;
  }
  if (reviewing) {
    for (const part of element.querySelectorAll("[data-part]")) {
      part.setAttribute("tabindex", "-1");
      part.setAttribute("aria-disabled", "true");
    }
  } else if (options && visual.kind !== "perimeter") {
    const hint = document.createElement("figcaption");
    hint.textContent = words("board_hint", options.language);
    element.append(hint);
    if (focused) element.querySelector<HTMLElement>(`[data-part="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
  }
  $("board").hidden = false;
}

/** Whether `shown` (shownAs) is the exercise on the card: its words, or its drawing. */
function cardOwn(shown: string) {
  if (!cardOnScreen) return false;
  return shown === `words:${plain(cardOnScreen.statement)}` || (cardOnScreen.visual != null && shown === shownAs(cardOnScreen.visual));
}

async function onVisual(reader: TextReader, stillInRoom = () => true) {
  try {
    const visual: Visual = JSON.parse(await reader.readAll());
    if (stillInRoom()) displayVisual(visual);
  } catch {
    // A description this page cannot draw is skipped; the voice carries on.
  }
}

function displayVisual(visual: Visual) {
  const shown = shownAs(visual);
  const waited = cardWaiting;
  aulePosed(shown);
  // Aule posed the exercise the card waited for: the card shows its words, the board its drawing.
  if (waited && !cardWaiting) return;
  // The exercise in hand, shown again: the board goes back to it, and the card's words are not
  // written there a second time. Any other exercise Aule shows is drawn: an example with other
  // numbers, or the one it is talking about now.
  if (cardOnScreen && cardOwn(shown)) return boardToCard(cardOnScreen);
  draw(visual);
}

/**
 * What the board holds all through a session on a script (an experiment), whose
 * tutor draws nothing. It is said in the tutor's attributes, not sent once as a
 * drawing is, so a page that reloads has it back.
 */
function keepCard(card = "") {
  if (!card || card === cardKept) return;
  cardKept = card;
  try {
    displayVisual(JSON.parse(card));
  } catch {
    // As in onVisual: what this page cannot draw is skipped; the voice carries on.
  }
}

function watchTutor(participant: Participant) {
  if (participant.kind !== ParticipantKind.AGENT) return;
  clearTimeout(tutorTimer);
  tutorGone.back();
  tutorIdentity = participant.identity;
  if (participant.attributes[BOARD_RPC] === "1") progressiveBoard?.enable();
  if (!tutorCame) tutorArrived();
  const state = participant.attributes[AGENT_STATE] ?? "initializing";
  if (state === "speaking") tutorHeard();
  setTutorState(state);
  // A tutor that looks at a photo the child chose says so (contracts/photo).
  const pictures = participant.attributes["aule.photos"];
  usePhotos(participant.attributes[SHOW_WORK] === "rpc", pictures === "stream", pictures === "none");
  keepCard(participant.attributes["aule.card"]);
  const readsHomework = participant.attributes[HOMEWORK_ATTRIBUTE] === "1";
  if (homeworkReady !== readsHomework) {
    homeworkReady = readsHomework;
    // A change of tutor must not turn a still photo into a live publication.
    if (aiming && !showing) void stopAiming();
  }
  if (homeworkReady) void homework.ready();
  showTutorBuild(participant);
  const manual = participant.attributes[TURNS] === "manual";
  const ready = state !== "initializing";
  if (room && manual && ready) handoff.update(room, participant.identity, participant.attributes[TEACHER]);
  if (manual === manualTurns && ready === tutorReady) return;
  manualTurns = manual;
  tutorReady = ready;
  talking = false;
  showTalk();
  // «Mostrar mi tarea» shows once the tutor is ready to look.
  if (room) showCamera();
  syncMicrophone();
}

// While the connection is down the tutor neither hears nor is heard, and the
// last state it reported would be shown as if it were still true.
async function showConnection(lost: boolean) {
  const connectedRoom = room;
  if (lost) {
    connectionLost = true;
    handoff.disconnect();
    progressiveBoard?.suspend();
    turnGeneration += 1;
    // Mute locally before any RPC: a signalling outage need not stop media.
    room?.localParticipant.setMicrophoneEnabled(false).catch(() => undefined);
    stopTalking("cancel_turn");
    showTalk();
    return setTutorState("reconnecting");
  }
  const generation = turnGeneration;
  if (connectionLost) {
    await talkStarted;
    if (room !== connectedRoom || generation !== turnGeneration) return;
    // A short signalling interruption may not trigger the agent's departure
    // handler. Clear its partial turn before another press can begin.
    if (manualTurns && tutorIdentity) await turn("cancel_turn").catch(() => undefined);
    if (room !== connectedRoom || generation !== turnGeneration) return;
    connectionLost = false;
  }
  showTalk();
  syncMicrophone();
  const tutor = [...(room?.remoteParticipants.values() ?? [])].find(
    (participant) => participant.kind === ParticipantKind.AGENT,
  );
  if (tutor) watchTutor(tutor);
  else if (tutorCame) tutorLeft();
  else setTutorState("left");
}

// The tutor is not in the room: its tile says so, and the page asks the
// platform until it comes back or the session is closed.
function tutorLeft() {
  handoff.reset();
  setTutorState("left");
  tutorGone.left();
}

// Someone left the session's room. A tutor that left while another is in the
// room (one that came back before this one's departure was seen) is served by
// that other one.
function tutorDeparted(connectedRoom: SessionRoom, participant: Participant) {
  if (participant.kind !== ParticipantKind.AGENT) return;
  const remaining = [...connectedRoom.remoteParticipants.values()]
    .find((other) => other.kind === ParticipantKind.AGENT && other.identity !== participant.identity);
  if (remaining) watchTutor(remaining);
  else tutorLeft();
}

// At home there is a television and other people. The browser's own clean-up
// costs nothing; voice isolation only acts where the system has it. A05 and the
// session ask for the same microphone, since the session's is A05's.
const MICROPHONE = { echoCancellation: true, noiseSuppression: true, autoGainControl: true, voiceIsolation: true };

// The track can exist before publication shows it in the room. Keep its owner and
// a way to stop it through that gap, even if the browser or LiveKit takes its time.
let microphoneOpening: { room: SessionRoom; promise: Promise<void>; stop(): void } | null = null;

/**
 * The session's microphone, published and closed, so that holding the talk button only opens it:
 * the track A05 checked, or one asked for now where there is none (a session picked up again, a
 * microphone turned on after joining by typing). Rejects with the browser's own error when it
 * gives no microphone.
 */
function ensureMicrophone(connected: SessionRoom): Promise<void> {
  if (room !== connected) return Promise.resolve();
  if (microphoneOpening?.room === connected) return microphoneOpening.promise;
  const published = connected.localParticipant.getTrackPublication(Track.Source.Microphone);
  if (published?.track && published.track.mediaStreamTrack.readyState === "live") return Promise.resolve();
  let track = heldMicrophone;
  heldMicrophone = null;
  const promise: Promise<void> = (async () => {
    try {
      // A microphone that ended (unplugged, or taken back by the browser) is published again.
      if (published?.track) await connected.localParticipant.unpublishTrack(published.track);
      if (room !== connected) return;
      if (track?.readyState !== "live") [track = null] = (await navigator.mediaDevices.getUserMedia({ audio: MICROPHONE })).getAudioTracks();
      if (track?.readyState !== "live") throw new DOMException("no microphone", "NotFoundError");
      // Closed until a press opens it: nothing of the room is heard before.
      track.enabled = false;
      if (room !== connected) return track.stop();
      const publication = await connected.localParticipant.publishTrack(track, { source: Track.Source.Microphone });
      await publication.mute();
    } catch (error) {
      track?.stop();
      throw error;
    }
  })().finally(() => {
    // Run after assignment even if the browser throws synchronously, and leave
    // any subsequent room's request alone.
    if (microphoneOpening?.promise === promise) microphoneOpening = null;
  });
  microphoneOpening = { room: connected, promise, stop: () => track?.stop() };
  return promise;
}

// Open only when the tutor is there and turns end by themselves; with a talk
// button the microphone is closed between turns.
function syncMicrophone(): Promise<unknown> | undefined {
  // A microphone on its way in is waited for: the room opens that one, not a second of its own.
  const active = room;
  if (active && microphoneOpening?.room === active) {
    const refresh = () => room === active ? syncMicrophone() : undefined;
    return microphoneOpening.promise.then(refresh, refresh);
  }
  return room?.localParticipant.setMicrophoneEnabled(!connectionLost && wanted.mic && tutorReady && !manualTurns);
}

// Safari before 15.4 has no dvh: there the session's screen is the window's inner height, kept as
// it changes (the style sheet's --viewport), so the bar to talk is never under the browser's toolbar.
if (typeof CSS !== "undefined" && !CSS.supports("height", "100dvh")) {
  const fit = () => document.documentElement.style.setProperty("--viewport", `${innerHeight}px`);
  fit();
  addEventListener("resize", fit);
}

// A student who joined by typing can turn the microphone on explicitly.
function showTalk() {
  // Before the tutor says how its turns go the bar is there already, saying where Aule is (D90):
  // nothing moves when it comes. Not while Aule did not arrive: the card says that.
  const holdToTalk = wanted.mic && (manualTurns || (!tutorReady && !tutorLate));
  $("talk").hidden = !holdToTalk;
  $("mic").hidden = holdToTalk || !tutorReady;
  // Then the talk button is the wide bar under the board (style.css).
  document.querySelector("main")?.classList.toggle("push-to-talk", holdToTalk);
  $("talk").disabled = !wanted.mic || !tutorReady || connectionLost || closingTurn || handoff.changing;
  $("talk").setAttribute("aria-pressed", String(talking));
  // The line under Aule's face follows the hold, «Tu turno», then «Te escucho», and so do the
  // bar's own words (labelTalk), which are in a span of their own: the level is next to it.
  setTutorState();
  showCoach();
}

// --- The talk button's coach (a web-only state of the talk button) -------------
//
// On a first run the empty board explains how to talk until the student holds
// the button long enough to speak. A short tap gets a hint up to three times per session.
// What the button sends does not change. The line is a status, in the
// student's language, never hidden, only empty.

const COACH_DONE_MS = 2000;
const TAP_HINT_MS = 4000;
const TAP_HINTS = 3;
let coaching = false;
// A passing line (a tap's hint, or «Eso es.») over the coach's own, and how many taps were hinted.
let coachHint: string | null = null;
let coachTimer = 0;
let taps = 0;

function showCoach() {
  // An alert or camera instructions take precedence. The hint's own timer keeps running.
  const ready = manualTurns && tutorReady && wanted.mic && !connectionLost && !aiming;
  // Only passing tips can float over an exercise. The first-run tip could stay there indefinitely.
  const intro = coaching && $("stage").dataset.shows === "face" && $("card").hidden && $("homework-review").hidden;
  const key = ready && message.hidden && !$("camera-aim").textContent ? (coachHint ?? (intro ? "coach" : "")) : "";
  const line = $("talk-coach");
  const text = words(key, sessionLanguage());
  if (line.textContent !== text) write(line, text);
}

function coachSays(key: string, ms: number) {
  clearTimeout(coachTimer);
  coachHint = key;
  coachTimer = setTimeout(() => {
    coachHint = null;
    showCoach();
  }, ms);
  showCoach();
}

/** Looks at a hold of the talk button once it is let go: `voiced` is null when nothing could measure it. */
function coachAfter(held: number, voiced: boolean | null) {
  if (isTap(held, voiced === true)) {
    if (taps < TAP_HINTS) {
      taps += 1;
      coachSays("coach_tap", TAP_HINT_MS);
    }
    return;
  }
  if (coaching && held >= COACH_HOLD_MS && voiced !== false) {
    coaching = false;
    coachSays("coach_done", COACH_DONE_MS);
  }
}

function stopCoach() {
  clearTimeout(coachTimer);
  coachHint = null;
  coaching = false;
  taps = 0;
}

// While the button is held, a bar in it follows the microphone's level: the
// session's own track, measured in this browser as A05's is.
let heldAt = 0;
// Whether the hold had a voice in it; null when nothing measured it.
let talkVoice: boolean | null = null;
let talkMeter: Meter = null;

function startTalkMeter() {
  stopTalkMeter();
  const track = room?.localParticipant.getTrackPublication(Track.Source.Microphone)?.track?.mediaStreamTrack;
  if (!track) return;
  talkMeter = startMeter(new MediaStream([track]), $("talk-bar"), (level) => {
    if (level >= VOICE) talkVoice = true;
  });
  if (talkMeter && talkVoice === null) talkVoice = false;
}

function stopTalkMeter() {
  stopMeter(talkMeter);
  talkMeter = null;
  $("talk-bar").style.width = "0%";
}

function turn(method: string) {
  if (!room || !tutorIdentity) return Promise.reject(new Error("No active tutor"));
  return room.localParticipant.performRpc({ destinationIdentity: tutorIdentity, method, payload: handoff.turn });
}

async function startTalking() {
  if (handoff.pending || handoff.changing) return;
  if (!room || !manualTurns || talking || !wanted.mic || !tutorReady || !tutorIdentity || connectionLost || closingTurn) return;
  const speaking = room;
  // Safari on iPhone and iPad can leave the tutor's voice silent once the
  // microphone has gone on and off, while the tutor still hears (2026-12-01, an
  // iPad). Every press of the button is a tap, where audio may start again.
  Promise.resolve().then(() => speaking.startAudio()).catch(() => undefined);
  if (sounds && sounds.state !== "running") sounds.resume().catch(() => undefined);
  if (!handoff.active) progressiveBoard?.ask();
  const generation = ++turnGeneration;
  replies.hold();
  stopClip();
  talking = true;
  // Keep even a long press within the bridge's ten second phrase.
  if (handoff.active) teacherTimer = window.setTimeout(() => void stopTalking(), 9300);
  heldAt = performance.now();
  talkVoice = null;
  heldLines = [];
  showTalk();
  talkStarted = (async () => {
    // What a failed press is about: the microphone, or telling the tutor.
    let asking = "microphone";
    try {
      // Published since the session joined; a press asks only where that failed or it ended.
      await ensureMicrophone(speaking);
      if (room !== speaking || generation !== turnGeneration || !talking || connectionLost) return false;
      await speaking.localParticipant.setMicrophoneEnabled(true);
      if (room !== speaking || generation !== turnGeneration || !talking || connectionLost) {
        await speaking.localParticipant.setMicrophoneEnabled(false);
        return false;
      }
      asking = "tutor";
      await turn("start_turn");
      if (generation === turnGeneration && talking) startTalkMeter();
      return room === speaking && generation === turnGeneration && !connectionLost;
    } catch (error) {
      await speaking.localParticipant.setMicrophoneEnabled(false).catch(() => undefined);
      if (room !== speaking || generation !== turnGeneration) return false;
      turnGeneration += 1;
      talking = false;
      stopTalkMeter();
      showTalk();
      // A tutor that does not answer the press will not answer the turn either.
      if (asking === "tutor") replies.expect();
      if (!connectionLost) {
        // For the log, the error's kind only: which half failed and its name or code.
        report(`talk not started: ${asking} ${errorText(error, "name") ?? "Error"} ${Reflect.get(Object(error), "code") ?? ""}`);
        const language = sessionLanguage();
        // A microphone the browser did not give is said as A05 says it, not as the tutor's silence.
        // It passes: the line floats over the board (D58), and the next press may well work.
        showPassingMessage(words(asking === "microphone" ? micProblem(errorText(error, "name")) : "talk_not_started", language), language);
      }
      return false;
    }
  })();
  await talkStarted;
}

async function stopTalking(method = "end_turn") {
  clearTimeout(teacherTimer);
  if (!talking) return;
  talking = false;
  closingTurn = true;
  const generation = turnGeneration;
  // Let go: the coach looks at the hold as it was, before the tail.
  if (method === "end_turn") {
    const held = performance.now() - heldAt;
    coachAfter(held, talkVoice);
    // Counted from here, and not once the tutor took the turn: one that cannot run never does.
    if (!handoff.active) replies.expect(held);
  }
  stopTalkMeter();
  showTalk();
  const speaking = room;
  if (method !== "end_turn") speaking?.localParticipant.setMicrophoneEnabled(false).catch(() => undefined);
  try {
    if (method === "end_turn") await new Promise((done) => setTimeout(done, TALK_TAIL_MS));
    // Releasing the button closes capture even if the start RPC is still slow.
    await speaking?.localParticipant.setMicrophoneEnabled(false).catch(() => undefined);
    if (!await talkStarted) return;
    if (!speaking || speaking !== room || generation !== turnGeneration || connectionLost) return;
    await turn(method);
  } catch {
    if (method === "end_turn" && !connectionLost && room === speaking) {
      const language = sessionLanguage();
      showPassingMessage(words("turn_unheard", language), language);
    }
  } finally {
    await speaking?.localParticipant.setMicrophoneEnabled(false).catch(() => undefined);
    if (room === speaking) {
      closingTurn = false;
      showTalk();
    }
  }
}

/**
 * The camera on the stage while it is on: the one the child is pointing, which
 * nobody else sees until «Listo», or the camera a tutor that takes no pictures
 * watches. «Mostrar mi tarea» shows once the tutor is ready; while the child
 * aims, «Listo» and «Cancelar» take its place.
 */
function showCamera() {
  const publication = room?.localParticipant.getTrackPublication(Track.Source.Camera);
  // A camera that was stopped is off, even while its publication is still being taken back.
  const on = !!publication?.track && !publication.isMuted && publication.track.mediaStreamTrack?.readyState !== "ended";
  const shown = aimTrack ?? (on ? publication.track : null);
  if (shown) shown.attach($("camera"));
  updateCameraSend();
  $("camera-view").hidden = !shown;
  showStage();
  const busy = handoff.active || handoff.changing;
  $("cam").hidden = noPictures || !tutorReady || aiming || busy;
  $("upload").hidden = !uploads || !tutorReady || aiming || busy;
  writeWords($("upload-words"), "upload_photo");
  $("upload").disabled = showing;
  if (photos) {
    // An action, not a switch: it opens the camera, with its icon.
    $("cam").removeAttribute("aria-pressed");
    $("cam").removeAttribute("lang");
    const label = document.createElement("span");
    writeWords(label, "show_work");
    $("cam").replaceChildren(iconOf("videocam"), label);
    $("cam").disabled = showing;
  } else {
    // Nothing is filmed for a room the tutor has not reached.
    $("cam").disabled = !tutorCame;
    $("cam").removeAttribute("lang");
    setToggle($("cam"), "camera", on);
  }
}

// With a tutor that takes pictures, nothing is filmed between them. The camera
// never goes on by itself: not as the session joins, nor as the tutor comes in
// or says how it works, since a tutor says it takes pictures only at the end
// of its start-up, and until then every tutor looks like one that takes none.
// It goes on when the child asks: «Mostrar mi tarea», or, with a tutor that
// takes no pictures, the session's «Cámara» once the tutor is in.
function usePhotos(on: boolean, uploading = false, none = false) {
  uploads = uploading;
  if (!room || (on === photos && none === noPictures)) return;
  noPictures = none;
  photos = on;
  if (on && !showing) room.localParticipant.setCameraEnabled(false).then(showCamera, showCamera);
  else showCamera();
}

// The tutor is in: the clock shows, the session's «Cámara» can be pressed, and
// a session that said Aule did not arrive says what it says when Aule does.
function tutorArrived() {
  tutorCame = true;
  $("clock").hidden = false;
  hideKeepingFocus($("retry-session"), $("session-title"));
  if (tutorLate) {
    tutorLate = false;
    showIntro();
  }
  if (room) showCamera();
}

// Aule did not arrive in time: its tile says so, the line under SE01's title
// says it is nobody's fault, and «Intentar otra vez» goes back to A05.
function tutorMissing() {
  if (!room || tutorCame) return;
  // The title says what happened: on it, a screen reader hears it again, as on A05's web-only state.
  const title = $("session-title");
  const focused = document.activeElement === title;
  tutorLate = true;
  setTutorState("missing");
  // The bar to talk, which said that Aule was on its way, goes: the card says what happened.
  showTalk();
  showIntro();
  if (focused) {
    title.blur();
    title.focus({ preventScroll: true });
  }
  writeWords($("retry-session"), "retry");
  $("retry-session").hidden = false;
}

/**
 * The session's title, the line under it and the words behind the card's (i). The title is SE01's
 * «La sesión empezó.», or on a first run A16's «Hola, soy Aule», in the student's language. While
 * Aule does not arrive it is «Aule no pudo llegar», with «No es tu culpa.» under it (a web-only
 * state): that line is a status, never hidden, only empty, so that Aule not arriving is said once,
 * and politely, and it says nothing else.
 *
 * What the card has to say of Aule is behind its (i) (card-info.ts, D84): on a first run A16's
 * «Soy tu tutor. Soy una inteligencia artificial.» and «Tu papá o mamá recibe un resumen de lo que
 * hacemos.», true for every family since the home shows a summary of each session (D35); and in
 * their place, in any session, the standing notices Aule says in a first meeting (notices.ts, D83),
 * as they come, so nothing is said twice. A16's words wait for Aule: while it does not arrive
 * there is no (i).
 */
function showIntro(starting: boolean | "returned" = false) {
  if (tutorLate) {
    write($("session-title"), recoveryText(tutorCame ? "silent_title" : "missing_title"));
    write($("session-intro"), recoveryText(tutorCame ? "tutor_silent" : "tutor_missing"));
  } else {
    if (firstSession) writeWords($("session-title"), "intro_title");
    // SE01's «La sesión empezó.», in the student's language too.
    else write($("session-title"), recoveryText("started"));
    write($("session-intro"), "", "es");
  }
  const told = notices.shown();
  const own = firstSession ? ["intro_line", "intro_parent"].map((key) => words(key, sessionLanguage())) : [];
  cardInfo.show(tutorLate ? [] : told.length > 0 ? told : own);
  // Aule not arriving is the card's first thing to read: its title is set in ink (the style sheet's).
  $("avatar-card").toggleAttribute("data-late", tutorLate);
  const brief = !firstSession && !tutorLate;
  $("avatar-card").toggleAttribute("data-brief", brief);
  const back = starting === "returned";
  if (starting && (brief || (back && !tutorLate))) {
    const joined = room;
    const line = $("tutor-state");
    const cue = back ? "teacher_back" : "started";
    // The heading names the session. A return to Aule is announced here
    // once, without covering the work on the board or replacing an alert.
    if (back) line.removeAttribute("aria-live");
    else line.setAttribute("aria-live", "off");
    line.dataset.cue = cue;
    write(line, back ? words("teacher_back", sessionLanguage()) : recoveryText("started"));
    setTimeout(() => {
      if (room !== joined || line.dataset.cue !== cue) return;
      delete line.dataset.cue;
      setTutorState();
    }, 2400);
  }
}

// Metadata can give a phone its video dimensions before it has a frame to copy.
// Listen for playback too: loadeddata alone may be skipped in data saver mode.
function cameraHasFrame() {
  const video = $("camera");
  return video.readyState >= video.HAVE_CURRENT_DATA && video.videoWidth > 0 && video.videoHeight > 0;
}

function updateCameraSend() {
  if (aimTrack && !showing) $("cam-send").disabled = homeworkReady && !cameraHasFrame();
}

for (const event of ["loadeddata", "canplay", "playing", "resize", "emptied"]) {
  $("camera").addEventListener(event, updateCameraSend);
}

// «Mostrar mi tarea» in two steps (D31). First the camera turns on and the stage
// shows what it sees, on this device only: the child points it at their work.
// This may be the first time the browser is asked for the camera, and it is the
// only time in the two steps: «Listo» publishes this same track, since a phone
// that holds the camera may refuse a second ask. What the browser says is said
// as such (first-steps.js cameraProblem).
async function aimCamera() {
  if (showing || aiming || !room || !tutorIdentity) return;
  const aimed = room;
  aiming = true;
  showMessage("");
  // «La cámara se apagó.» from the last wait goes as the camera is asked for again.
  clearTimeout(aimNoteTimer);
  writeWords($("camera-aim"), "");
  let track;
  try {
    track = await createLocalVideoTrack(CAMERA);
  } catch (error) {
    if (room !== aimed || !aiming) return;
    aiming = false;
    cameraTrouble(errorText(error, "name"));
    if (room) showCamera();
    return;
  }
  // The session ended while the browser asked: the camera goes off at once.
  if (room !== aimed || !aiming) {
    track.stop();
    return;
  }
  aimTrack = track;
  clearTimeout(aimNoteTimer);
  writeWords($("camera-aim"), "camera_aim");
  writeWords($("cam-send"), "camera_send");
  writeWords($("cam-cancel"), "camera_cancel");
  $("cam-send").hidden = false;
  $("cam-cancel").hidden = false;
  showCamera();
  // The coach waits while the child aims (showCoach): its shelf leaves «Listo» in sight.
  showCoach();
  // The keyboard's place is the line that says what to do, right before «Listo» in
  // the order: not «Listo» itself, where Space, the talk key, would send a picture.
  // «Listo» is scrolled into sight, clear of the fixed talk button's shelf.
  $("camera-aim").focus({ preventScroll: true });
  $("cam-send").scrollIntoView({ block: "nearest" });
  aimTimer = setTimeout(() => stopAiming({ waited: true }), AIM_MS);
}

// Where the keyboard goes once the camera is off: the talk button, which Space
// holds, or with an open microphone «Mostrar mi tarea»; the title when neither
// can take it now. Never «Listo» or «Cancelar», which are gone.
function focusTalk() {
  const to = [manualTurns ? $("talk") : null, $("cam")].find((one) => one && !one.hidden && !one.disabled);
  (to ?? $("session-title")).focus({ preventScroll: true });
}

/**
 * Turns off the camera the child was pointing: never published after
 * «Cancelar» or the wait, and taken back after «Listo»'s picture, also one
 * still on its way to the room (livekit-client's unpublishTrack waits for the
 * publish it is part of). The keyboard's place, if it was on the camera's row
 * (or lost as «Listo» went dashed), goes back to talking (focusTalk).
 * `waited`: the 30 s are over, and the line says the camera went off, for a moment.
 */
async function stopAiming({ waited = false } = {}) {
  clearTimeout(aimTimer);
  aiming = false;
  const placed = [document.body, $("camera-aim"), $("cam-send"), $("cam-cancel")].some(element => element === document.activeElement);
  const track = aimTrack;
  aimTrack = null;
  writeWords($("camera-aim"), waited ? "camera_off" : "");
  if (waited) {
    aimNoteTimer = setTimeout(() => {
      writeWords($("camera-aim"), "");
      showCoach();
    }, PASSING_MS);
  }
  if (room) {
    showCamera();
    showCoach();
    if (placed) focusTalk();
  }
  hideKeepingFocus($("cam-send"), $("session-title"));
  hideKeepingFocus($("cam-cancel"), $("session-title"));
  if (track) {
    if (sent?.track === track) {
      const taken = sent.room;
      sent = null;
      await taken.localParticipant.unpublishTrack(track).catch(() => undefined);
    }
    track.stop();
    track.detach($("camera"));
  }
  if (room) showCamera();
}

// «Listo»: the tutor is asked at once to look, as one tap did before, and the camera
// stays on a moment so the child sees what was shown, then goes off. A tutor that
// takes photos (contracts/photo) gets the picture the child sees as they press, and
// the camera is not published: its first frame could take longer to reach the tutor
// than the tutor waits for it, and the child was asked to try again with the work in
// plain sight. For any other tutor, or while the camera has no picture here yet, the
// camera is published and the tutor takes the first frame that arrives after the
// request (apps/agent camera.py).
async function showWork() {
  if (!aiming || showing || !aimTrack || !room || !tutorIdentity) return;
  const sending = room;
  const track = aimTrack;
  const video = $("camera");
  showing = true;
  // The wait is over once the picture is on its way, and the picture is not taken
  // back: neither «Listo» nor «Cancelar» can be pressed while it goes.
  clearTimeout(aimTimer);
  $("cam-send").disabled = true;
  $("cam-cancel").disabled = true;
  writeWords($("camera-aim"), "showing_work");
  showMessage("");
  try {
    let request = { method: "show_work", payload: "" };
    if (uploads && cameraHasFrame()) {
      const still = photoCanvas(document, video, video.videoWidth, video.videoHeight);
      request = { method: "show_photo", payload: await streamPhoto(sending, still) };
    } else {
      sent = { track, room: sending };
      // A publish that fails left nothing in the room to take back.
      await sending.localParticipant.publishTrack(track, { source: Track.Source.Camera }).catch((error) => {
        if (sent?.track === track) sent = null;
        throw error;
      });
    }
    // The camera went off while its picture was on its way (the session ended): the
    // tutor is not asked to look at it.
    if (!aiming || aimTrack !== track || room !== sending) return;
    // The default timeout on purpose: the tutor waits up to two seconds for a
    // frame, and a shorter limit here would cut that wait.
    const seen = await sending.localParticipant.performRpc({ destinationIdentity: tutorIdentity, ...request });
    if (seen !== "ok") throw new Error("no frame");
    // The session ended while the tutor looked: its conversation went with it.
    if (room !== sending) return;
    // The tutor hears a fixed line for this; the page writes the same one.
    const line = item("");
    writeWords(line, "shown_work");
    line.dataset.who = "you";
    line.dataset.name = words("you", sessionLanguage());
    $("transcript").append(line);
    followTranscript(true);
    await new Promise((resolve) => setTimeout(resolve, SHOWN_MS));
  } catch {
    const language = sessionLanguage();
    if (room === sending) showPassingMessage(words("camera_unseen", language), language);
  } finally {
    if (room === sending) {
      showing = false;
      $("cam-send").disabled = false;
      $("cam-cancel").disabled = false;
      await stopAiming();
    }
  }
}

// A photo upright, as its camera took it. Safari before 17 knows only "none"
// and "flipY" and rejects "from-image" with a TypeError: there the photo is
// decoded as that browser decodes it by default.
async function decodePhoto(file: Blob) {
  try {
    return await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    return createImageBitmap(file);
  }
}

/**
 * Sends a photo's RGBA pixels to the tutor as a byte stream (contracts/photo), so the tutor never
 * reads an image format; resolves to the stream's id, which the request about it names.
 */
async function streamPhoto(sending: SessionRoom, canvas: HTMLCanvasElement) {
  const drawing = canvas.getContext("2d");
  if (!drawing || !tutorIdentity) throw new Error("No photo to send");
  const pixels = drawing.getImageData(0, 0, canvas.width, canvas.height).data;
  const writer = await sending.localParticipant.streamBytes({
    topic: PHOTO_TOPIC,
    attributes: { width: String(canvas.width), height: String(canvas.height) },
    destinationIdentities: [tutorIdentity],
    totalSize: pixels.byteLength,
  });
  await writer.write(new Uint8Array(pixels.buffer));
  await writer.close();
  return writer.info.id;
}

// «Subir una foto»: a photo the child already has. The page decodes it here, makes
// it fit the same size as a homework photo and sends its RGBA pixels to the tutor as a
// byte stream, so the tutor never reads an image format; then it asks the tutor to
// look, as «Listo» does for the camera (contracts/photo). Nothing is kept.
async function sendPhoto(file?: File) {
  if (!file || showing || !room || !tutorIdentity || !uploads) return;
  const sending = room;
  showing = true;
  $("upload").disabled = true;
  showMessage("");
  try {
    const picture = await decodePhoto(file);
    let canvas;
    try {
      if (room !== sending) return;
      canvas = photoCanvas(document, picture, picture.width, picture.height);
    } finally {
      picture.close();
    }
    const stream = await streamPhoto(sending, canvas);
    if (room !== sending) return;
    const seen = await sending.localParticipant.performRpc({
      destinationIdentity: tutorIdentity,
      method: "show_photo",
      payload: stream,
    });
    if (seen !== "ok") throw new Error("no photo");
    if (room !== sending) return;
    const line = item("");
    writeWords(line, "shown_work");
    line.dataset.who = "you";
    line.dataset.name = words("you", sessionLanguage());
    $("transcript").append(line);
    followTranscript(true);
  } catch {
    const language = sessionLanguage();
    if (room === sending) showPassingMessage(words("photo_unseen", language), language);
  } finally {
    if (room === sending) {
      showing = false;
      $("upload-file").value = "";
      showCamera();
    }
  }
}

async function join(session: Session, signal: AbortSignal, { resumed = false } = {}) {
  // The clock shows once the tutor is in, counting to the same deadline: it may
  // come in while the room connects.
  tutorCame = false;
  tutorLate = false;
  tutorVoiceCame = false;
  reportsLeft = MAX_REPORTS;
  liveKitNotes = LIVEKIT_NOTES;
  $("clock").hidden = true;
  $("retry-session").hidden = true;
  // A session carried on after a reload has had its first turns already.
  firstSession = !resumed && firstRun();
  notices.clear();
  coaching = firstSession;
  // A run of right answers is a session's own, and so is a first meeting, which its steps say.
  answerStreak = 0;
  firstMeeting = false;
  sessionWords();
  const connection = roomConnection();
  room = new Room({
    ...connection.options,
    adaptiveStream: true,
    dynacast: true,
    audioCaptureDefaults: MICROPHONE,
    videoCaptureDefaults: CAMERA,
    // On an iPhone or an iPad the tutor's voice goes through the page's own
    // Web Audio, the one its chimes play in, which the person's tap started:
    // on iPadOS 15 the chime sounded while the call's <audio> stayed silent
    // (2026-12-01). LiveKit then mutes the element and plays the voice there.
    webAudioMix: appleTouch() && sounds ? { audioContext: sounds } : false,
  });

  const connectedRoom = room;
  const inRoom = <Args extends unknown[]>(handler: (...args: Args) => void) => (...args: Args) => {
    if (room === connectedRoom) return handler(...args);
  };
  engineBoard = session.engine === true;
  const surface = new Board({
    paint: paintBoard, language: sessionLanguage, display: displayVisual,
    reviewed: () => boardHistory.selected, changed: rememberBoard,
    pause: () => { if (boardHistory.timer != null) boardHistory.toggle(); },
    resume: frame => {
      boardHistory.selected = null;
      boardHistory.live = null;
      paintBoard(frame.visual, frame.options);
    },
    follow: () => boardHistory.follow(),
    clear: () => clearCardDrawing(),
    canApply: () => !talking && (manualTurns || !connectedRoom.localParticipant.isSpeaking),
    answer: () => boardAnswers.response(),
    refused: revision => boardAnswers.refused(revision),
    visible: () => room === connectedRoom && !connectionLost && !document.hidden &&
      current() === "session" && Boolean($("camera-view").hidden) && !homework.covering(),
  });
  progressiveBoard = surface;
  const isTutor = (identity: string) => room === connectedRoom &&
    connectedRoom.remoteParticipants.get(identity)?.kind === ParticipantKind.AGENT &&
    (!tutorIdentity || identity === tutorIdentity);
  void loadMaps();
  registerBoard(connectedRoom, surface, isTutor, { get exerciseOptions() { return !engineBoard; } });
  let localSpeaking = false;
  room
    .on(RoomEvent.AudioPlaybackStatusChanged, () => {
      if (room === connectedRoom) $("enable-playback").hidden = connectedRoom.canPlaybackAudio;
    })
    .on(RoomEvent.ActiveSpeakersChanged, participants => {
      const speaking = participants.some(p => p.identity === connectedRoom.localParticipant.identity);
      if (room === connectedRoom && !manualTurns && speaking && !localSpeaking) surface.ask();
      localSpeaking = speaking;
      if (room === connectedRoom && appleTouch()) heardTutor(participants.some(p => p.kind === ParticipantKind.AGENT));
    })
    .on(RoomEvent.ParticipantConnected, inRoom(watchTutor))
    .on(RoomEvent.ParticipantAttributesChanged, inRoom((_changed, participant) => watchTutor(participant)))
    .on(RoomEvent.ParticipantDisconnected, inRoom((participant) => tutorDeparted(connectedRoom, participant)))
    .on(RoomEvent.TrackSubscribed, inRoom((track, _publication, participant) => {
      if (track.kind !== Track.Kind.Audio) return;
      const tutor = participant?.kind === ParticipantKind.AGENT;
      // Said before anything that could fail: the log knows the voice came.
      if (tutor) {
        tutorVoiceCame = true;
        report("tutor voice received");
      }
      const voice = attachVoice(track);
      $("audio").append(voice);
      if (tutor) {
        followVoice(track);
        reportVoice(voice, connectedRoom);
      }
    }))
    .on(RoomEvent.TrackSubscriptionFailed, inRoom((_sid, participant, reason) => {
      if (participant?.kind === ParticipantKind.AGENT) report(`tutor voice failed ${reason ?? "unknown"}`);
    }))
    .on(RoomEvent.TrackUnsubscribed, inRoom((track, _publication, participant) => {
      track.detach().forEach((el) => el.remove());
      if (track.kind === Track.Kind.Audio && participant?.kind === ParticipantKind.AGENT) forgetVoice();
    }))
    .on(RoomEvent.LocalTrackPublished, inRoom(showCamera))
    .on(RoomEvent.TrackMuted, inRoom(showCamera))
    .on(RoomEvent.TrackUnmuted, inRoom(showCamera))
    .on(RoomEvent.Reconnecting, inRoom(() => showConnection(true)))
    .on(RoomEvent.SignalReconnecting, inRoom(() => showConnection(true)))
    .on(RoomEvent.Reconnected, inRoom(() => {
      void showConnection(false);
      if (homeworkReady) void homework.syncReading();
    }))
    .on(RoomEvent.Disconnected, (reason) => {
      if (room !== connectedRoom) return;
      const id = sessionId;
      // The end screen waits on why while the page asks the platform.
      leave(recoveryText("checking"), recoveryText("checking_title"));
      explainClose(id, reason !== undefined && LOST.has(reason));
    });
  room.registerTextStreamHandler(TRANSCRIPTION_TOPIC, (reader, participant) => {
    if (room !== connectedRoom) return;
    onTranscription(reader, participant, isTutor).catch(() => undefined);
  });

  room.registerTextStreamHandler(VISUAL_TOPIC, (reader, participant) => {
    if (isTutor(participant.identity)) onVisual(reader, () => isTutor(participant.identity));
  });

  room.registerTextStreamHandler(CHOICES_TOPIC, (reader) => {
    onChoices(reader, connectedRoom);
  });

  // The tutor says when code checked an answer and found it right, or not right yet: its sound, once an answer.
  hearRightAnswers(connectedRoom, isTutor, soundRight);
  hearNotYet(connectedRoom, isTutor, soundNotYet);
  // A standing notice Aule is about to say goes behind the (i) of its card, not in the conversation
  // (notices.ts, D83): unless the (i)'s panel could not hold it on this screen (card-info.ts).
  hearNotices(connectedRoom, isTutor, (text) => {
    if (room === connectedRoom && notices.told(text, cardInfo.holds)) showIntro();
  });

  // Where the reading of a photo of the homework stands, from the tutor only (contracts/homework).
  room.registerTextStreamHandler(HOMEWORK_TOPIC, (reader, participant) => {
    if (!isTutor(participant.identity)) return;
    reader.readAll().then((text) => {
      if (room === connectedRoom) homework.told(text);
    }, () => undefined);
  });

  const playback = await connectFromLobby(connectedRoom, session, signal);
  if (signal.aborted || room !== connectedRoom) return;
  if (playback === "needs-gesture") $("enable-playback").hidden = false;
  report(`joined; playback ${playback ?? "ok"}; ${connection.name}`);
  link = followSessionLink(connectedRoom);
  homework.connect({
    sendPhoto: (canvas) => streamPhoto(connectedRoom, canvas),
    ask: (request) => {
      if (room !== connectedRoom || !tutorIdentity) return Promise.reject(new Error("No active tutor"));
      return connectedRoom.localParticipant.performRpc({ destinationIdentity: tutorIdentity, method: HOMEWORK_RPC, payload: JSON.stringify(request) });
    },
  }, resumed);
  // The tutor came and its voice never reached this page: said once, for the log.
  setTimeout(() => {
    if (room === connectedRoom && tutorCame && !tutorVoiceCame) report("no tutor voice 20 s after joining");
  }, NO_VOICE_MS);
  setTutorState("waiting");
  showTalk();
  // Until the tutor is in, after a while, the page says Aule did not arrive.
  tutorTimer = setTimeout(tutorMissing, TUTOR_WAIT_MS);
  showIntro(!resumed);
  room.remoteParticipants.forEach(watchTutor);
  sessionId = session.session_id ?? null;
  startClock(session.expiresInSeconds, session.optionalSeconds);
  if (session.session_id && session.engine === true) followSteps(session.session_id, resumed);
  // SE01: «La sesión empezó.» (A16 on a first run), with the microphone as A05
  // left it, at the session's own address (screenAddress).
  recoverable = null;
  go("session");
  // From its top: what scrolls keeps its place while the screen is hidden, the last session's too.
  showFromTheTop();
  play(hello);

  // The microphone goes in now, closed: the first press finds it there. Without it the session
  // goes on by typing, and a press asks again and says what the browser answered.
  if (wanted.mic) await ensureMicrophone(connectedRoom).catch((error) => {
    if (room === connectedRoom) report(`microphone not ready: ${errorText(error, "name") ?? "Error"}`);
  });
  if (room !== connectedRoom) return;
  try {
    await syncMicrophone();
  } catch (error) {
    if (room === connectedRoom) throw error;
  }
  if (room !== connectedRoom) return;
  nameRound($("mic"), "mic_label");
  $("mic").disabled = false;
  setRound($("mic"), wanted.mic);
  showTalk();
  // The camera stays off: it goes on only when the child asks (usePhotos).
  showCamera();
}

// --- A05: the microphone, checked on this device only --------------------------
//
// The level of A05's own microphone moves the bar; once a voice has been heard
// for long enough (first-steps.js heard()), the status line says «Te escucho.»
// and Aule's face answers. An AnalyserNode reads the stream and is never
// connected to the speakers; the page keeps the last moments' levels, numbers
// only, while A05 shows. Nothing reaches a room, a server or a recording. The
// check never holds back «Empezar la sesión».

// How long Aule's face speaks when «Te escucho.» appears, and listens after the last voice.
const FACE_SPEAKS_MS = 1200;
const FACE_LISTENS_MS = 400;

// The check while A05's microphone works: its levels, since when it listens,
// the last voice, and whether one was heard (once per showing).
let check: LobbyCheck | null = null;
// Why the microphone cannot be used (a key of first-steps.js), or null.
let micTrouble: string | null = null;
// What the status line says now, a key of first-steps.js.
let checkLine: string | null = null;
let faceSpeaksUntil = 0;

function startCheck() {
  check = { levels: [], since: performance.now(), voiceAt: null, movedAt: null, heard: false };
  delete $("lobby-talk").dataset.heard;
}

function onLobbyLevel(level: number, now: number) {
  if (!check) return;
  // Only the held button hears, as the session's does (AUL-59); its level runs along the button's foot.
  const counted = wanted.mic && lobbyHolding ? level : 0;
  $("lobby-level").style.width = `${Math.round(counted * 100)}%`;
  check.levels.push({ at: now, level: counted });
  while (check.levels.length && check.levels[0].at < now - WINDOW_MS - 200) check.levels.shift();
  if (counted >= VOICE) check.voiceAt = now;
  if (counted >= BAR_MOVES) check.movedAt = now;
  if (!check.heard && heard(check.levels, now)) {
    check.heard = true;
    faceSpeaksUntil = Math.max(faceSpeaksUntil, now + FACE_SPEAKS_MS);
    // The button answers at once, with a ring in the accent (D70): the child was heard.
    $("lobby-talk").dataset.heard = "true";
  }
  showCheck(now);
}

// The browser name affects the directions only. Permission always comes from getUserMedia.
function safariTab() {
  return /Version\/[^ ]+.*Safari\//.test(navigator.userAgent) && !homeScreenApp();
}

// Quoted labels appear in bold (emphasis.ts). Brackets supply the accessible name of Safari's page menu icon.
function microphoneHint(element: HTMLElement, key: string) {
  const language = sessionLanguage();
  element.lang = languageOf(language);
  const parts = words(key, language).split(/(\[[^\]]+\])/);
  element.replaceChildren(...parts.flatMap((text, index): (string | HTMLElement)[] => {
    if (index % 2 === 0) return inBold(document, text);
    const icon = document.createElement("span");
    icon.className = "mic-page-menu";
    icon.setAttribute("role", "img");
    icon.setAttribute("aria-label", text.slice(1, -1));
    return [icon];
  }));
}

function showMicrophoneStep(key: string) {
  const blocked = key === "mic_blocked";
  const phase = micTrouble ? "trouble" : !mediaReady ? "permission" : check?.heard ? "heard" : "voice";
  $("device-lobby").dataset.mic = phase;
  const title = $("a05-title");
  writeWords(title, blocked ? "mic_blocked_title" : mediaReady ? "mic_say" : "mic_title");
  const enable = $("mic-activate");
  if (phase === "permission") enable.hidden = false;
  else hideKeepingFocus(enable, title);
  $("lobby-talk").hidden = !mediaReady;
  writeWords($("mic-retry-label"), blocked ? "mic_retry_blocked" : "retry");

  const help = $("check-help");
  if (blocked) {
    const site = document.createElement("span");
    const permission = document.createElement("span");
    const menu = appleTouch() ? "mic_safari_menu_touch" : "mic_safari_menu";
    microphoneHint(site, safariTab() ? menu : "mic_blocked_help");
    microphoneHint(permission, "mic_site_allow");
    help.replaceChildren(site, permission);
  } else {
    writeWords(help, micTrouble ? `${micTrouble}_help` : "");
  }
}

// The level meter calls this every frame. Update the words only when the guidance changes.
function showCheck(now = performance.now()) {
  let key = "";
  if (micTrouble) key = micTrouble;
  else if (!mediaReady && lobbyStep === "mic") {
    key = micAsked && wanted.mic ? "mic_permission" : safariTab() ? "mic_intro_safari" : "mic_intro";
  } else if (check && wanted.mic) {
    // The hints count only while the button is held: a student who has not pressed it yet is told how by
    // the line above it. No word of another app while the bar moves: something is heard, if not yet a voice.
    // A soft voice moves the bar without being heard, and is told to come closer.
    const quiet = now - Math.max(check.voiceAt ?? -Infinity, lobbyHeldAt);
    const moving = check.movedAt != null && now - check.movedAt < BAR_STILL_MS;
    if (check.heard) key = "check_heard";
    else if (!lobbyHolding) key = "";
    else if (quiet >= HINTS_MS[1] && !moving) key = "check_other_app";
    else if (quiet >= HINTS_MS[0]) key = "check_quiet";
    else key = "check_prompt";
  }
  if (key !== checkLine) {
    checkLine = key;
    if (key === "mic_intro" || key === "mic_intro_safari") microphoneHint($("check-status"), key);
    else writeWords($("check-status"), key);
    if (lobbyStep === "mic") showMicrophoneStep(key);
  }
  // Move focus off the retry button when it disappears.
  const retry = Boolean(micTrouble) || key === "check_other_app";
  if (!retry) hideKeepingFocus($("mic-retry"), $("a05-title"));
  else if ($("mic-retry").hidden) $("mic-retry").hidden = false;
  const listening = check?.voiceAt != null && now - check.voiceAt < FACE_LISTENS_MS;
  const face = now < faceSpeaksUntil ? "speaking" : listening ? "listening" : "idle";
  if ($("check-face").getAttribute("state") !== face) $("check-face").setAttribute("state", face);
}

// The microphone A05 checked, kept open for the session that follows: the room publishes this
// same track, closed until the talk button is held. A press that had to ask the browser for the
// microphone first could fail before its first word (2026-12-13, Safari on a Mac: every press
// said the tutor could not be told, and the session never had a microphone).
let heldMicrophone: MediaStreamTrack | null = null;

function stopLobbyMicrophone(keep = false) {
  stopMeter(meter);
  meter = null;
  check = null;
  const checked = keep && wanted.mic ? preview?.getAudioTracks()[0] : undefined;
  if (checked && checked.readyState === "live") {
    releaseMicrophone();
    preview?.removeTrack(checked);
    // Closed until a press opens it: nothing of the room is heard before.
    checked.enabled = false;
    heldMicrophone = checked;
  }
  preview?.getTracks().forEach((track) => track.stop());
  preview = null;
}

/**
 * Lets go of the microphone: one kept for a session that did not take it, and the one the room
 * `left` had, which is A05's own track and so not the room's to close.
 */
function releaseMicrophone(left?: SessionRoom | null) {
  heldMicrophone?.stop();
  heldMicrophone = null;
  if (left && microphoneOpening?.room === left) {
    microphoneOpening.stop();
    microphoneOpening = null;
  }
  left?.localParticipant.getTrackPublication(Track.Source.Microphone)?.track?.mediaStreamTrack.stop();
}

/** Closes A05's microphone; with `session`, the checked one stays open for the session (heldMicrophone). */
function stopPreview(session = false) {
  stopLobbyMicrophone(session);
}

function showPreview() {
  const audio = preview?.getAudioTracks()[0];
  if (audio) audio.enabled = wanted.mic;
  $("mic-activate").disabled = joiningLobby || (micAsked && wanted.mic && !micTrouble && !mediaReady);
  $("mic-retry").disabled = joiningLobby;
  $("lobby-talk").disabled = joiningLobby || Boolean(micTrouble) || !mediaReady;
  if ($("lobby-talk").disabled) releaseLobbyTalk();
  showLobbyActions();
}

// The action names the mode the child will actually enter.
function showLobbyActions() {
  const useVoice = mediaReady && wanted.mic;
  for (const [id, key] of [["join", "start"], ["resume", "resume"], ["restart", "restart"]] as const) {
    write($(id), recoveryText(useVoice ? key : key + "_text"));
    $(id).disabled = joiningLobby;
  }
}

/**
 * Moves `bar`, where there is one, with the loudness of a stream and tells
 * `onLevel` each frame's level, 0 to 1. The analyser is not connected to the
 * speakers, and nothing it hears is kept or sent. Null where the browser
 * cannot measure.
 */
function startMeter(stream: MediaStream, bar: HTMLElement | null, onLevel: (level: number, now: number) => void) {
  let context = null;
  try {
    context = new AudioContext();
    const analyser = context.createAnalyser();
    analyser.fftSize = 512;
    context.createMediaStreamSource(stream).connect(analyser);
    const samples = new Uint8Array(analyser.fftSize);
    const running = { context, frame: 0, stopped: false };
    const draw = () => {
      if (running.stopped) return;
      analyser.getByteTimeDomainData(samples);
      const level = levelOf(samples);
      if (bar) bar.style.width = `${Math.round(level * 100)}%`;
      onLevel(level, performance.now());
      running.frame = requestAnimationFrame(draw);
    };
    context.resume().catch(() => undefined);
    draw();
    return running;
  } catch {
    context?.close().catch(() => undefined);
    return null;
  }
}

function stopMeter(running: Meter) {
  if (!running) return;
  running.stopped = true;
  cancelAnimationFrame(running.frame);
  running.context.close().catch(() => undefined);
}

// Each ask for the microphone, and each showing of A05: an answer that comes
// after another ask, or after A05 was left, lets its device go.
let lobbyAsked = 0;
let lobbyShown = 0;

// --- A05 in steps (FIGMA.md D61) ------------------------------------------------------------
//
// One decision a step: how Aule looks, then the microphone, whose step starts
// the session (D64: a third step with one line said nothing more). «Seguir»
// goes on, and «Volver» one step back; on the first step it is A05's own way
// back. A new session asks for audio on a separate button press. An open
// session has a last step of its own, «ready» (D22).
type LobbyStep = "pet" | "mic" | "ready";
// Each step's title, a key of first-steps.js. The last step's is the open session's question while there is one.
const STEP_TITLES: Record<LobbyStep, string> = { pet: "a05_title", mic: "mic_title", ready: "ready_title" };
let lobbyStep: LobbyStep = "pet";
// Whether A05's talk button is held now (the microphone's step), and since when.
let lobbyHolding = false;
let lobbyHeldAt = 0;
// Whether this showing of A05 asked for the microphone yet: once is enough, «Intentar otra vez» asks again.
let micAsked = false;
// A student who comes back starts at the microphone, with the face they had (D77); the faces are a press away.
let returning = false;

/** Shows A05's step and what goes with it: its part of the screen, its title and the buttons of its foot. */
function showLobbyStep(step: LobbyStep) {
  lobbyStep = step;
  $("device-lobby").dataset.step = step;
  if (step !== "mic") releaseLobbyTalk();
  const ready = step === "ready";
  const open = ready && Boolean(recoverable);
  $("pets").hidden = step !== "pet";
  $("lobby-check").hidden = step !== "mic";
  $("lobby-next").hidden = step !== "pet";
  writeWords($("mic-progress"), step === "pet" ? "pet_step" : "mic_step");
  $("mic-progress").hidden = returning;
  $("lobby-change").hidden = !returning || step !== "mic";
  if (step === "mic") {
    checkLine = null;
    showCheck();
  } else if (open) write($("a05-title"), recoveryText("resume_title"));
  else writeWords($("a05-title"), STEP_TITLES[step]);
  // «Empezar la sesión» on the microphone's step, and on the last one once the open session has closed.
  $("join").hidden = step === "pet" || open;
  $("resume").hidden = !open;
  $("restart").hidden = !open;
}

/**
 * Goes on to another step as a screen change would: with an entry of its own in the history, so the
 * browser's Back comes back as «Volver» does (onStep below), to the top, with the title focused, and
 * a repeat tap not taken.
 */
function goLobbyStep(step: LobbyStep) {
  if (current() !== "a05" || joiningLobby || step === lobbyStep) return;
  // From the faces, someone who came back returns to where they were.
  if (returning && step === "mic") return back();
  goStep(step === "pet" && !returning ? "" : step);
  enterLobbyStep(step);
}

/** Shows a step that was gone to, or that Back or Forward came back to. */
function enterLobbyStep(step: LobbyStep) {
  showLobbyStep(step);
  window.scrollTo(0, 0);
  $("a05-title").focus({ preventScroll: true });
  if (step === "pet") return;
  if (step === "ready") askForMicrophone();
  if (step === "mic") askIfAllowed();
  if (step === "mic" && check && !check.heard) {
    check.since = performance.now();
    check.voiceAt = null;
    check.movedAt = null;
  }
  showCheck();
}

/** Where the browser already allows the microphone it asks nothing, and the step to turn it on is not needed. */
async function askIfAllowed() {
  const visit = lobbyShown;
  const status = await navigator.permissions?.query({ name: "microphone" }).catch(() => null);
  if (status?.state === "granted" && visit === lobbyShown && lobbyStep === "mic" && !micAsked) askForMicrophone();
}

function askForMicrophone() {
  if (joiningLobby || (micAsked && wanted.mic)) return;
  micAsked = true;
  askMicrophone();
}

/** A05 on its last step in place of the step showing, for a session left open: one way back, «Volver», off A05. */
function toLobbyReady() {
  goStep("ready", { replace: true });
  lobbyStep = "ready";
  askForMicrophone();
}

function openLobby() {
  joiningLobby = false;
  delete $("join").dataset.auto;
  writeWords($("join-status"), "");
  wanted.mic = true;
  micAsked = false;
  faceSpeaksUntil = 0;
  // A05's words, in the student's language; nothing of the last showing's.
  showPets();
  writeWords($("lobby-talk-label"), "talk_hold");
  // The space bar where there is a keyboard, the button where a finger is all there is. The team's call has
  // neither: its microphone stays open.
  const finger = matchMedia("(pointer: coarse)").matches && !matchMedia("(any-pointer: fine)").matches;
  writeWords($("lobby-teach"), sessionRequest()?.experiment === "call" ? "hold_call" : finger ? "hold_touch" : "hold_key");
  writeWords($("lobby-back"), "back");
  writeWords($("lobby-next"), "lobby_next");
  writeWords($("mic-activate-label"), "mic_activate");
  writeWords($("lobby-change"), "pet_change");
  checkLine = null;
  const student = sessionRequest()?.student_id;
  returning = Boolean(student && hasStudied(student));
  showLobbyStep(returning ? "mic" : "pet");
  if (returning) askIfAllowed();
  showCheck();
  showPreview();
}

// Keep the permission request in the activation gesture, before any await.
async function askMicrophone() {
  if (joiningLobby) return;
  wanted.mic = true;
  const asked = ++lobbyAsked;
  const visit = lobbyShown;
  stopLobbyMicrophone();
  mediaReady = false;
  micTrouble = null;
  checkLine = null;
  showPreview();
  showCheck();
  let stream = null;
  let trouble = null;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: MICROPHONE,
    });
  } catch (error) {
    trouble = micProblem(errorText(error, "name"));
  }
  // Left while the browser asked, or asked again since: nothing keeps this microphone.
  if (visit !== lobbyShown || asked !== lobbyAsked || current() !== "a05") {
    stream?.getTracks().forEach((track) => track.stop());
    return;
  }
  const audio = stream?.getAudioTracks()[0];
  if (stream && audio?.readyState !== "live") {
    stream.getTracks().forEach((track) => track.stop());
    stream = null;
    trouble = micProblem("NotFoundError");
  }
  preview = stream;
  micTrouble = trouble;
  mediaReady = !trouble;
  if (preview && audio) {
    // A revoked permission or unplugged device is no longer a successful voice check.
    // The same track may already belong to the room by the time this event arrives.
    const lost = () => {
      if (preview !== stream || current() !== "a05") return;
      stopLobbyMicrophone();
      mediaReady = false;
      micTrouble = micProblem();
      showPreview();
      showCheck();
    };
    audio.addEventListener("ended", lost, { once: true });
    startCheck();
    // A locally stopped track can be ended without an event. The existing level check
    // already runs while this preview is open, so no second polling loop is needed.
    meter = startMeter(preview, null, (level, now) => {
      if (audio.readyState === "ended") lost();
      else onLobbyLevel(level, now);
    });
    if (!meter) check = null;
  }
  showPreview();
  showCheck();
}

// After a denial wait for a retry or a permission grant. Returning to the
// page can still recover a missing or busy microphone.
function askAgain(granted = false) {
  if (current() !== "a05" || lobbyStep === "pet" || !wanted.mic || joiningLobby || !micTrouble) return;
  if (granted || micTrouble !== "mic_blocked") askMicrophone();
}

document.addEventListener("visibilitychange", () => {
  progressiveBoard?.suspend();
  if (document.visibilityState === "visible") askAgain();
});

try {
  navigator.permissions
    ?.query({ name: "microphone" })
    .then((status) => {
      status.addEventListener("change", () => {
        if (status.state === "granted") askAgain(true);
      });
    })
    .catch(() => undefined);
} catch {
  // Browsers without microphone permission events still have the retry button.
}

// A05 starts at its first step each time it shows, and asks whether a session
// this student had is still open; leaving it lets the microphone go.
onShow("a05", () => {
  lobbyShown += 1;
  openLobby();
  offerRecovery();
  // Before the session starts: on an old iPhone or iPad used from its icon, Safari is the way to hear Aule.
  if (oldAppleApp()) {
    const language = sessionLanguage();
    showMessage(words("old_ios_app", language), "info", language);
  }
});
onHide("a05", (next) => {
  lobbyShown += 1;
  if (next !== "session") {
    lobbyEntry.cancel();
    if (room) teardown({ quiet: true });
    releaseMicrophone();
  }
  mediaReady = false;
  micTrouble = null;
  stopPreview();
});

// Joining and leaving have their sound, as in a video call, and it is a
// video game's: synths through resonant filters, a sub bass, an echo and a
// glitch or two, drawn in code with the browser's own audio, so there is no
// file to fetch. Answers have theirs too (answer-sounds.ts). The audio is
// unlocked when the person joins, since browsers only play after a click.
let sounds: AudioContext | null = null;
let mix: GainNode | null = null;
// Past the echo, into the limiter: a note that must not ring into the next one.
let dry: GainNode | null = null;

function readySounds() {
  try {
    if (!sounds) {
      sounds = soundContext();
      // A gentle limiter at the end, and an echo with its highs taken off.
      const limiter = sounds.createDynamicsCompressor();
      const level = sounds.createGain();
      level.gain.value = 0.55;
      limiter.connect(level).connect(sounds.destination);
      mix = sounds.createGain();
      mix.connect(limiter);
      dry = sounds.createGain();
      dry.connect(limiter);
      const echo = sounds.createDelay(1);
      const dark = sounds.createBiquadFilter();
      const again = sounds.createGain();
      const wet = sounds.createGain();
      echo.delayTime.value = 0.13;
      dark.type = "lowpass";
      dark.frequency.value = 2500;
      again.gain.value = 0.32;
      wet.gain.value = 0.35;
      mix.connect(echo);
      echo.connect(dark).connect(again).connect(echo);
      dark.connect(wet).connect(limiter);
    }
    void sounds.resume().catch(() => {});
  } catch {
    // Without audio the session still starts and ends; just quietly.
  }
}

// One synth note: two detuned oscillators through a resonant low-pass filter
// that snaps open and closes again. It can slide to another pitch, rise more
// softly, and skip the echo.
function synth(when: number, hz: number, length: number, options: SynthOptions = {}) {
  const out = options.dry ? dry : mix;
  if (!sounds || !out) return;
  const { wave = "sawtooth", loud = 0.08, spread = 8, open = 3000, close = 600, q = 6, pan = 0, slide, attack = 0.008 } = options;
  const filter = sounds.createBiquadFilter();
  const level = sounds.createGain();
  const panner = sounds.createStereoPanner();
  filter.type = "lowpass";
  filter.Q.value = q;
  filter.frequency.setValueAtTime(close, when);
  filter.frequency.exponentialRampToValueAtTime(open, when + 0.03);
  filter.frequency.exponentialRampToValueAtTime(close, when + length);
  level.gain.setValueAtTime(0.0001, when);
  level.gain.exponentialRampToValueAtTime(loud, when + attack);
  level.gain.exponentialRampToValueAtTime(0.0001, when + length);
  panner.pan.value = pan;
  filter.connect(level).connect(panner).connect(out);
  for (const cents of [-spread, spread]) {
    const tone = sounds.createOscillator();
    tone.type = wave;
    tone.detune.value = cents;
    tone.frequency.setValueAtTime(hz, when);
    if (slide) tone.frequency.exponentialRampToValueAtTime(slide, when + length);
    tone.connect(filter);
    tone.start(when);
    tone.stop(when + length + 0.05);
  }
}

// A rush of noise through a narrow filter that climbs: the sound of powering up.
function sweep(when: number, length: number, from: number, to: number, loud: number) {
  if (!sounds || !mix) return;
  const buffer = sounds.createBuffer(1, Math.round(sounds.sampleRate * length), sounds.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  const noise = sounds.createBufferSource();
  const filter = sounds.createBiquadFilter();
  const level = sounds.createGain();
  noise.buffer = buffer;
  filter.type = "bandpass";
  filter.Q.value = 3;
  filter.frequency.setValueAtTime(from, when);
  filter.frequency.exponentialRampToValueAtTime(to, when + length);
  level.gain.setValueAtTime(0.0001, when);
  level.gain.exponentialRampToValueAtTime(loud, when + length * 0.9);
  level.gain.exponentialRampToValueAtTime(0.0001, when + length);
  noise.connect(filter).connect(level).connect(mix);
  noise.start(when);
}

// A minor, up the keyboard.
const A2 = 110, A3 = 220, E4 = 329.63, A4 = 440, C5 = 523.25, E5 = 659.25, A5 = 880, B5 = 987.77, E6 = 1318.51;

// Joining, a boot-up: noise rushing up, a fast arpeggio bouncing left and
// right, and a landing on a wide chord over a sub bass, with a glitch and a
// last glint.
function hello(t: number) {
  sweep(t, 0.4, 300, 5000, 0.08);
  [A4, C5, E5, A5, B5, E6].forEach((hz, i) =>
    synth(t + i * 0.065, hz, 0.12, { wave: "square", loud: 0.06, open: 4000, close: 900, pan: i % 2 ? 0.4 : -0.4 }),
  );
  for (const hz of [A3, E4, A4, C5]) synth(t + 0.45, hz, 0.7, { loud: 0.05, spread: 12, open: 3500, close: 500, q: 4 });
  synth(t + 0.45, A2, 0.6, { wave: "sine", loud: 0.18, spread: 0, open: 600, close: 400, q: 0.7 });
  synth(t + 0.5, E6, 0.03, { wave: "square", loud: 0.05, open: 6000, close: 3000 });
  synth(t + 0.56, E6, 0.03, { wave: "square", loud: 0.05, open: 6000, close: 3000 });
  synth(t + 0.62, A5 * 2, 0.15, { wave: "square", loud: 0.03, open: 7000, close: 2000, pan: 0.5 });
}

// Leaving, a power-down: the arpeggio comes back down, then the machine winds
// off in one deep falling note with a thump under it, and two last blips.
function goodbye(t: number) {
  [E5, C5, A4, E4].forEach((hz, i) =>
    synth(t + i * 0.07, hz, 0.12, { wave: "square", loud: 0.06, open: 3500, close: 800, pan: i % 2 ? -0.4 : 0.4 }),
  );
  synth(t + 0.3, A5, 0.45, { loud: 0.07, open: 2500, close: 200, q: 8, slide: A2 / 2 });
  synth(t + 0.3, A2, 0.3, { wave: "sine", loud: 0.18, spread: 0, open: 500, close: 300, q: 0.7, slide: A2 / 2 });
  synth(t + 0.78, 1200, 0.02, { wave: "square", loud: 0.04, open: 6000, close: 3000 });
  synth(t + 0.82, 1200, 0.02, { wave: "square", loud: 0.04, open: 6000, close: 3000 });
}

/** Plays `score`, an answer's sound (answer-sounds.ts), with the synth, from `t`. */
function perform(score: Note[], t: number) {
  for (const note of score) synth(t + note.at, note.hz, note.length, note);
}

/** Plays `tune` now; true once it is on its way, false where there is no audio to play it. */
function play(tune: (t: number) => void) {
  if (!sounds) return false;
  // Safari on an iPhone or an iPad leaves the context «interrupted» when the
  // microphone goes on or off; a tune then waits in silence (2026-12-02: no
  // goodbye at «Terminar»). Asking it to go on again costs nothing elsewhere.
  if (sounds.state !== "running") sounds.resume().catch(() => undefined);
  try {
    tune(sounds.currentTime + 0.05);
    return true;
  } catch {
    // A tune that cannot play is skipped; nothing depends on it.
    return false;
  }
}

/**
 * Whether an answer's sound may play now. Now or never, since a sound that
 * waited would mark something else. It plays where Aule's voice does: not
 * while the browser holds the session's sound back («Escuchar a Aule»), nor
 * with the connection down, nor on an audio context that is not running,
 * which would keep it for later. And never into the microphone: while the
 * talk button is held the sound is left out, so it is not sent as the child's
 * voice; an open microphone has the browser's echo cancellation, as it has for
 * Aule's voice.
 */
function answerSounds() {
  // An iPhone or an iPad may have left it «interrupted» at the last turn of the microphone.
  if (sounds && sounds.state !== "running") sounds.resume().catch(() => undefined);
  return sounds?.state === "running" && Boolean(room?.canPlaybackAudio) && !connectionLost && !talking && !closingTurn;
}

/** One more of an answer's sounds played, counted on the stage while the session shows, for a test page to read without hearing it. */
function countSound(name: "rightSounds" | "notYetSounds") {
  const stage = $("stage");
  stage.dataset[name] = String(Number(stage.dataset[name] ?? 0) + 1);
}

/**
 * The sound of an answer checked and found right, when the tutor says so
 * (right-answer.js): its message comes before its voice, so the sound is
 * first and the words follow. Each right answer in a row climbs the run's
 * ladder, and a milestone of the run has its flourish; a light one, a question
 * that found the level, plays the softer `noted` on the same ladder. Counted in
 * data-right-sounds. None in a first meeting.
 */
function soundRight(light = false) {
  if (firstMeeting) return;
  answerStreak += 1;
  const score = rightSound(answerStreak, light);
  if (answerSounds() && play((t) => perform(score, t))) countSound("rightSounds");
}

/**
 * The sound of an answer checked and not right yet, when the tutor says so
 * (not-yet.js), as a right one's: softer, lower and shorter, and the run of
 * right answers starts again. Counted in data-not-yet-sounds. None in a first
 * meeting.
 */
function soundNotYet() {
  if (firstMeeting) return;
  answerStreak = 0;
  if (answerSounds() && play((t) => perform(notYet(), t))) countSound("notYetSounds");
}

/**
 * Closes the room and clears what the session showed; false when there was
 * none. `quiet`: without the goodbye, for an attempt Aule never came to.
 */
function teardown({ quiet = false } = {}) {
  // The microphone goes off with the session, and one kept for a room that never opened too.
  releaseMicrophone(room);
  if (!room) return false;
  const leaving = room;
  clearTimeout(teacherTimer);
  handoff.disconnect();
  // The last report while the tutor is still named, then no more readings.
  link?.stop();
  link = null;
  if (!tutorVoiceCame) report(silentEnd(leaving));
  $("enable-playback").hidden = true;
  progressiveBoard = null;
  room = null;
  turnGeneration += 1;
  connectionLost = false;
  closingTurn = false;
  talkStarted = Promise.resolve(false);
  if (!quiet) play(goodbye);
  clearInterval(clock);
  clearTimeout(tutorTimer);
  tutorGone.stop();
  replies.heard();
  stopClip();
  // Nothing of this session's photo of the homework, its sheet or its phone's code stays.
  homework.reset();
  homeworkReady = false;
  stopSteps();
  delete $("tutor-state").dataset.cue;
  delete $("stage").dataset.rightSounds;
  delete $("stage").dataset.notYetSounds;
  answerStreak = 0;
  firstMeeting = false;
  stopTalkMeter();
  stopCoach();
  tutorIdentity = null;
  tutorCame = false;
  tutorLate = false;
  photos = false;
  uploads = false;
  noPictures = false;
  cardKept = "";
  showing = false;
  // A camera the child was pointing goes off with the session, and one «Listo»
  // published goes with the room.
  clearTimeout(aimTimer);
  aiming = false;
  aimTrack?.stop();
  aimTrack?.detach($("camera"));
  aimTrack = null;
  sent = null;
  clearTimeout(aimNoteTimer);
  writeWords($("session-help"), "");
  $("camera-view").hidden = true;
  $("cam-send").hidden = true;
  $("cam-send").disabled = false;
  $("cam-cancel").hidden = true;
  $("cam-cancel").disabled = false;
  writeWords($("camera-aim"), "");
  tutorReady = false;
  manualTurns = false;
  talking = false;
  showTalk();
  $("retry-session").hidden = true;
  leaving.disconnect();
  forgetVoice();
  $("audio").replaceChildren();
  $("board-drawing").replaceChildren();
  $("board").hidden = true;
  boardShows = null;
  boardSays = "";
  showStage();
  forgetWords();
  sessionId = null;
  return true;
}

/**
 * Empties what a session held of the student's words: the conversation, the
 * exercise card and its route, anything half typed, and what Aule's card said
 * of Aule. None of it stays in the page once the session is over, nor for the
 * next family on this tab; the end screen never shows it, and a new or resumed
 * session starts its own.
 */
function forgetWords() {
  boardFocus.close();
  boardHistory.reset();
  updateBoardPlayback(false);
  clearBoardPrint();
  $("board-adjust").hidden = true;
  $("board-width").value = $("board-width").min;
  $("board-width").removeAttribute("aria-valuetext");
  $("board-width-value").value = "";
  $("transcript").replaceChildren();
  boardQuestion?.controls.close();
  boardQuestion = null;
  boardAnswers.drawn(null);
  answeredChatOffer = null;
  choicesNow = null;
  choicesDrawn = "";
  stepChoices = { key: "", looks: 0 };
  lines.clear();
  heldLines = [];
  for (const id of ["typed", "answer-text", "upload-file"] as const) $(id).value = "";
  $("type-send").disabled = false;
  $("answer-send").disabled = false;
  $("explanation-text").value = "";
  for (const id of ["card-title", "card-statement", "card-help"]) $(id).textContent = "";
  $("route").replaceChildren();
  // What Aule's card had behind its (i) was the session's too: the words go, and their panel with them.
  cardInfo.show([]);
}

/** A session that ended: the end screen says how, in place of the session. */
function leave(line: string, title = recoveryText("ended"), options?: EndOptions) {
  if (!teardown()) return;
  tellEnded(title, line, options);
  // The session is over: Back steps neither into it nor into the lobby before it.
  go("session-end", { replace: true, fresh: true });
}

/**
 * A session that could not start: back to the family's students, with why
 * (the plan, the browser); `language` when the words are session-messages.js's.
 */
function joinFailed(text: string, language?: string) {
  const opened = teardown();
  go("home", { replace: opened, message: text });
  if (language) showMessage(text, "error", language);
}

// --- The end screen (SE12 Terminamos por hoy, adapted) -----------------------------------------

// What the end screen shows; null until a session of this page has ended.
let ended: Pick<Required<EndOptions>, "resumable" | "restart"> | null = null;
need("ended", () => ended !== null);

/**
 * Writes the end screen: its title and line, from session-messages.js, in
 * `language` (the session's unless the platform said another), and whether
 * the session can still go on. One that can offers «Seguir con la sesión»,
 * which leads to A05 and its web-only state; «Volver» then becomes the link.
 */
function tellEnded(title: string, line: string, { resumable = false, restart = false, language = sessionLanguage() }: EndOptions = {}) {
  ended = { resumable, restart };
  farewell.set({ ...farewell.initial, title, line, language, onward: resumable || restart, action: recoveryText(resumable ? "resume" : "restart", language) });
}

// Reasons whose words say another session can start at once: the end screen
// then offers «Empezar otra sesión», which leads to A05 for the same student.
const RESTARTS = new Set(["agent_lost"]);

/** How the end screen shows a session the platform ended for `reason`. */
function endedOptions(reason?: string | null, language?: string) {
  return { language, restart: !!reason && RESTARTS.has(reason) };
}

// Back at the family's students, or signed out, the end screen has nothing to
// say; signed out, nothing a session held stays either (plan §4.6).
onShow("home", () => {
  ended = null;
  farewell.set(farewell.initial);
});
onAccount((account) => {
  if (account.signed_in === true) return;
  ended = null;
  farewell.set(farewell.initial);
  recoverable = null;
  forgetWords();
});

// A session can show only while its room is open.
need("session", () => room !== null);

/**
 * The session's own words around the stage, in the student's language and
 * marked with it, as the line under Aule's face is: «Terminar», the clock's
 * name, the typed message and «Enviar», and the conversation, whose lines are
 * then read in that language. The exercise card is the engine's, in Spanish;
 * the labels of its answer form are the session's too, as a family that reads
 * the app in English with sessions in Spanish sees them (AUL-9).
 */
function sessionWords() {
  writeWords($("enable-playback"), "enable_playback");
  const language = sessionLanguage();
  writeWords($("end"), "end_session");
  writeWords($("type-send"), "send");
  writeWords($("chat-title"), "conversation");
  writeWords($("chat-empty"), "chat_empty");
  writeWords($("chat-latest"), "chat_latest");
  $("chat-latest").hidden = following;
  for (const [element, attribute, key] of [
    [$("clock"), "aria-label", "clock_label"],
    [$("typed"), "aria-label", "type_label"],
    [$("typed"), "placeholder", "type_placeholder"],
    [$("transcript"), "aria-label", "conversation"],
  ] as const) {
    element.setAttribute(attribute, words(key, language));
    element.lang = language;
  }
  for (const element of $("answer").querySelectorAll<HTMLElement>("[data-i18n]")) {
    element.textContent = wordsIn(language, element.dataset.i18n);
    element.lang = language;
  }
}

// The browser knows at once when the device has no network; LiveKit notices only
// seconds later. The session waits as it does while reconnecting, says why, and
// carries on when the network is back, if the room never noticed it had gone
// (SE20 · Aviso en la sesión 1183:1847).
window.addEventListener("offline", () => {
  if (!room || connectionLost) return;
  showConnection(true);
  const language = sessionLanguage();
  showPassingMessage(words("offline", language), language);
});
window.addEventListener("online", () => {
  if (room && connectionLost && room.state === ConnectionState.Connected) showConnection(false);
});

$("enable-playback").addEventListener("click", async () => {
  const target = room;
  if (!target) return;
  try {
    await target.startAudio();
    if (target === room) $("enable-playback").hidden = true;
  } catch {
    if (target === room) $("enable-playback").hidden = false;
  }
});

// A05's practice of the session's way to talk (AUL-59): the button held by a finger or the mouse, or the
// space bar wherever the focus is but a field or another button; let go, or a lost focus, ends it.
function holdLobbyTalk() {
  if (lobbyHolding || $("lobby-talk").disabled || lobbyStep !== "mic" || current() !== "a05") return;
  lobbyHolding = true;
  lobbyHeldAt = performance.now();
  $("lobby-talk").setAttribute("aria-pressed", "true");
  showCheck();
}

function releaseLobbyTalk(event?: Event) {
  if (!lobbyHolding) return;
  lobbyHolding = false;
  $("lobby-talk").setAttribute("aria-pressed", "false");
  $("lobby-level").style.width = "0%";
  showCheck();
  // Heard, the child letting go is «Empezar la sesión» (D70). Only a finger or a key let go: the
  // browser then still counts the gesture, so Aule's voice may play; a lost focus starts nothing.
  if (check?.heard && (event?.type === "pointerup" || event?.type === "keyup")) startHeard();
}

/**
 * Presses «Empezar la sesión» for the child, seen to press itself (D70): its own click, so the mascot
 * is kept and the session asked for exactly as a tap would.
 */
function startHeard() {
  const join = $("join");
  if (current() !== "a05" || lobbyStep !== "mic" || joiningLobby || join.hidden || join.disabled) return;
  join.dataset.auto = "true";
  // The press shows once: its mark goes when it ends, or with A05's next showing (openLobby).
  join.addEventListener("animationend", () => delete join.dataset.auto, { once: true });
  join.click();
}

$("lobby-talk").addEventListener("pointerdown", (event) => {
  if (event.button !== 0) return;
  event.preventDefault();
  $("lobby-talk").setPointerCapture?.(event.pointerId);
  holdLobbyTalk();
});
for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) $("lobby-talk").addEventListener(type, releaseLobbyTalk);
$("lobby-talk").addEventListener("contextmenu", (event) => event.preventDefault());

$("mic-activate").addEventListener("click", askForMicrophone);
$("mic-retry").addEventListener("click", () => askMicrophone());

// A05's steps: «Seguir» goes on; «Volver» goes one step back, as the browser's
// Back does, and on the first step, or while the session opens, leaves A05.
$("lobby-next").addEventListener("click", () => goLobbyStep("mic"));
$("lobby-change").addEventListener("click", () => goLobbyStep("pet"));
$("lobby-back").addEventListener("click", () => (joiningLobby ? leaveScreen() : back()));
// Back and Forward between A05's steps; while the session opens, Back leaves A05, as «Volver» does.
onStep("a05", (step) => {
  if (joiningLobby) return leaveScreen();
  enterLobbyStep((step || (returning ? "mic" : "pet")) as LobbyStep);
});
// A tap on a face, or on its name, chooses it and goes on, once the browser has
// checked its radio button. The arrows and the space bar only choose (their
// click is the radio button's own); Enter goes on with the one chosen.
$("pets").addEventListener("click", (event) => {
  const target = event.target as Element | null;
  if (!target?.closest?.(".pet") || target.closest("input")) return;
  setTimeout(() => {
    if (lobbyStep === "pet") goLobbyStep("mic");
  });
});
$("pets").addEventListener("keydown", (event) => {
  if (event.key === "Enter" && (event.target as Element | null)?.closest?.(".pet")) goLobbyStep("mic");
});

// «Empezar la sesión», and in A05's web-only state «Empezar otra sesión»,
// which closes the open session first. An A05 reached past SE00 (a session a
// reload left open, or one that closed since) has not asked what a new
// session is for: SE00 asks it, in A05's place, before any session is asked for.
async function startSession(signal: AbortSignal) {
  // Keep this room's voice in sync with its face even if the profile save is still pending.
  const tutor_mascot = worn;
  $("transcript").replaceChildren();
  following = true;
  lines.clear();
  if (recoverable) {
    try {
      await sessionAction("end", { session_id: recoverable.session_id });
    } catch (error) {
      // Still on A05: what went wrong is said here, and either way can be tried again.
      if (!signal.aborted) showMessage(errorText(error, "message") ?? recoveryText("failed"), "error", sessionLanguage());
      return;
    }
    if (signal.aborted) return;
    showRecoverable(null);
  }
  if (!purposeAsked()) return go("a04", { replace: true });
  // An attempt Aule did not arrive at may still be closing: the platform starts
  // no other session until it has. If that takes a moment, A05's status line
  // says so, so the disabled buttons are not a silent wait.
  const note = $("recovery-note");
  const waiting = setTimeout(() => {
    if (!signal.aborted) write(note, recoveryText("checking_title"));
  }, CLOSING_NOTE_MS);
  await closing();
  clearTimeout(waiting);
  if (signal.aborted) return;
  if (note.textContent === recoveryText("checking_title")) write(note, "");
  let createdId;
  try {
    const response = await fetch("api/session", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Aule-Browser": browserNote() },
      body: JSON.stringify({ ...sessionRequest(), tutor_mascot }),
    });
    if (!response.ok) {
      const body: SessionError = await response.json();
      // Every place is taken for now. Said here, on A05, which stays as it is:
      // what was chosen for the session, the microphone and the camera are
      // kept, and the same button sends the same request in a few minutes.
      if (body?.error === "service_full") {
        if (!signal.aborted) showMessage(recoveryText("service_full"), "error", sessionLanguage());
        return;
      }
      if (!signal.aborted) joinFailed((body && startError(body)) || t("session.start_failed"));
      return;
    }
    const body: Session = await response.json();
    createdId = typeof body?.session_id === "string" ? body.session_id : undefined;
    if (signal.aborted) return;
    if (!joinable(body)) return joinFailed(t("session.start_failed"));
    // The session takes the microphone checked here; the camera opens only when the child asks.
    stopPreview(true);
    await join(body, signal);
  } catch (error) {
    if (signal.aborted) return;
    joinFailed(
      !navigator.onLine
        ? t("session.offline")
        : errorText(error, "name") === "NotAllowedError" ? t("session.mic_blocked") : t("session.start_failed"),
    );
  } finally {
    if (signal.aborted && createdId) await sessionAction("end", { session_id: createdId }).catch(() => {});
  }
}

// Freeze the selected mode before the first await. A late permission grant
// releases its tracks in askMicrophone instead of enabling capture or a second start.
async function runLobbyAction(action: (signal: AbortSignal) => Promise<void>) {
  if (joiningLobby || current() !== "a05") return;
  const shown = lobbyShown;
  readySounds();
  joiningLobby = true;
  ++lobbyAsked;
  if (!mediaReady) wanted.mic = false;
  showPreview();
  showCheck();
  showMessage("");
  writeWords($("join-status"), "joining");
  try {
    await lobbyEntry.run(action);
  } finally {
    if (shown === lobbyShown) {
      joiningLobby = false;
      showPreview();
      writeWords($("join-status"), "");
    }
  }
}

$("join").addEventListener("click", () => runLobbyAction(startSession));
$("restart").addEventListener("click", () => runLobbyAction(startSession));

// «Seguir con la sesión»: the same room, its tutor and the time that was left.
$("resume").addEventListener("click", () => runLobbyAction(resumeSession));
async function resumeSession(signal: AbortSignal) {
  if (!recoverable || room) return;
  let session;
  try {
    session = await sessionAction("resume", {
      session_id: recoverable.session_id, student_id: sessionRequest()?.student_id,
    });
  } catch (error) {
    if (!signal.aborted) showMessage(errorText(error, "message") ?? recoveryText("failed"), "error", sessionLanguage());
    return;
  }
  if (signal.aborted) return;
  // It ended in the meantime: the end screen says why.
  if (!("token" in session) || !session.token) {
    showRecoverable(null);
    const language = ("language" in session && session.language) || sessionRequest()?.language;
    const reason = "end_reason" in session ? session.end_reason : null;
    tellEnded(recoveryText("ended", language), endedMessage(reason, language), endedOptions(reason, language));
    return go("session-end", { replace: true, fresh: true });
  }
  stopPreview(true);
  $("transcript").replaceChildren();
  lines.clear();
  following = true;
  try {
    await join(session, signal, { resumed: true });
  } catch (error) {
    if (signal.aborted) return;
    if (errorText(error, "name") === "NotAllowedError") joinFailed(t("session.mic_blocked"));
    else joinFailed(recoveryText("failed"), sessionLanguage());
  }
}

$("mic").addEventListener("click", async () => {
  const activeRoom = room;
  const button = $("mic");
  if (!activeRoom || !tutorReady || button.disabled) return;
  button.disabled = true;
  const enable = !wanted.mic;
  try {
    // From typing, wait for a live microphone before offering the hold-to-talk button.
    if (manualTurns && enable) await ensureMicrophone(activeRoom);
    if (room !== activeRoom || !tutorReady) return;
    wanted.mic = enable;
    if (!manualTurns) await syncMicrophone();
    else if (!enable) await stopTalking("cancel_turn");
    if (room !== activeRoom) return;
    const language = sessionLanguage();
    if (enable && ["mic_permission", "mic_missing", "mic_busy", "mic_unavailable"].some(key => message.textContent === words(key, language))) showMessage("");
  } catch (error) {
    if (room !== activeRoom) return;
    wanted.mic = false;
    const language = sessionLanguage();
    const problem = micProblem(errorText(error, "name"));
    showPassingMessage(words(problem === "mic_blocked" ? "mic_permission" : problem, language), language);
  } finally {
    if (room === activeRoom) {
      button.disabled = false;
      setRound(button, wanted.mic);
      showTalk();
    }
  }
});

$("talk").addEventListener("pointerdown", (event) => {
  event.preventDefault();
  $("talk").setPointerCapture(event.pointerId);
  startTalking();
});
$("talk").addEventListener("pointerup", () => stopTalking());
$("talk").addEventListener("pointercancel", () => stopTalking("cancel_turn"));
$("talk").addEventListener("contextmenu", (event) => event.preventDefault());

// The space bar is the button too, except while typing or on another control.
// On the talk button it holds it; on «Mostrar mi tarea», «Listo» and «Cancelar»,
// and on the answers to tap, it still talks, and never opens the camera, sends a
// picture or answers (Enter presses them): a child who talks with it presses it
// wherever the focus happens to be, a button just tapped included. The board's
// tab is one: a tool just used leaves the keyboard there (session-tools.ts).
// «Reportar» under a line of Aule's is another, and never reports with it.
const SPACE_TALKS = ["talk", "lobby-talk", "cam", "cam-send", "cam-cancel", "tools-tab"];
const typing = (target: Partial<Element> | null) => !!target?.tagName && ["INPUT", "SELECT", "TEXTAREA", "BUTTON"].includes(target.tagName) && !SPACE_TALKS.includes(target.id ?? "") && !target.closest?.(".choices") && !target.closest?.(".report-line");
const spaceTalks = (event: KeyboardEvent) => !handoff.pending && event.code === "Space" && manualTurns && current() === "session" && !typing(event.target);
document.addEventListener("keydown", (event) => {
  if (!spaceTalks(event)) return;
  // Held down, the key repeats: none of it scrolls the page or presses the button under it.
  event.preventDefault();
  if (!event.repeat) startTalking();
});
document.addEventListener("keyup", (event) => {
  if (spaceTalks(event)) event.preventDefault();
  if (event.code === "Space" && talking) stopTalking();
});
// A turn nobody is holding any more is dropped, not sent.
window.addEventListener("blur", () => stopTalking("cancel_turn"));
// And A05's practice of it.
const spacePractises = (event: KeyboardEvent) => event.code === "Space" && current() === "a05" && lobbyStep === "mic" && !typing(event.target);
document.addEventListener("keydown", (event) => {
  if (!spacePractises(event)) return;
  event.preventDefault();
  if (!event.repeat) holdLobbyTalk();
});
document.addEventListener("keyup", (event) => {
  if (spacePractises(event)) event.preventDefault();
  if (event.code === "Space") releaseLobbyTalk(event);
});
window.addEventListener("blur", releaseLobbyTalk);

// «Mostrar mi tarea» turns the camera on for the child to point it; «Listo»
// sends one picture, «Cancelar» turns it off. With a tutor that takes no
// pictures, the button turns the camera on and off.
$("cam-send").addEventListener("click", async () => {
  // With a tutor that reads homework, «Listo» takes the frame the camera sees for the sheet (D59).
  if (!homeworkReady || !aiming || showing) return showWork();
  const joined = room;
  const video = $("camera") as HTMLVideoElement;
  if (!joined || !aimTrack || !cameraHasFrame()) return;
  let still;
  try {
    still = photoCanvas(document, video, video.videoWidth, video.videoHeight);
  } catch (error) {
    await stopAiming();
    if (room === joined) cameraTrouble(errorText(error, "name"));
    return;
  }
  await stopAiming();
  if (room === joined) homework.fromCamera(still);
});
$("upload").addEventListener("click", () => $("upload-file").click());
$("upload-file").addEventListener("change", () => {
  const file = $("upload-file").files?.[0];
  if (!homeworkReady || !file) return sendPhoto(file);
  $("upload-file").value = "";
  homework.fromFile(file);
});
$("cam-cancel").addEventListener("click", () => stopAiming());
$("cam").addEventListener("click", async () => {
  // While this device's camera starts (the browser may be asking for it) «Cámara» opens nothing: the
  // ways to take a photo came back over a camera about to show, and both had the board.
  if (photos) return homeworkReady && !aiming ? homework.open() : aimCamera();
  const turning = room;
  if (!turning) return;
  try {
    await turning.localParticipant.setCameraEnabled(!turning.localParticipant.isCameraEnabled);
  } catch (error) {
    cameraTrouble(errorText(error, "name"));
  }
  if (turning === room) showCamera();
});

// SE13 ¿Terminamos por hoy?: «Terminar» asks first, «Seguir» goes back to the session.
$("end").addEventListener("click", () => {
  if (!room) return finishSession();
  writeWords($("end-confirm-title"), "end_confirm");
  writeWords($("end-keep"), "end_keep");
  writeWords($("end-yes"), "end_session");
  // <dialog> is Safari 15.4 and later; before it the browser's own confirm asks the same.
  if (typeof $("end-confirm").showModal !== "function") {
    if (confirm($("end-confirm-title").textContent)) finishSession();
    return;
  }
  $("end-confirm").showModal();
  // The question takes the focus, not «Seguir»: no ring on a tap, and a screen reader reads it first.
  $("end-confirm-title").focus();
});
$("end-keep").addEventListener("click", () => $("end-confirm").close());
$("end-yes").addEventListener("click", () => {
  $("end-confirm").close();
  finishSession();
});

// «Intentar otra vez» when Aule did not arrive: this attempt is closed with the
// platform, without the goodbye, and A05 shows again with the same purpose. It
// never started, so the plan does not count it. A new session waits for the
// close (startSession), since the platform starts no other until then.
$("retry-session").addEventListener("click", () => {
  const id = sessionId;
  if ((tutorCame && !tutorLate) || !teardown({ quiet: true })) return;
  if (id) ending = sessionAction("end", { session_id: id }).then(() => {}, () => {});
  back();
});

// --- The whiteboard's tab and its tools (session-tools.ts, FIGMA.md D55) ---------
//
// Each tool presses a control this page already has. «Repetir» goes back over the
// step the board has in hand: its drawing again, with what Aule said of it under
// it, and the steps' strip to go on from there.
// --- A photo of the homework, read into a sheet the student approves (D59) ----------
//
// «Cámara» among the tools offers this device's camera or the family's phone; the photo
// shows beside the sheet the tutor reads from it, and the approved sheet is a tile in
// the board's corner that swaps with it (homework-photo.ts).
const homework = setupHomeworkPhoto({
  $,
  say: (key) => words(key, sessionLanguage()),
  language: sessionLanguage,
  passing: (key) => {
    const language = sessionLanguage();
    showPassingMessage(words(key, language), language);
  },
  session: () => sessionId,
  aim: () => {
    aimCamera();
  },
  staged: showStage,
  // The conversation says the student showed their homework, as for «Mostrar mi tarea».
  shown: () => {
    const line = item("");
    writeWords(line, "shown_work");
    line.dataset.who = "you";
    line.dataset.name = words("you", sessionLanguage());
    $("transcript").append(line);
    followTranscript(true);
  },
  fetch: (input, init) => fetch(input, init),
  decode: decodePhoto,
});

let microphoneBeforeClass: boolean | undefined;
const handoff = setupHandoff({
  element: $, language: sessionLanguage,
  eligible: () => current() === "session" && !firstMeeting && !connectionLost && !aiming && !showing
    && !talking && !closingTurn && !microphoneOpening && !$("type-send").disabled && $("homework-review").hidden
    && !document.querySelector("dialog[open]") && $("stage").dataset.shows !== "choose",
  async microphone(connected) {
    // A learner who joined by typing can grant the mic for this call alone.
    const before = connected.localParticipant.getTrackPublication(Track.Source.Microphone)?.track?.mediaStreamTrack;
    const borrowed = !wanted.mic && before?.readyState !== "live";
    await ensureMicrophone(connected);
    const track = connected.localParticipant.getTrackPublication(Track.Source.Microphone)?.track?.mediaStreamTrack;
    return () => {
      if (borrowed && (connected !== room || !wanted.mic)) track?.stop();
    };
  },
  message: key => showPassingMessage(words(key, sessionLanguage()), sessionLanguage()),
  change: status => {
    const leading = status !== "idle";
    const returned = !leading && microphoneBeforeClass !== undefined;
    if (talking || closingTurn) {
      turnGeneration++;
      void stopTalking("cancel_turn");
    }
    if (status === "teacher") {
      microphoneBeforeClass = wanted.mic;
      wanted.mic = true;
      progressiveBoard?.suspend();
      sessionTools.reset();
    } else if (!leading && microphoneBeforeClass !== undefined) {
      wanted.mic = microphoneBeforeClass;
      microphoneBeforeClass = undefined;
    }
    setRound($("mic"), wanted.mic);
    $("avatar-card").toggleAttribute("data-teacher", leading);
    $("type").hidden = leading;
    $("stage").toggleAttribute("inert", leading);
    if (returned && room && !connectionLost) showIntro("returned");
    showTalk();
    showCamera();
  },
});

const sessionTools = setupSessionTools($, sessionLanguage, {
  canReplay: () => boardHistory.steps.length > 0,
  replay: () => boardHistory.move(0),
  back: () => homework.close(),
});
// A session shows with its tools away, and their words in its language.
onShow("session", () => {
  keepSessionClips();
  sessionTools.reset();
  boardDock.reset();
});
// --- End of the whiteboard's tab and its tools -----------------------------------
