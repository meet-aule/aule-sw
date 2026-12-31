// The family's account as api/account says it (src/server.ts whoIsHere):
// never the token, only what the page shows. screens.ts keeps it.
import { getAccount, onAccount } from "./screens.ts";
import { useSnapshot } from "./store.ts";

import type { MethodChoices, Student as Profile } from "./contracts/student.ts";

// An unreadable profile still appears in the family list with its id and name.
export type Student = Pick<Profile, "id" | "name"> & Partial<Profile>;

export type Tier = {
  id?: string;
  name?: string;
  price_cents: number;
  sessions_per_week?: number | null;
  minutes_per_month?: number | null;
  currency?: string;
};
export type Plan = {
  plan: string;
  tier?: Tier | null;
  used?: number;
  left?: number | null;
  allowed?: number | null;
  minutes_allowed?: number | null;
  minutes_left?: number | null;
  ends_at?: string | null;
  price?: { amount_cents: number; sessions_per_week?: number | null };
  /** A student with an unfinished diagnosis may have it although the plan allows nothing else. */
  free_diagnosis?: boolean;
  /** The free days the family would have by leaving its card now; none when it has had them or none are offered. */
  card_trial_days?: number | null;
  /** Whether the card is charged when the plan ends: false once cancelled. */
  renews?: boolean;
};

export type Account = {
  signed_in: boolean;
  google_client_id?: string | null;
  providers?: string[];
  /** Signed out: a new family would wait for the team before its sessions (closed beta). Absent when it would not. */
  closed_beta?: boolean;
  name?: string;
  students?: Student[];
  subjects?: string[] | null;
  school_methods?: MethodChoices[];
  /** Whether the guardian is written to on a day of class. Absent from a platform that keeps no class days. */
  class_reminders?: boolean;
  /** What a browser subscribes with to be told of a class (class-notices.ts). Absent where the platform tells none. */
  web_push_key?: string;
  plan?: Plan | null;
  team?: boolean;
};

/** Signed out, as the page starts: what its markup is written for. */
export const SIGNED_OUT: Account = { signed_in: false };

/** The account as api/account last said it. */
export const account = getAccount;

/** The account, drawn again when it changes; signed out while the page hydrates. */
export function useAccount(): Account {
  return useSnapshot(onAccount, account, SIGNED_OUT);
}
