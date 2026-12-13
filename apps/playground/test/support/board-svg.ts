import assert from "node:assert/strict";

/** Include the seeded drawing so a failure can be reproduced on its own. */
export function fail(what: string, input: unknown): never {
  assert.fail(`${what}\n  input: ${JSON.stringify(input)}`);
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" };

export function unescape(value: string) {
  return value.replace(/&(amp|lt|gt|quot|#39);/g, (_, name: string) => ENTITIES[name]);
}

export function attributes(raw: string): Record<string, string> {
  return Object.fromEntries([...raw.matchAll(/([\w:-]+)="([^"]*)"/g)].map(([, key, value]) => [key, value]));
}
