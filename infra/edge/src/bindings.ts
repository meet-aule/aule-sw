/** The part of the Cloudflare service and asset bindings these Workers use. */
export interface FetchBinding {
  fetch(input: Request | string, init?: RequestInit): Promise<Response>;
}

/** What a Worker may still do once its answer is on its way. */
export interface AfterAnswer {
  waitUntil(work: Promise<unknown>): void;
}

export interface RateLimitBinding {
  limit(input: { key: string }): Promise<{ success: boolean }>;
}
