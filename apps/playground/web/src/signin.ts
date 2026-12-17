// One entry for new and returning families (FIGMA.md D42). A verified code
// asks for a name only when the platform needs one to create the account,
// which a platform from before 16 Dec 2026 did (D2): a newer one makes it
// without. The server keeps the authenticated session in a cookie it alone reads.
//
// What the sign-in holds and does, for its four screens: the entry (p01,
// screens/Entry), its code step (p03, screens/Code), L04 (p14,
// screens/CheckMail) and P15 (p15, screens/WriteUs) draw `signIn.state`, and
// their buttons call `signIn`'s steps. Everything it touches it is given
// (createSignIn), so a test can stand in for the page.

import type { call } from "./api.ts";
import type { Account } from "./account.ts";
import { codeDigits } from "./steps.ts";
import { type Store, store } from "./store.ts";

// Sign-ins that leave the page for the provider's and come back with a code.
export const CODE_PROVIDERS = ["github", "meta", "apple"] as const;
export type CodeProvider = (typeof CODE_PROVIDERS)[number];
// An address that looks like one; the platform checks it properly.
export const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// «Reenviar» rests this long after a code is sent again.
export const RESEND_REST_MS = 30_000;
// What the edge answers (429) to a client that asks for codes, or tries them, too fast.
export const TOO_MANY = "too_many_attempts";
// This browser has signed in before: the entry then says welcome back.
export const RETURNING = "aule.returning";

/** The fields of the sign-in that a step may send the focus to. */
export type Field = "email-address" | "email-code" | "email-name";

export type SignInState = {
  /** The address the code went to, held in memory only, for S12, L04 and P15. */
  email: string;
  /** What the entry's email field holds. */
  typed: string;
  /** The line under the email field: the key of its words in `entry`, or null when it does not show. */
  emailError: string | null;
  /** Whether the email field has been checked (it says aria-invalid from then on). */
  emailChecked: boolean;
  /** «Enviarme un código» was pressed and its answer is not in. */
  sending: boolean;
  /** The code field's digits. */
  code: string;
  /** The guardian's name is asked for: the code was valid, for an account that does not exist yet. */
  asking: boolean;
  /** What the name field holds. */
  name: string;
  /** The line under the name field shows. */
  nameError: boolean;
  /** Whether the name field has been checked (it says aria-invalid from then on). */
  nameChecked: boolean;
  /** The code is being checked. */
  verifying: boolean;
  /** «Reenviar» rests after a code was sent again. */
  resting: boolean;
  /** How many times the name field's note has been cleared, so the note starts again (Code.tsx). */
  cleared: number;
  /** Google's script could not be loaded: its row goes, and the entry says so. */
  googleFailed: boolean;
};

const START: SignInState = {
  email: "", typed: "", emailError: null, emailChecked: false, sending: false,
  code: "", asking: false, name: "", nameError: false, nameChecked: false, verifying: false, resting: false, cleared: 0,
  googleFailed: false,
};

/** What the sign-in is given: the page's requests, its message line, the router, the focus and the words. */
export type SignInPage = {
  call: typeof call;
  say(text: string, tone?: "error" | "info"): void;
  go(screen: string, options?: { replace?: boolean; fresh?: boolean; message?: string; tone?: string }): void;
  setAccount(account: Account): void;
  focus(field: Field): void;
  /** The language the page shows, sent with each request that mails a code or makes an account. */
  language(): string;
  /** The entry's words (words/es.js `entry`), in the page's language. */
  entryText(key: string, values?: Record<string, unknown>): string;
  /** A family's typing, cleaned as the platform cleans it (typed.js). */
  clean(raw: string): string;
  /** That this browser has signed in, so the next entry says welcome back. */
  returning(): void;
  later(run: () => void, ms: number): void;
};

/** The ways in the entry offers, top to bottom (FIGMA.md D46), for what the server has set up. */
export type Ways = { google: boolean; links: Record<CodeProvider, boolean>; email: boolean };

/**
 * Google's row where there is a client id and its script did not fail, then GitHub, Apple and Facebook, whose
 * rows always show, as a link where the server has the provider set up and as «Pronto» where it does not, then
 * «o» and the email field where a code can be sent. A provider the page does not know is never a link.
 */
export function waysFor(account: Account, googleFailed: boolean): Ways {
  const providers = account.providers ?? [];
  const links = Object.fromEntries(CODE_PROVIDERS.map((provider) => [provider, providers.includes(provider)])) as Ways["links"];
  return { google: Boolean(account.google_client_id) && !googleFailed, links, email: providers.includes("email") };
}

/**
 * A provider's row (D46). Set up, it is a link to that provider's sign-in. Not yet, it stays in its place with
 * «Pronto» at its end and is no link at all: no address, so nothing to follow or to reach with Tab, and said as
 * unavailable.
 */
export function providerLink(provider: CodeProvider, on: boolean): { href: string } | { role: "link"; "aria-disabled": "true" } {
  return on ? { href: `api/signin/${provider}/start` } : { role: "link", "aria-disabled": "true" };
}

/**
 * S12's line under its title: which address the code went to, so a mistyped one is seen before the wait, and
 * how it arrives; with the name asked for, what the name is for. `entryText` gives the entry's words. The
 * address is the person's own typing: it is drawn as text, never read as markup.
 */
export function codeHelp(state: Pick<SignInState, "asking" | "email">, entryText: (key: string, values?: Record<string, unknown>) => string): string {
  if (state.asking) return entryText("name_help");
  return state.email ? entryText("code_help_to", { email: state.email }) : entryText("code_help");
}

/** What a field of the sign-in says of itself to a screen reader: nothing until it is checked, then whether it holds. */
export const emailInvalid = (state: Pick<SignInState, "emailChecked" | "emailError">) =>
  state.emailChecked ? (String(Boolean(state.emailError)) as "true" | "false") : undefined;
export const nameInvalid = (state: Pick<SignInState, "nameChecked" | "nameError">) =>
  state.nameChecked ? (String(state.nameError) as "true" | "false") : undefined;

/** Why a request failed, as call() throws it: the server's error code. */
const failure = (error: unknown) => (error instanceof Error ? error.message : "");

export function createSignIn(page: SignInPage) {
  const state: Store<SignInState> = store(START);
  const set = state.set;
  const now = state.get;

  /** The line under the email field: `words` names what it says, that an address is needed or that this is not one. */
  function emailError(on: boolean, words = "email_invalid") {
    set({ emailError: on ? words : null, emailChecked: true });
    if (on) page.focus("email-address");
  }

  function nameError(on: boolean) {
    set({ nameError: on, nameChecked: true });
    if (on) page.focus("email-name");
  }

  /** The code step as it starts: no digits, no name asked for, and the line under the title for the address. */
  function clearCode() {
    set({ code: "", name: "", asking: false, cleared: now().cleared + 1 });
    nameError(false);
  }

  /** Forgets the address and the name, and the fields that held them: signed in they are not needed, signed out they are not to be left behind. */
  function forgetAddress() {
    set({ email: "", typed: "", name: "", asking: false, cleared: now().cleared + 1 });
  }

  /** Signed in, by any way: a family with students goes to them, a new one starts by adding one. */
  function entered(account: Account) {
    page.returning();
    forgetAddress();
    clearCode();
    set({ name: "" });
    page.setAccount(account);
    // What came before (the ways in, the code) is over: Back does not go into it.
    page.go(account.students?.length ? "home" : "p04", { replace: true, fresh: true });
  }

  /** «Enviarme un código»: an address that is missing or is not one is said under the field and nothing is sent; else the code goes out and S12 shows. */
  async function startEmail() {
    const address = now().typed.trim();
    if (!address) return emailError(true, "email_required");
    if (!EMAIL.test(address) || address.length > 254) return emailError(true);
    emailError(false);
    page.say("");
    set({ sending: true });
    try {
      await page.call("api/signin/email/start", { email: address, language: page.language() });
    } catch (error) {
      if (failure(error) === "bad_email") return emailError(true);
      return page.say(page.entryText(failure(error) === TOO_MANY ? "too_many" : "not_sent"));
    } finally {
      set({ sending: false });
    }
    set({ email: address });
    clearCode();
    page.go("p03");
  }

  /** What the email field holds, as it is typed: a complaint about it goes as the person corrects it. */
  function typeEmail(typed: string) {
    set({ typed });
    if (now().emailError) emailError(false);
  }

  /** What the name field holds, as it is typed. */
  function typeName(name: string) {
    set({ name });
    if (now().nameError) nameError(false);
  }

  /** The code is checked before asking for a name, and checked again when creating the account. */
  async function verify() {
    if (now().verifying) return;
    const { asking, email } = now();
    const code = codeDigits(now().code);
    if (code.length !== 6) {
      page.say(page.entryText("code_short"));
      page.focus("email-code");
      return;
    }
    const name = page.clean(now().name);
    if (asking && !name) return nameError(true);
    nameError(false);
    set({ verifying: true });
    page.say("");
    let account: Account | null = null;
    let failed = "";
    try {
      account = await page.call("api/signin/email/verify", {
        email, code, language: page.language(), ...(asking ? { name: name.slice(0, 120) } : {}),
      });
    } catch (error) {
      failed = failure(error);
    } finally {
      set({ verifying: false });
    }
    if (account) return entered(account);
    // No account-existence check before proof of the address. Asking does not consume the code.
    // Only a platform from before 16 Dec 2026 asks (D2); kept while one may still answer.
    if (failed === "name_needed") {
      set({ asking: true });
      page.focus("email-name");
      return;
    }
    // Too many tries from this connection: the code was not looked at, so it stays as typed for the next try.
    if (failed === TOO_MANY) return page.say(page.entryText("too_many"));
    page.say(page.entryText(failed === "wrong_code" ? "wrong_code" : "not_checked"));
    clearCode();
    page.focus("email-code");
  }

  /** Typed, pasted as «519 042» or «519-042», or filled by the browser: the digits are kept, and the sixth sends it. */
  function typeCode(typed: string) {
    // Typing again, the last error no longer holds.
    page.say("");
    const digits = codeDigits(typed);
    set({ code: digits });
    if (digits.length === 6 && !now().asking) void verify();
  }

  /** «Reenviar»: the code again, to the same address; the button rests a while after. */
  async function resend() {
    set({ resting: true });
    page.later(() => set({ resting: false }), RESEND_REST_MS);
    try {
      await page.call("api/signin/email/start", { email: now().email, language: page.language() });
      clearCode();
      page.say(page.entryText("code_resent"), "info");
    } catch (error) {
      page.say(page.entryText(failure(error) === TOO_MANY ? "too_many" : "not_sent"));
    }
  }

  /** L04's «Probar con otro correo»: the entry again, with nothing of the address that was tried. */
  function otherEmail() {
    set({ email: "", typed: "" });
    clearCode();
    page.go("p01");
  }

  /** Google's sign-in, with the credential Google's script gives. */
  async function google(credential: string) {
    page.say("");
    try {
      entered(await page.call("api/signin", { credential, language: page.language() }));
    } catch {
      page.say(page.entryText("google_refused"));
    }
  }

  return {
    state, entered, startEmail, typeEmail, typeName, verify, typeCode, resend, otherEmail, google, clearCode,
    forgetAddress, emailError, nameError,
  };
}

export type SignIn = ReturnType<typeof createSignIn>;
