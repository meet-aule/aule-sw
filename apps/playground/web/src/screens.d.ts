// What screens.js offers the screens Preact draws, typed: the router and the
// account it keeps. The media controllers use the same router.
export type Direction = "forward" | "back" | "none";
export type Tone = "error" | "info";

export function go(id: string | null, options?: { replace?: boolean; fresh?: boolean; message?: string; tone?: Tone; direction?: Direction }): void;
export function back(): void;
export function current(): string | null;
export function landing(): string | null;
export function onFirstShow(id: string, prepare: () => void): void;
export function onShow(id: string, handler: () => void): () => void;
export function onHide(id: string, handler: (next: string | null) => void): () => void;
export function need(name: string, held: () => boolean): void;
export function getAccount(): { signed_in: boolean; [field: string]: unknown };
export function setAccount(next: unknown): void;
export function onAccount(watcher: (account: { signed_in: boolean; [field: string]: unknown }) => void): () => void;
export function sessionNamed(path: string): string | null;
export function sessionAddress(id: string | null | undefined): string;
export function addressFor(of: (id: string | null) => string | undefined): void;
export function readdress(): void;
