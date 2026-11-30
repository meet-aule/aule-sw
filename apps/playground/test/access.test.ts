import assert from "node:assert/strict";
import { test } from "node:test";

import { GuessLimiter, ownOrigin, sameCode } from "../src/access.ts";

test("only the exact code matches", () => {
  assert.ok(sameCode("correct horse battery", "correct horse battery"));
  assert.ok(!sameCode("correct horse batter", "correct horse battery"));
  assert.ok(!sameCode("", "correct horse battery"));
});

test("wrong guesses block everyone until the window passes", () => {
  const limiter = new GuessLimiter(3, 1_000);
  for (const at of [0, 100, 200]) {
    assert.ok(!limiter.blocked(at));
    limiter.recordFailure(at);
  }

  assert.ok(limiter.blocked(900));
  assert.ok(!limiter.blocked(1_250));
});

test("behind the edge the page's public address is its origin, whatever Host the server is reached by", () => {
  const page = "https://playground.example.org";
  // The edge fetches the server's own address, so that is the Host a request arrives with.
  const host = "10.0.0.7:8090";
  assert.ok(ownOrigin(page, page, host));
  assert.ok(ownOrigin("https://playground.example.org:443", page, host), "the default port is the same origin");
  for (const other of [
    "https://other.example.org",
    "http://playground.example.org",
    "https://playground.example.org:8443",
    "https://playground.example.org.other.example",
    "https://playground.example.org@other.example",
    `http://${host}`,
    "null",
    "",
    "playground.example.org",
  ]) {
    assert.ok(!ownOrigin(other, page, host), other);
  }
  // The public address, not the Host, decides: a Host that names the page changes nothing.
  assert.ok(!ownOrigin("https://other.example.org", page, "other.example.org"));
});

test("with no public address a write's origin is the Host the request came to", () => {
  assert.ok(ownOrigin("http://127.0.0.1:8090", null, "127.0.0.1:8090"));
  assert.ok(ownOrigin("https://tutor.example.org", null, "tutor.example.org"));
  for (const [origin, host] of [
    ["https://other.example.org", "tutor.example.org"],
    ["http://127.0.0.1:8091", "127.0.0.1:8090"],
    ["ftp://tutor.example.org", "tutor.example.org"],
    ["null", "null"],
    ["https://tutor.example.org", undefined],
  ] as const) {
    assert.ok(!ownOrigin(origin, null, host), origin);
  }
});
