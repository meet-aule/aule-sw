// Regression tests for fix pull requests of the playground's server, run as it
// serves: a real server on a free port, with the settings the other tests use.
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { test } from "node:test";

import { readSettings } from "../src/config.ts";
import { createPlayground } from "../src/server.ts";
import { COMPLETE } from "./fixtures.ts";

// Regression: #70, Google's sign-in button drew its logo across the whole screen
test("the page lets Google's button write its own styles, while scripts stay strict", async () => {
  const server = createPlayground(readSettings(COMPLETE));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const { port } = server.address() as AddressInfo;
    const response = await fetch(`http://127.0.0.1:${port}/playground/`);
    assert.equal(response.status, 200);
    await response.arrayBuffer();
    const policy = new Map<string, string[]>();
    for (const directive of (response.headers.get("content-security-policy") ?? "").split(";")) {
      const [name = "", ...sources] = directive.trim().split(/\s+/);
      policy.set(name, sources);
    }
    assert.ok(policy.get("style-src")?.includes("'unsafe-inline'"), "the button sizes itself with inline styles");
    assert.ok(policy.get("script-src")?.length, "the policy names where scripts come from");
    assert.equal(policy.get("script-src")?.includes("'unsafe-inline'"), false);
  } finally {
    server.close();
  }
});
