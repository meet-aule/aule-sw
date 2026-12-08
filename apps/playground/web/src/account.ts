// The family's account as api/account says it (src/server.ts whoIsHere):
// never the token, only what the page shows. screens.js keeps it.
import { useSyncExternalStore } from "react";

import { getAccount, onAccount } from "./screens.js";

export type Student = { id: string; name: string; language?: string; [field: string]: unknown };

export type Account = {
  signed_in: boolean;
  google_client_id?: string | null;
  providers?: string[];
  name?: string;
  students?: Student[];
  [field: string]: unknown;
};

/** Signed out, as the page starts: what its markup is written for. */
export const SIGNED_OUT: Account = { signed_in: false };

/** The account as api/account last said it. */
export const account = () => getAccount() as Account;

/** The account, drawn again when it changes; signed out while the page hydrates. */
export function useAccount(): Account {
  return useSyncExternalStore(onAccount, account, () => SIGNED_OUT);
}
