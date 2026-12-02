// The team's way in with the access code: a stale PLAYGROUND_CHILD_ID does not close it.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";

import { readSettings } from "../src/config.ts";
import { createPlayground } from "../src/server.ts";
import { COMPLETE } from "./fixtures.ts";

// Regression: 2026-12-02, the operator child had been erased and every team session failed «child not found».
test("a child the platform no longer has is left out, and the team's session still starts", async () => {
  const seen: unknown[] = [];
  const platform = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "null");
    seen.push(body);
    response.setHeader("Content-Type", "application/json");
    if (request.url === "/v1/sessions" && body?.child_id) {
      response.statusCode = 404;
      return response.end(JSON.stringify({ error: { code: "not_found", message: "child not found" } }));
    }
    response.statusCode = 201;
    response.end(JSON.stringify({ session_id: "s-1", serverUrl: "wss://x", token: "jwt", room: "r" }));
  });
  await new Promise<void>((resolve) => platform.listen(0, "127.0.0.1", resolve));
  const page = createPlayground(
    readSettings({
      ...COMPLETE,
      AULE_PLATFORM_URL: `http://127.0.0.1:${(platform.address() as AddressInfo).port}/`,
      AULE_ADMIN_TOKEN: "admin-token",
      PLAYGROUND_CHILD_ID: "0198c5a0-0000-7000-8000-000000000001",
    }),
  );
  await new Promise<void>((resolve) => page.listen(0, "127.0.0.1", resolve));
  try {
    const url = `http://127.0.0.1:${(page.address() as AddressInfo).port}/playground/api/session`;
    const answer = await fetch(url, { method: "POST", body: JSON.stringify({ code: COMPLETE.PLAYGROUND_ACCESS_CODE, language: "es" }) });
    assert.equal(answer.status, 200);
    assert.equal((await answer.json()).session_id, "s-1");
    assert.deepEqual(seen, [
      { audience: "operator", language: "es", child_id: "0198c5a0-0000-7000-8000-000000000001" },
      { audience: "operator", language: "es" },
    ]);
  } finally {
    page.close();
    platform.close();
  }
});
