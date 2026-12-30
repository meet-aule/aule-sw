// What the platform answers, as the console's screens read it. Every field is
// as the platform may send it, or leave out: the screens check what they draw.

/** A family's plan now (the platform's plans::Standing). */
export type Standing = {
  plan?: string;
  ends_at?: string | null;
  used?: number | null;
  allowed?: number | null;
  left?: number | null;
  period?: string;
  /** The beta's plan: its id, or its id and name. */
  tier?: string | { id?: unknown; name?: unknown } | null;
  minutes_used?: unknown;
  minutes_allowed?: unknown;
  /** The free days the family would have by leaving its card now; null when none. */
  card_trial_days?: unknown;
  /** Whether the plan's card is charged when it ends; with no plan, that the charge has not gone through. */
  renews?: unknown;
};

/** A family as «Familias» lists it. */
export type FamilyRow = {
  id?: unknown;
  name?: unknown;
  source?: unknown;
  emails?: unknown;
  children?: unknown;
  standing?: Standing | null;
  sessions_7d?: unknown;
  sessions_30d?: unknown;
  minutes_30d?: unknown;
  last_session?: string | null;
  /** Omitted by older platforms. A missing date alone does not mean the family waits. */
  beta_accepted_at?: string | null;
};

export type Guardian = {
  name?: unknown;
  email?: unknown;
  language?: unknown;
  notices_by_email?: boolean;
  notices_by_push?: boolean;
  created_at?: string | null;
};

/** What one kind of consent says now. */
export type Consent = { granted?: unknown; at?: string | null; source?: unknown };

export type Child = {
  nickname?: unknown;
  age?: unknown;
  grade?: unknown;
  created_at?: string | null;
  consent?: Partial<Record<string, Consent>>;
};

/** A plan the family had or has. */
export type Plan = {
  plan?: string;
  starts_at?: string | null;
  ends_at?: string | null;
  note?: unknown;
  granted_by?: unknown;
};

export type Trial = { started_at?: string | null; ends_at?: string | null; used?: unknown; sessions?: unknown };

/** The speech recognition provider: the one chosen, the server's own, and those a family can be given. */
export type Hearing = { choice?: unknown; default?: unknown; choices?: unknown };

/** A family's page. */
export type FamilyPage = FamilyRow & {
  created_at?: string | null;
  guardians?: Guardian[];
  children?: Child[];
  /** The trial without a card; null for a family that has the one with a card in its place. */
  trial?: Trial | null;
  plans?: Plan[];
  sessions?: { started?: number; last_started_at?: string | null; open?: number };
  hearing?: Hearing | null;
};

/** A session as a family's page and «En vivo» list it. */
export type Session = {
  /** One-use invitation handle for an eligible web lesson on the Live page. */
  teacher_offer?: string;
  created_at?: string | null;
  seconds?: unknown;
  status?: string;
  end_reason?: string | null;
  engine?: unknown;
  via?: unknown;
  child?: unknown;
  hearing?: unknown;
  family_id?: unknown;
  family?: unknown;
  audience?: string;
  overdue?: boolean;
};

/** A notice a family was sent: its kind and dates, never its words. */
export type Notice = {
  kind?: unknown;
  created_at?: string | null;
  child?: unknown;
  read_at?: string | null;
  emailed_at?: string | null;
  pushed_at?: string | null;
};

/** A plan the team can manage in «Planes». */
export type Tier = {
  id?: unknown;
  name?: unknown;
  price_cents?: unknown;
  currency?: unknown;
  minutes_per_month?: unknown;
  sessions_per_week?: unknown;
  active?: unknown;
  position?: unknown;
};

/** Who is in a session now (GET /v1/admin/sessions/open). */
export type Live = {
  open?: unknown;
  starting?: unknown;
  overdue?: unknown;
  overdue_after_minutes?: unknown;
  more?: unknown;
  sessions?: unknown;
};

/** A passkey of the team member's. */
export type Passkey = { id?: unknown; label?: unknown; created_at?: string | null; last_used_at?: string | null };

/** Who bought a device, as the shop's order names them. */
export type Buyer = Partial<Record<string, unknown>> & { tipoDocumento?: unknown; comprobante?: unknown };
