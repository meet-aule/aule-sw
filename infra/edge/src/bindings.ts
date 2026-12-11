/** The part of the Cloudflare service and asset bindings these Workers use. */
export interface FetchBinding {
  fetch(input: Request | string, init?: RequestInit): Promise<Response>;
}

export interface RateLimitBinding {
  limit(input: { key: string }): Promise<{ success: boolean }>;
}
