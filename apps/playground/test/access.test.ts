import assert from "node:assert/strict";
import { test } from "node:test";

import { clientKey, clientNamer, fromThisMachine, GuessLimiter, ownOrigin, sameCode } from "../src/access.ts";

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

test("a client is counted by its IPv4 address or its IPv6 /64, and what is no address is nobody", () => {
  for (const [address, key] of [
    ["203.0.113.5", "203.0.113.5"],
    [" 203.0.113.5 ", "203.0.113.5"],
    ["2001:db8:1:2:abcd::1", "2001:db8:1:2::/64"],
    ["2001:0DB8:0001:0002::9", "2001:db8:1:2::/64"],
    ["2001:db8::7", "2001:db8:0:0::/64"],
    ["::1", "0:0:0:0::/64"],
    ["fe80::1%eth0", "fe80:0:0:0::/64"],
    ["::ffff:203.0.113.5", "203.0.113.5"],
    ["64:ff9b::203.0.113.5", "64:ff9b:0:0::/64"],
  ] as const) {
    assert.equal(clientKey(address), key, address);
  }
  for (const none of [undefined, "", "unknown", "203.0.113", "203.0.113.5.6", "203.0.113.5, 198.51.100.7", "2001:db8::g", "example.org", "203.0.113.5:443"]) {
    assert.equal(clientKey(none), null, String(none));
  }
});

test("the client's name is believed only from this machine, where the tunnel hands over what the Worker sends", () => {
  const settings = { livekitApiKey: "key", livekitApiSecret: "a-secret-that-is-long-enough-for-hs256" };
  const name = clientNamer(settings);
  const from = (peer: string | undefined, headers: Record<string, string | string[]>) => name({ headers, socket: { remoteAddress: peer } } as never);
  const passed = { "x-aule-client-ip": "203.0.113.5" };
  const named = from("127.0.0.1", passed);
  assert.match(String(named), /^[0-9a-f]{64}$/);
  for (const peer of ["::1", "::ffff:127.0.0.1"]) assert.equal(from(peer, passed), named, peer);
  // On the open port any Worker of any Cloudflare account can write the header: there it names nobody.
  for (const peer of ["203.0.113.9", "::ffff:203.0.113.9", "2001:db8::1", "10.0.0.7", "127.0.0.1.example", "", undefined]) {
    assert.equal(from(peer, passed), null, String(peer));
    assert.equal(fromThisMachine(peer), false, String(peer));
  }
  // Sent twice, it is no address.
  assert.equal(from("127.0.0.1", { "x-aule-client-ip": ["203.0.113.5", "198.51.100.7"] }), null);
  assert.equal(from("127.0.0.1", {}), null);
  // The key is this server's own: another server gives the same client another name, and the
  // same server the same one every time (the platform counts an hour by it).
  assert.equal(clientNamer(settings)({ headers: passed, socket: { remoteAddress: "127.0.0.1" } } as never), named);
  const other = clientNamer({ ...settings, livekitApiSecret: "another-secret-that-is-long-enough-000" });
  assert.notEqual(other({ headers: passed, socket: { remoteAddress: "127.0.0.1" } } as never), named);
});
