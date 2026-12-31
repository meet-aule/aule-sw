// Student profiles and session facts exchanged between the playground and its server.
import type { Language } from "../i18n.ts";
import type { ClassPlan } from "./class-plan.ts";
import type { ExamStanding } from "./exam.ts";

export const GRADES = ["P1", "P2", "P3", "P4", "P5", "P6", "S1", "S2", "S3", "S4", "S5"] as const;
export type Grade = (typeof GRADES)[number];

// Sent only with a guardian's explicit choice. Never part of a Student or a session.
export const STATISTICS_POLICY = "playground-statistics-v1";
export type ReportedSex = "female" | "male";
export type StatisticsChoice = { policy_version: string; locale: string } & (
  | { granted: true; sex: ReportedSex }
  | { granted: false }
);
// Keeping what is said for 30 days to improve Aule: an answer of its own, never part of a Student.
export const IMPROVEMENT_POLICY = "playground-improvement-v1";
export type ImprovementChoice = { granted: boolean; policy_version: string; locale: string };
// Things many students like, to pick from; a family can add its own. These are
// what is saved for each, the same in every language: the tutor reads them, and
// a family that changes the page's language keeps what it chose.
export const INTERESTS = [
  "fútbol",
  "vóley",
  "baile",
  "música",
  "dibujo",
  "videojuegos",
  "animales",
  "dinosaurios",
  "el espacio",
  "cocina",
  "cuentos",
  "inventos",
] as const;
export const MAX_INTERESTS = 10;

/** How the tutor talks. Its name is never the family's to change. */
export const TONES = ["calido", "jugueton", "aventurero", "tranquilo"] as const;
export type Tone = (typeof TONES)[number];
/**
 * The animals the tutor can look like in a session, the cuy first and by
 * default (web/src/mascots.ts draws them; the platform's TUTOR_MASCOTS).
 */
export const MASCOTS = ["cuy", "rex", "miso", "hop", "bao", "axolotl", "spinosaurus", "velociraptor", "hummingbird", "platypus"] as const;
export type Mascot = (typeof MASCOTS)[number];
export const SUBJECTS = ["matematica", "comunicacion", "ciencia", "personal_social", "ingles"] as const;
export type Subject = (typeof SUBJECTS)[number];
/** The scripts only the team can try, as the platform names them (sessions.rs `EXPERIMENTS`). */
export const EXPERIMENTS = ["teach", "family", "call"] as const;
export type Experiment = (typeof EXPERIMENTS)[number];
export const OBJECTIVE_KINDS = ["homework", "exam_prep", "exam_review", "explore"] as const;
/**
 * What a guardian can be to a student, as the platform codes it (FHIR R4
 * RelatedPerson.relationship, HL7 v3 RoleCode): mother, father, stepmother,
 * stepfather, grandmother, grandfather, aunt, uncle, sibling, legal guardian,
 * other family member.
 */
export const RELATIONSHIPS = [
  "MTH",
  "FTH",
  "STPMTH",
  "STPFTH",
  "GRMTH",
  "GRFTH",
  "AUNT",
  "UNCLE",
  "SIB",
  "GUARD",
  "FAMMEMB",
] as const;
export type Relationship = (typeof RELATIONSHIPS)[number];
export type ObjectiveKind = (typeof OBJECTIVE_KINDS)[number];

export type Profile = {
  name: string;
  /** Older profiles may have no grade. Creating or editing a profile requires one. */
  grade: Grade | null;
  language: Language;
  interests: string[];
  tone: Tone;
  /** One line from the family about how to talk to the student; empty for none. */
  note: string;
  /** Null when the platform does not keep subjects, so the page does not offer them. */
  subjects: Subject[] | null;
  /**
   * What is remembered between sessions, and whether the written conversation
   * is kept: the guardian's answers, left out where the page sent none. No
   * answer is no record, and a purpose never answered is not granted.
   */
  remembers?: boolean;
  keepsTranscripts?: boolean;
  /** What the signed-in guardian is to the student; null when they would rather not say. */
  relationship: Relationship | null;
  /**
   * The method the student's school teaches each subject with, by the platform's
   * ids: null for «No lo sé», and left out when the page did not ask, which
   * leaves what the family chose as it is. Never a school's name.
   */
  schoolMethods?: SchoolMethods | null;
};

/** A subject's method, by the platform's ids for both: `{ math: "fichas" }`. */
export type SchoolMethods = Record<string, string>;

/**
 * How a student's guided first meeting stands, as the platform derives it
 * from the meeting's stored progress. One in progress was started and neither
 * finished nor declined, even if its room was cut: the platform takes it up in
 * their next session, whatever that session is asked for.
 */
export const FIRST_MEETING = ["not_started", "in_progress", "finished", "declined"] as const;
export type FirstMeeting = (typeof FIRST_MEETING)[number];

/** A student as the page shows them: the profile, and the mascot their latest session had. */
export type Student = Profile & {
  id: string;
  mascot: Mascot;
  /** Read-only illustration from a remembered preference. Never part of a profile write. */
  sketch?: (typeof INTERESTS)[number];
  /** Read-only, absent where the platform offers no guided first meeting. Never part of a profile write. */
  firstMeeting?: FirstMeeting;
  /** Read-only: the family told Aule something about them. What it told is asked for on its own (family-words.ts). */
  told?: boolean;
  /**
   * Read-only: whether their diagnosis is still to be finished, from a platform that says it. It is free to
   * them only while the family's plan says so too (`free_diagnosis`, steps.ts startOf).
   */
  freeDiagnosis?: boolean;
  /** Read-only, from a platform where their diagnosis is an exam on the screen: how it stands. */
  exam?: ExamStanding;
  /** Read-only, absent from a platform that keeps no class days: the days the family chose, or null for none. */
  classPlan?: ClassPlan | null;
};

/** What the family says a session is for, before it starts. */
export type Objective = {
  kind: ObjectiveKind;
  subject: Subject | "other";
  topic: string;
  /** The day a homework is due or an evaluation is, as YYYY-MM-DD. */
  due: string | null;
};

export type MethodChoices = {
  subject: string;
  family_subject: string;
  methods: { id: string; name: string; for_families: string }[];
};

export type Known = {
  /** Skills the student has by now, and skills they have started on. */
  mastered: number;
  practising: number;
  /**
   * Named skills with recorded attempts: `reinforce`, those the student got wrong and has not
   * mastered, the weakest first; `revisit`, those due a review; and `ongoing`, those under way,
   * only while there is nothing to reinforce.
   */
  practice: { reinforce: string[]; revisit: string[]; ongoing: string[] };
  /** What comes next, by name. */
  next: string[];
  memories: { id: string; text: string; relatedTo?: string }[];
  memoryNext?: string;
  /**
   * Each review's summary. `day` is when it was written, as the platform's ISO date and time;
   * `session_id` says which session it is of, for a report of it.
   */
  sessions: { day: string; summary: string; next: string; session_id?: string }[];
};

/** The summaries view never needs the student's memories or detailed scores. */
export type SummaryPage = Pick<Known, "sessions" | "practice"> & {
  /** Null when the status read failed but reviews are still available. */
  pending: boolean | null;
};

/** The ways a session ends that the home can say something about (the platform's end_reason). */
export const END_REASONS = [
  "child_ended",
  "parent_ended",
  "budget_reached",
  "idle",
  "device_offline",
  "not_working",
  "provider_error",
  "error",
  "agent_lost",
] as const;
export type EndReason = (typeof END_REASONS)[number];

/**
 * One of a student's latest sessions, as the family's home says it: facts only.
 * Never what was said or typed, the topic written on A04 · Detalles, nor the
 * review's words, which the platform does not send here either.
 */
export type SessionFacts = {
  /** When it started, as the platform's ISO date and time. */
  day: string;
  /** How long it lasted, in whole minutes and at least one; null when it is not known. */
  minutes: number | null;
  /** What it was for, when the family said it, or that it was one of the team's experiments. */
  kind: ObjectiveKind | "experiment" | null;
  subject: Subject | "other" | null;
  /** The catalogue's names of the skills it practised, two at most. */
  skills: string[];
  /** The exercises checked in it. How many were right is not the home's to say: a child lands there. */
  tried: number;
  breaks: number;
  /** How it ended; null for an ending the platform did not say or the page does not know. */
  ending: EndReason | null;
};
