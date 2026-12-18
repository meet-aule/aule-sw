// What every screen shares to talk to the console's API, and to name a family
// in a link or a dialog. A signed-out answer sends the page to the sign-in, a
// fixed address; nothing here takes an address from the request.

import { signInPath, ui } from "./language.ts";

/**
 * A call that failed: signed_out, not_found, sign_in_again (a passkey wants a
 * recent sign-in) or failed, with the answer's status. A refusal (400), or a
 * conflict the route names (409, such as a family that pays), is not an outage.
 */
export class Failure extends Error {
  readonly status: number;
  constructor(reason: string, status: number) {
    super(reason);
    this.status = status;
  }
}

/** Why a call failed, as Failure names it; anything else thrown has its own message. */
export const reason = (error: unknown): string => (error instanceof Error ? error.message : "");
/** The status a failed call was answered with, or 0 when it was not answered. */
export const statusOf = (error: unknown): number => (error instanceof Failure ? error.status : 0);
/** A property of whatever was thrown, where it has one: a DOMException's name, an Error's message. */
export const thrown = (error: unknown, name: "name" | "message"): unknown =>
  typeof error === "object" && error !== null ? (error as Record<string, unknown>)[name] : undefined;

// Signed out, or not on the team: the sign-in page, a fixed address.
function signedOut(response: Response): boolean {
  if (response.status !== 401 && response.status !== 403) return false;
  location.replace(signInPath);
  return true;
}

/** What an API route answers. A failure is a Failure named signed_out, not_found or failed. */
export async function get<T>(path: string): Promise<T> {
  const response = await fetch(path);
  if (signedOut(response)) throw new Failure("signed_out", response.status);
  if (response.status === 404) throw new Failure("not_found", response.status);
  if (!response.ok) throw new Failure("failed", response.status);
  return (await response.json()) as T;
}

/**
 * A write to the API, as JSON; the browser adds the page's Origin, which the
 * console checks. A failure is a Failure named signed_out, sign_in_again or
 * failed.
 */
export async function post<T>(path: string, body: unknown, options: Pick<RequestInit, "signal" | "keepalive"> = {}): Promise<T> {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    ...options,
  });
  if (signedOut(response)) throw new Failure("signed_out", response.status);
  if (response.status === 409) {
    const answer: unknown = await response.json().catch(() => ({}));
    if (typeof answer === "object" && answer !== null && "error" in answer && answer.error === "sign_in_again") {
      throw new Failure("sign_in_again", response.status);
    }
  }
  if (!response.ok) throw new Failure("failed", response.status);
  return (await response.json()) as T;
}

/** «Salir»: the console's session ends, and its platform session with it; then the sign-in, whatever was answered. */
export async function signOut(): Promise<void> {
  try {
    await fetch("/api/signout", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  } finally {
    location.replace(signInPath);
  }
}

/** A family's id as the platform writes it: only this goes into a link or an API path. */
export const FAMILY_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * A family's name as a dialog can hold it: one short line between quotes. A
 * family names itself at sign-up, so a line break, a control or direction
 * character, or a long run of words could otherwise make the dialog ask
 * something else.
 */
export function dialogName(name: unknown): string {
  const line = String(name ?? "")
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  const letters = [...line];
  const short = letters.length > 40 ? `${letters.slice(0, 40).join("").trimEnd()}…` : line;
  return ui.dialogName(short);
}
