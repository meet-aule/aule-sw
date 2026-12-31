// A family's students: who each one is for the tutor, what the family allows,
// and what is kept about them. Every call here is made as the signed-in
// guardian, never as the team, so the platform only answers for their family.

import { LANGUAGES, type Settings } from "./config.ts";
import { PlatformError, platform, type Session, type SessionSpeech } from "./session.ts";

import { rememberedSketch } from "./student-sketch.ts";
import { planOf } from "./class-plan.ts";
import { standingOf } from "./exam.ts";
import { localeOf } from "../web/src/i18n.ts";
import {
  IMPROVEMENT_POLICY, STATISTICS_POLICY, type ImprovementChoice, type StatisticsChoice,
  INTERESTS, MAX_INTERESTS, GRADES, TONES, MASCOTS, SUBJECTS, OBJECTIVE_KINDS, RELATIONSHIPS, END_REASONS, FIRST_MEETING,
  type Student, type Profile, type Grade, type Subject, type Objective, type Experiment, type SchoolMethods, type Mascot, type Known, type SessionFacts, type SummaryPage,
} from "../web/src/contracts/student.ts";
export {
  GRADES, TONES, MASCOTS, SUBJECTS, OBJECTIVE_KINDS, RELATIONSHIPS, END_REASONS,
  type Grade, type Tone, type Mascot, type Subject, type Relationship, type ObjectiveKind, type Profile,
  type SchoolMethods, type Student, type Objective, type Known, type EndReason, type SessionFacts,
} from "../web/src/contracts/student.ts";

const MAX_NAME_CHARS = 40;
const MAX_INTEREST_CHARS = 40;
const MAX_NOTE_CHARS = 200;
const MAX_TOPIC_CHARS = 200;
// The terms a guardian agrees to on this page; recorded with each consent.
// "-v8": the text of the Figma's P04 (voice, and the notebook's pictures when
// the camera is used), so each record says which text the guardian saw.
// "-v9" adds under it that Aule uses providers in the United States.
const POLICY_VERSION = "playground-2026-12-v9";
// The language the guardian read those terms in, by the locale its words are
// written in (words/*.ts): one of the page's own, never a tag of the browser's.
const CONSENT_LOCALES = LANGUAGES.map((language) => localeOf(language));

function oneOf<T extends string>(known: readonly T[], value: unknown): T | null {
  return known.find((item) => item === value) ?? null;
}

const absent = (value: unknown) => value === undefined || value === null || value === "";

/** An id as the platform writes a subject's and a method's. */
const METHOD_ID = /^[a-z0-9][a-z0-9._-]{0,79}$/;
const MAX_METHODS = 10;

/**
 * The methods in what the page or the platform sent: a subject's method each,
 * both ids. Null for none chosen; undefined when what was sent is not that,
 * a text someone typed included.
 */
function schoolMethods(value: unknown): SchoolMethods | null | undefined {
  if (value === null) return null;
  if (typeof value !== "object" || Array.isArray(value)) return undefined;
  const chosen = Object.entries(value as Record<string, unknown>);
  if (chosen.length > MAX_METHODS) return undefined;
  const kept: SchoolMethods = {};
  for (const [subject, method] of chosen) {
    if (!METHOD_ID.test(subject) || typeof method !== "string" || !METHOD_ID.test(method)) return undefined;
    kept[subject] = method;
  }
  return chosen.length ? kept : null;
}

function texts(value: unknown, most: number, longest: number): string[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > most) return null;
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item !== "string") return null;
    const text = item.trim();
    if (!text || text.length > longest) return null;
    seen.add(text);
  }
  return [...seen];
}

type Preferences = Pick<Profile, "interests" | "tone" | "note">;
type GradedProfile = Profile & { grade: Grade };

/** The three answers from the home. A partial save cannot change any other field. */
export function preferencesFrom(body: Record<string, unknown>): Preferences | null {
  const interests = texts(body.interests, MAX_INTERESTS, MAX_INTEREST_CHARS);
  const tone = oneOf(TONES, body.tone);
  const note = typeof body.note === "string" ? body.note.trim() : null;
  if (!Array.isArray(body.interests) || !interests || interests.some(item => !oneOf(INTERESTS, item))) return null;
  if (!tone || note === null || note.length > MAX_NOTE_CHARS) return null;
  return { interests, tone, note };
}

/** The profile in what the page sent, or null when any part of it is not one. */
export function profileFrom(body: Record<string, unknown>): GradedProfile | null {
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const grade = oneOf(GRADES, body.grade);
  const interests = texts(body.interests, MAX_INTERESTS, MAX_INTEREST_CHARS);
  const tone = body.tone === undefined ? "calido" : oneOf(TONES, body.tone);
  const note = body.note === undefined ? "" : typeof body.note === "string" ? body.note.trim() : null;
  const subjects = absent(body.subjects) ? [] : texts(body.subjects, SUBJECTS.length, 40);
  const relationship = absent(body.relationship) ? null : oneOf(RELATIONSHIPS, body.relationship);
  const methods = body.school_methods === undefined ? null : schoolMethods(body.school_methods);
  const flags = [body.remembers, body.keeps_transcripts].every(
    (flag) => flag === undefined || typeof flag === "boolean",
  );
  if (
    !name ||
    name.length > MAX_NAME_CHARS ||
    grade === null ||
    interests === null ||
    tone === null ||
    note === null ||
    note.length > MAX_NOTE_CHARS ||
    subjects === null ||
    subjects.some((subject) => oneOf(SUBJECTS, subject) === null) ||
    (relationship === null && !absent(body.relationship)) ||
    methods === undefined ||
    !flags
  ) {
    return null;
  }
  return {
    name,
    grade,
    language: oneOf(LANGUAGES, body.language) ?? "es",
    interests,
    tone,
    note,
    subjects: absent(body.subjects) ? null : (subjects as Subject[]),
    // Only what the guardian answered: what the page did not send is no answer,
    // never a refusal they did not give, and nothing is kept without their yes.
    ...(typeof body.remembers === "boolean" ? { remembers: body.remembers } : {}),
    ...(typeof body.keeps_transcripts === "boolean" ? { keepsTranscripts: body.keeps_transcripts } : {}),
    relationship,
    // Only when the page asked: what it did not send stays as the family chose it.
    ...(body.school_methods === undefined ? {} : { schoolMethods: methods }),
  };
}

/**
 * The objective in what the page sent: undefined when there is none, null when
 * what was sent is not one.
 */
export function objectiveFrom(value: unknown): Objective | null | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "object" || Array.isArray(value)) return null;
  const sent = value as Record<string, unknown>;
  const kind = oneOf(OBJECTIVE_KINDS, sent.kind);
  const subject = sent.subject === "other" ? "other" : oneOf(SUBJECTS, sent.subject);
  const topic = sent.topic === undefined ? "" : typeof sent.topic === "string" ? sent.topic.trim() : null;
  const due = absent(sent.due) ? null : sent.due;
  const dated = due === null || (typeof due === "string" && isDay(due));
  if (kind === null || subject === null || topic === null || topic.length > MAX_TOPIC_CHARS || !dated) {
    return null;
  }
  return { kind, subject, topic, due: due as string | null };
}

/**
 * The locale the guardian read the consent in, as the page sent it with a new
 * student: undefined when it sent none, null when what it sent is not one.
 */
export function consentLocaleFrom(value: unknown): string | null | undefined {
  return value === undefined ? undefined : oneOf(CONSENT_LOCALES, value);
}

/** Only the separate, versioned permission can carry a sex. No choice means no write. */
export function statisticsFrom(value: unknown): StatisticsChoice | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { granted, sex, locale, policy_version } = value as Record<string, unknown>;
  if (!consentLocaleFrom(locale) || typeof locale !== "string" || typeof policy_version !== "string") return null;
  if (!/^playground-statistics-v[0-9]{1,8}$/.test(policy_version)) return null;
  if (granted === false && sex === undefined) return { granted, locale, policy_version };
  if (granted === true && policy_version === STATISTICS_POLICY && (sex === "female" || sex === "male")) return { granted, sex, locale, policy_version };
  return null;
}

/** A guardian's answer on keeping what is said to improve Aule. A yes is only to the text the page shows. */
export function improvementFrom(value: unknown): ImprovementChoice | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { granted, locale, policy_version } = value as Record<string, unknown>;
  if (!consentLocaleFrom(locale) || typeof locale !== "string" || typeof policy_version !== "string") return null;
  if (typeof granted !== "boolean" || !/^playground-improvement-v[0-9]{1,8}$/.test(policy_version)) return null;
  return granted && policy_version !== IMPROVEMENT_POLICY ? null : { granted, locale, policy_version };
}

export async function improvement(settings: Settings, token: string, id: string, choice?: ImprovementChoice) {
  const data = await platform(settings, `${pathOf(id)}/improvement`, choice, token, choice ? "PUT" : undefined) as Record<string, unknown>;
  if (typeof data?.granted !== "boolean" || (choice && data.granted !== choice.granted)) {
    throw new PlatformError("the improvement choice was not confirmed");
  }
  return { granted: data.granted };
}

export async function statistics(settings: Settings, token: string, id: string, choice?: StatisticsChoice) {
  const data = await platform(settings, `${pathOf(id)}/statistics`, choice, token, choice ? "PUT" : undefined) as Record<string, unknown>;
  if (choice) {
    if (data?.granted !== choice.granted) throw new PlatformError("the statistics choice was not confirmed");
    return { granted: choice.granted };
  }
  if (data?.sex !== null && data?.sex !== "female" && data?.sex !== "male") throw new PlatformError("invalid statistics response");
  return { sex: data.sex };
}

/** A real day written as YYYY-MM-DD. */
function isDay(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const day = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === text;
}

type Child = {
  id?: unknown;
  nickname?: unknown;
  birth_year?: unknown;
  grade?: unknown;
  language?: unknown;
  interests?: unknown;
  notes?: unknown;
  tutor_persona?: unknown;
  tutor_persona_note?: unknown;
  tutor_mascot?: unknown;
  class_plan?: unknown;
  subjects?: unknown;
  school_methods?: unknown;
};
type Consent = { voice?: unknown; memory?: unknown; transcripts?: unknown };

function studentOf(child: Child, consent: Consent, relationship: unknown, firstMeeting?: unknown, told?: unknown, freeDiagnosis?: unknown, exam?: unknown): Student {
  if (typeof child.id !== "string" || typeof child.nickname !== "string") {
    throw new PlatformError("the platform sent no student");
  }
  const strings = (value: unknown) =>
    Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
  return {
    id: child.id,
    name: child.nickname,
    grade: oneOf(GRADES, child.grade),
    language: oneOf(LANGUAGES, child.language) ?? "es",
    interests: strings(child.interests),
    tone: oneOf(TONES, child.tutor_persona) ?? "calido",
    note: typeof child.tutor_persona_note === "string" ? child.tutor_persona_note : "",
    subjects:
      "subjects" in child
        ? strings(child.subjects).flatMap((subject) => oneOf(SUBJECTS, subject) ?? [])
        : null,
    remembers: consent.memory === true,
    keepsTranscripts: consent.transcripts === true,
    relationship: oneOf(RELATIONSHIPS, relationship),
    mascot: oneOf(MASCOTS, child.tutor_mascot) ?? "cuy",
    // From a platform that keeps it: what the family chose, or null for «No lo sé».
    ...("school_methods" in child ? { schoolMethods: schoolMethods(child.school_methods) ?? null } : {}),
    ...meetingOf(firstMeeting),
    ...(told === true ? { told } : {}),
    // Both answers are kept: a profile that could not be read has neither, and is not one whose diagnosis is done.
    ...(typeof freeDiagnosis === "boolean" ? { freeDiagnosis } : {}),
    ...standingOf(exam),
    ...daysOf(child.class_plan),
  };
}

/** The student's class days, from a platform that keeps them. */
function daysOf(sent: unknown): Pick<Student, "classPlan"> {
  const classPlan = planOf(sent);
  return classPlan === undefined ? {} : { classPlan };
}

/** How the student's first meeting stands, from a platform that says it (`first_session.status`). */
function meetingOf(meeting: unknown): Pick<Student, "firstMeeting"> {
  const status = meeting && typeof meeting === "object" ? (meeting as { status?: unknown }).status : undefined;
  const known = oneOf(FIRST_MEETING, status);
  return known ? { firstMeeting: known } : {};
}

const pathOf = (id: string) => `/v1/children/${encodeURIComponent(id)}`;

async function fetchChild(
  settings: Settings,
  token: string,
  id: string,
): Promise<{ child: Child; consent: Consent; relationship: unknown; firstMeeting: unknown; told: unknown; freeDiagnosis: unknown; exam: unknown }> {
  const answer = (await platform(settings, pathOf(id), undefined, token)) as {
    child?: Child;
    consent?: Consent;
    relationship?: unknown;
    first_session?: unknown;
    family_told?: unknown;
    free_diagnosis?: unknown;
    exam?: unknown;
  };
  return {
    child: answer.child ?? {},
    consent: answer.consent ?? {},
    relationship: answer.relationship,
    firstMeeting: answer.first_session,
    told: answer.family_told,
    freeDiagnosis: answer.free_diagnosis,
    exam: answer.exam,
  };
}

export async function readStudent(settings: Settings, token: string, id: string): Promise<Student> {
  const kept = await fetchChild(settings, token, id);
  return studentOf(kept.child, kept.consent, kept.relationship, kept.firstMeeting, kept.told, kept.freeDiagnosis, kept.exam);
}

// Only enrich the family list. Profile reads, edits and session startup never need the drawing.
async function withSketch(settings: Settings, token: string, student: Student): Promise<Student> {
  if (!student.remembers) return student;
  try {
    const answer = await platform(settings, `${pathOf(student.id)}/memories?limit=${MAX_MEMORIES}`,
      undefined, token, undefined, {}, 500) as { memories?: unknown };
    const sketch = rememberedSketch(answer.memories);
    if (sketch) return { ...student, sketch };
  } catch {
    // The drawing is optional, including on an older or slow platform.
  }
  return student;
}

// An account can hold hundreds of students. Reading them all at once opened a thousand connections
// to the platform and left it without file descriptors for every other family.
const READS_AT_ONCE = 8;

/** Each student of a family as the page shows them; one that cannot be read keeps only its name. */
export async function readStudents(
  settings: Settings,
  token: string,
  list: { id: string; name: string }[],
): Promise<({ id: string; name: string } | Student)[]> {
  const students: ({ id: string; name: string } | Student)[] = [...list];
  const queue = list.entries();
  await Promise.all(Array.from({ length: READS_AT_ONCE }, async () => {
    for (const [index, { id }] of queue) {
      try {
        students[index] = await withSketch(settings, token, await readStudent(settings, token, id));
      } catch (error) {
        if (!(error instanceof PlatformError)) throw error;
      }
    }
  }));
  return students;
}

function consent(settings: Settings, token: string, id: string, purpose: string, granted: boolean) {
  const body = { purpose, granted, policy_version: POLICY_VERSION };
  return platform(settings, `${pathOf(id)}/consents`, body, token);
}

function childBody(profile: Profile, keepsSubjects: boolean): Record<string, unknown> {
  return {
    nickname: profile.name,
    grade: profile.grade,
    language: profile.language,
    interests: profile.interests,
    tutor_persona: profile.tone,
    // An empty note removes the one that was there; so does an empty relationship.
    tutor_persona_note: profile.note,
    relationship: profile.relationship ?? "",
    ...(keepsSubjects && profile.subjects ? { subjects: profile.subjects } : {}),
    // Left out unless the page asked, so the platform keeps what was chosen.
    ...(profile.schoolMethods !== undefined ? { school_methods: profile.schoolMethods } : {}),
  };
}

/**
 * A new student in the signed-in guardian's family, with the consent they just
 * gave on the page, in one request: the platform writes the child and the
 * answers in one transaction, so no child is left without the voice consent
 * every session asks for. The voice is processed to answer; what is
 * remembered and whether the written conversation is kept are theirs to
 * choose. `locale` is the language they read the consent in.
 */
export async function createStudent(
  settings: Settings,
  token: string,
  familyId: string,
  profile: GradedProfile,
  locale?: string,
  statistics?: StatisticsChoice,
  improvement?: ImprovementChoice,
): Promise<{ id: string; name: string }> {
  const created = (await platform(
    settings,
    `/v1/families/${encodeURIComponent(familyId)}/children`,
    {
      // Subjects are sent along; a platform that does not keep them leaves them out.
      ...childBody(profile, true),
      consents: {
        voice: true,
        ...(statistics ? { statistics } : {}),
        ...(improvement ? { improvement } : {}),
        ...(profile.remembers === undefined ? {} : { memory: profile.remembers }),
        ...(profile.keepsTranscripts === undefined ? {} : { transcripts: profile.keepsTranscripts }),
        policy_version: POLICY_VERSION,
        // Without one, the platform records the answers as given in Spanish (es-PE).
        ...(locale ? { locale } : {}),
      },
    },
    token,
  )) as { id?: unknown; child?: { id?: unknown } };
  const id = typeof created.id === "string" ? created.id : created.child?.id;
  if (typeof id !== "string") throw new PlatformError("the platform sent no student");
  return { id, name: profile.name };
}

/**
 * Changes a student's profile and what the family allows. What the page does
 * not show (the year of birth, the team's notes) is kept as it was, and a
 * consent is recorded only when the page answered it and the answer changed.
 */
export async function saveStudent(settings: Settings, token: string, id: string, changes: GradedProfile | Preferences): Promise<Student> {
  const kept = await fetchChild(settings, token, id);
  let profile: Profile;
  if ("name" in changes) {
    profile = changes;
  } else {
    // The platform requires these even for a partial update. Leave subjects, methods
    // and both consent answers out entirely, even if they changed in another tab.
    const { name, grade, language, relationship } = studentOf(kept.child, kept.consent, kept.relationship);
    profile = { name, grade, language, relationship, subjects: null, ...changes };
  }
  const body = {
    ...childBody(profile, "subjects" in kept.child),
    ...(typeof kept.child.birth_year === "number" ? { birth_year: kept.child.birth_year } : {}),
    ...(typeof kept.child.notes === "string" ? { notes: kept.child.notes } : {}),
  };
  await platform(settings, pathOf(id), body, token, "PUT");
  if (profile.remembers !== undefined && (kept.consent.memory === true) !== profile.remembers) {
    await consent(settings, token, id, "memory", profile.remembers);
  }
  if (profile.keepsTranscripts !== undefined && (kept.consent.transcripts === true) !== profile.keepsTranscripts) {
    await consent(settings, token, id, "transcripts", profile.keepsTranscripts);
  }
  return readStudent(settings, token, id);
}

/**
 * Keeps the mascot the student chose as a session starts, so the next one
 * offers it first. Nothing else of the student changes.
 */
export async function chooseMascot(settings: Settings, token: string, id: string, mascot: Mascot): Promise<{ mascot: Mascot }> {
  await platform(settings, `${pathOf(id)}/tutor_mascot`, { mascot }, token, "PUT");
  return { mascot };
}

/** Removes one student of the signed-in guardian's family, and everything kept about them. */
export function removeStudent(settings: Settings, token: string, id: string): Promise<unknown> {
  return platform(settings, pathOf(id), undefined, token, "DELETE");
}

const MAX_MEMORIES = 20;
const MAX_SESSIONS = 5;
const MAX_NEXT = 3;

type Reviews = { reviews?: { session_id?: unknown; created_at?: unknown; summary?: unknown; next_step?: unknown }[] };

/** The review's summaries Configurar shows for a student (`known`), newest first. */
function summariesOf(reviews: Reviews): Known["sessions"] {
  return (reviews.reviews ?? [])
    .flatMap((review) =>
      typeof review.summary === "string" && typeof review.created_at === "string"
        ? [
            {
              // The instant, as the latest sessions give theirs: its date in UTC is the next day's for a family
              // that studies at night, and only the page knows where the family is.
              day: review.created_at,
              summary: review.summary,
              next: typeof review.next_step === "string" ? review.next_step : "",
              // Which session it is of, so the family can report the summary (ai-report.ts).
              ...(typeof review.session_id === "string" ? { session_id: review.session_id } : {}),
            },
          ]
        : [],
    )
    .slice(0, MAX_SESSIONS);
}

/** A bounded page of whole observation groups for the signed-in family. */
export async function memoryPage(settings: Settings, token: string, id: string, before?: string): Promise<Pick<Known, "memories" | "memoryNext">> {
  const params = new URLSearchParams({ limit: String(MAX_MEMORIES), groups: "true" });
  if (before) params.set("before", before);
  const result = await platform(settings, `${pathOf(id)}/memories?${params}`, undefined, token) as {
    memories?: { id?: unknown; content?: unknown; related_to?: unknown }[];
    next?: unknown;
  };
  return {
    memories: (result.memories ?? [])
      .flatMap((memory) =>
        typeof memory.id === "string" && typeof memory.content === "string"
          ? [{ id: memory.id, text: memory.content, ...(typeof memory.related_to === "string" ? { relatedTo: memory.related_to } : {}) }]
          : [],
      ),
    ...(typeof result.next === "string" ? { memoryNext: result.next } : {}),
  };
}

// A finished session may still be waiting for its review. Only the pending flag
// leaves this server. Old failures and sessions that never started need no poll.
async function pendingReview(settings: Settings, token: string, id: string) {
  const recent = await platform(settings, `${pathOf(id)}/sessions?limit=${LATEST_SESSIONS}`, undefined, token) as {
    sessions?: { started_at?: unknown; ended_at?: unknown; reviewed?: unknown }[];
  };
  const last = recent.sessions?.find(row => typeof row.started_at === "string" && typeof row.ended_at === "string");
  if (last?.reviewed !== false || typeof last.ended_at !== "string") return false;
  const age = Date.now() - Date.parse(last.ended_at);
  return age >= 0 && age <= 10 * 60_000;
}

/** The editor reads the full profile. A summary refresh never requests memories. */
export async function known(settings: Settings, token: string, id: string, summariesOnly = false): Promise<Known | SummaryPage> {
  // Read status first. Once it says done, the next read must see the committed review.
  const pending = summariesOnly && await pendingReview(settings, token, id).catch(() => null);
  const [skills, page, reviews] = (await Promise.all([
    platform(settings, `${pathOf(id)}/skills`, undefined, token),
    summariesOnly ? null : memoryPage(settings, token, id),
    platform(settings, `${pathOf(id)}/reviews`, undefined, token),
  ])) as [
    {
      skills?: { skill_id?: unknown; mastered?: unknown; attempts?: unknown }[];
      next?: { skill_id?: unknown; name?: unknown; reason?: unknown }[];
      reinforce?: unknown;
    },
    Awaited<ReturnType<typeof memoryPage>> | null,
    Reviews,
  ];
  const worked = (skills.skills ?? []).filter((skill) => typeof skill.attempts === "number" && skill.attempts > 0);
  const mastered = worked.filter((skill) => skill.mastered === true).length;
  const workedIds = new Set(worked.map((skill) => skill.skill_id).filter((id): id is string => typeof id === "string" && id.length > 0));
  const practiceNames = (reason: "review_due" | "in_progress") => (skills.next ?? [])
    .filter((item) => item.reason === reason && typeof item.skill_id === "string" && workedIds.has(item.skill_id))
    .flatMap((item) => typeof item.name === "string" && item.name.trim() ? [item.name.trim()] : [])
    .slice(0, MAX_NEXT);
  // What the student got wrong and has not mastered, as the summary's email names it. It is what a
  // family looks for, so what is merely under way gives way to it, and no skill is named twice.
  const reinforce = (Array.isArray(skills.reinforce) ? skills.reinforce : [])
    .flatMap((name) => typeof name === "string" && name.trim() ? [name.trim()] : [])
    .slice(0, MAX_NEXT);
  const practice = {
    reinforce,
    revisit: practiceNames("review_due").filter((name) => !reinforce.includes(name)),
    ongoing: reinforce.length ? [] : practiceNames("in_progress"),
  };
  const sessions = summariesOf(reviews);
  if (!page) return { practice, sessions, pending };
  return {
    mastered,
    practising: worked.length - mastered,
    practice,
    next: (skills.next ?? [])
      .flatMap((item) => (typeof item.name === "string" && item.name ? [item.name] : []))
      .slice(0, MAX_NEXT),
    ...page,
    sessions,
  };
}

export function restartRapport(settings: Settings, token: string, id: string, forget: boolean): Promise<unknown> {
  return platform(settings, `${pathOf(id)}/rapport`, { forget }, token);
}

/** Forgets one thing remembered about a student. */
export function forget(settings: Settings, token: string, id: string, memoryId: string): Promise<unknown> {
  return platform(settings, `${pathOf(id)}/memories/${encodeURIComponent(memoryId)}`, undefined, token, "DELETE");
}

const LATEST_SESSIONS = 3;
const MAX_SKILLS_SHOWN = 2;
const MAX_SKILL_CHARS = 80;
const MAX_EXERCISES = 50;
const MAX_BREAKS = 20;

const whole = (value: unknown, most: number): number | null =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= most ? value : null;

function factsOf(session: Record<string, unknown>): SessionFacts | null {
  const day = typeof session.started_at === "string" && !Number.isNaN(Date.parse(session.started_at)) ? session.started_at : null;
  if (day === null) return null;
  const seconds = session.seconds;
  const objective = typeof session.objective === "object" && session.objective !== null ? (session.objective as Record<string, unknown>) : {};
  const exercises = typeof session.exercises === "object" && session.exercises !== null ? (session.exercises as Record<string, unknown>) : {};
  const tried = whole(exercises.tried, MAX_EXERCISES);
  const right = whole(exercises.right, MAX_EXERCISES);
  const counted = tried !== null && right !== null && right <= tried;
  const skills = Array.isArray(session.skills) ? session.skills : [];
  return {
    day,
    minutes: typeof seconds === "number" && Number.isFinite(seconds) && seconds >= 0 ? Math.max(1, Math.round(seconds / 60)) : null,
    kind: oneOf([...OBJECTIVE_KINDS, "experiment"] as const, objective.kind),
    subject: objective.subject === "other" ? "other" : oneOf(SUBJECTS, objective.subject),
    skills: skills
      .filter((skill): skill is string => typeof skill === "string" && skill.trim().length > 0 && skill.length <= MAX_SKILL_CHARS)
      .slice(0, MAX_SKILLS_SHOWN),
    tried: counted ? tried : 0,
    breaks: whole(session.breaks, MAX_BREAKS) ?? 0,
    ending: oneOf(END_REASONS, session.end_reason),
  };
}

/**
 * A student's latest sessions as facts the home can show (FIGMA.md D35), from
 * the platform's guardian-scoped GET /v1/children/{id}/sessions/facts: when, how
 * long, what for, which skills, the exercises and the breaks, and how it
 * ended. Anything else in the answer is left behind, and a session whose
 * start is not a date is not shown.
 */
export async function latestSessions(settings: Settings, token: string, id: string): Promise<{ sessions: SessionFacts[] }> {
  const answer = (await platform(settings, `${pathOf(id)}/sessions/facts?limit=${LATEST_SESSIONS}`, undefined, token)) as { sessions?: unknown };
  const sessions = Array.isArray(answer.sessions) ? answer.sessions : [];
  return {
    sessions: sessions
      .flatMap((session) => (typeof session === "object" && session !== null ? (factsOf(session as Record<string, unknown>) ?? []) : []))
      .slice(0, LATEST_SESSIONS),
  };
}

/**
 * A session for one of the signed-in guardian's students, for what the family
 * said it is for. Where this page is set to, the session engine is asked for;
 * the platform uses it when it covers what the session is for, and the tutor
 * runs the session otherwise.
 */
export async function startSession(
  settings: Settings,
  token: string,
  id: string,
  speech: SessionSpeech,
  objective?: Objective,
  practicing = false,
  experiment?: Experiment,
  examQuestion?: { exam: string; question: number },
): Promise<Session> {
  const body = {
    audience: "child",
    progressive_board: true,
    ...speech,
    child_id: id,
    ...(objective ? { objective } : {}),
    // One of the team's scripts, in place of a lesson. The platform decides who may.
    ...(experiment ? { experiment } : {}),
    // A question of their diagnosis to go over, in place of an objective.
    ...(examQuestion ? { exam_question: examQuestion } : {}),
    // The engine selects its own exercise; the conversational tutor can use this sheet's question.
    ...(settings.engine && !practicing && !experiment && !examQuestion ? { engine: true } : {}),
  };
  return (await platform(settings, "/v1/sessions", body, token)) as Session;
}
