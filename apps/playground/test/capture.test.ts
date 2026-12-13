// A photo of the homework taken with a phone (src/capture.ts and its routes in
// src/server.ts): who may ask for a code, the one thing a code can do, that a
// photo reaches the sign-in that asked for it and nobody else, and the page
// the phone opens, which is the same for everyone. Every id, token and picture
// here is invented: the photos are a real encoder's gradients and noise, a few
// pixels wide, or segments no decoder would draw.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { after, before, beforeEach, test, type TestContext } from "node:test";
import { inspect } from "node:util";

import { Captures, CODE_SECONDS, ownerOf, photoProblem } from "../src/capture.ts";
import { readSettings } from "../src/config.ts";
import { createPlayground } from "../src/server.ts";
import { CAPTURE_ERRORS, MAX_PHOTO_BYTES, MAX_PHOTO_SIDE, PHOTO_ERRORS, PHOTO_TYPE } from "../web/src/contracts/capture.ts";
import { COMPLETE } from "./fixtures.ts";

// Two guardians of different families, a second sign-in of the first one's
// family, a token the platform does not know, and the operator's.
const GUARDIAN = "ab".repeat(32);
const SAME_FAMILY = "ac".repeat(32);
const STRANGER = "cd".repeat(32);
const SIGNED_OUT = "ef".repeat(32);
const OPERATOR = "operator";
const SESSION = "00000000-0000-4000-8000-0000000000a1";
const SECOND = "00000000-0000-4000-8000-0000000000a2";
const THEIRS = "00000000-0000-4000-8000-0000000000b1";
const NOBODYS = "00000000-0000-4000-8000-0000000000c1";
const CHILD = "00000000-0000-4000-8000-0000000000d1";
const PUBLIC = "https://playground.example.org";

// --- the platform, stood in for ---------------------------------------------

type Running = { owners: string[]; state: { status: string; can_resume: boolean; remaining_seconds: number; end_reason: string | null; language: string } };
const sessions = new Map<string, Running>();
const asked: { method: string; url: string; authorization: string | undefined }[] = [];
// While set, the platform hangs up on every request.
let unreachable = false;
const running = (owners: string[]): Running => ({ owners, state: { status: "active", can_resume: true, remaining_seconds: 900, end_reason: null, language: "es" } });

const platform = createServer(async (request, response) => {
  for await (const _ of request) { /* a synthetic body, not read */ }
  asked.push({ method: request.method ?? "", url: request.url ?? "", authorization: request.headers.authorization });
  if (unreachable) return request.socket.destroy();
  response.setHeader("Content-Type", "application/json");
  const token = /^Bearer (.+)$/.exec(request.headers.authorization ?? "")?.[1] ?? "";
  // The server can ask about a session's lifecycle. A phone cannot choose that session.
  const lifecycle = token === OPERATOR && request.method === "GET" && /^\/v1\/sessions\/[^/]+$/.test(request.url ?? "");
  if (!lifecycle && ![GUARDIAN, SAME_FAMILY, STRANGER].includes(token)) {
    response.writeHead(401);
    return response.end('{"error":{"code":"unauthorized","message":"missing or wrong credentials"}}');
  }
  if (request.url === "/v1/sessions" && request.method === "POST") {
    return response.end(JSON.stringify({ session_id: SESSION, serverUrl: "wss://livekit.example.org", token: "room-token", room: "synthetic", agentName: "aule-tutor", expiresInSeconds: 900 }));
  }
  const named = /^\/v1\/sessions\/([^/]+)(\/end)?$/.exec(request.url ?? "");
  const found = named ? sessions.get(named[1]!) : undefined;
  // As the platform answers: another family's session is not found, like nobody's.
  if (!found || (!lifecycle && !found.owners.includes(token))) {
    response.writeHead(404);
    return response.end('{"error":{"code":"not_found","message":"session not found"}}');
  }
  if (named![2]) {
    found.state.status = "ended";
    response.writeHead(204);
    return response.end();
  }
  response.end(JSON.stringify(found.state));
});

before(async () => {
  await new Promise<void>((resolve) => platform.listen(0, "127.0.0.1", resolve));
});
after(() => platform.close());
beforeEach(() => {
  sessions.clear();
  sessions.set(SESSION, running([GUARDIAN, SAME_FAMILY]));
  sessions.set(SECOND, running([GUARDIAN, SAME_FAMILY]));
  sessions.set(THEIRS, running([STRANGER]));
  asked.length = 0;
  unreachable = false;
});

// --- the page's server ---------------------------------------------------------

type Page = { api: string; server: Server; captures: Captures; later(seconds: number): void };

/** A server of its own for each test, with its own codes, guess count and clock. */
async function open(t: TestContext, env: Record<string, string> = {}): Promise<Page> {
  let now = Date.UTC(2026, 0, 15, 12);
  const captures = new Captures(() => now);
  const server = createPlayground(
    readSettings({
      ...COMPLETE,
      AULE_PLATFORM_URL: `http://127.0.0.1:${(platform.address() as AddressInfo).port}`,
      AULE_ADMIN_TOKEN: OPERATOR,
      AULE_FREE_ACCESS: "1",
      PLAYGROUND_PUBLIC_URL: PUBLIC,
      ...env,
    }),
    {
      async listParticipants() { return []; },
      async deleteRoom() { for (const session of sessions.values()) session.state.status = "ended"; },
    },
    undefined,
    captures,
  );
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  return {
    api: `http://127.0.0.1:${(server.address() as AddressInfo).port}/playground/api`,
    server,
    captures,
    later: (seconds) => { now += seconds * 1000; },
  };
}

type Screen = { token?: string | null; origin?: string | null; cookies?: string; type?: string };
/** The session's screen: the sign-in cookie, the page's own Origin and JSON. */
const screen = (page: Page, path: string, body: unknown, { token = GUARDIAN, origin = PUBLIC, cookies = "", type = "application/json" }: Screen = {}) =>
  fetch(`${page.api}/${path}`, {
    method: "POST",
    headers: {
      "Content-Type": type,
      ...(token ? { Cookie: `aule_guardian=${token}${cookies ? `; ${cookies}` : ""}` } : {}),
      ...(origin ? { Origin: origin } : {}),
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

type Phone = { type?: string | null; origin?: string | null };
/** The phone: no cookie, only the code as a bearer and a JPEG. */
const phone = (page: Page, code: string | null, photo: Buffer = jpeg(), { type = PHOTO_TYPE, origin = PUBLIC }: Phone = {}) =>
  fetch(`${page.api}/capture/photo`, {
    method: "POST",
    headers: {
      ...(code === null ? {} : { Authorization: `Bearer ${code}` }),
      ...(type ? { "Content-Type": type } : {}),
      ...(origin ? { Origin: origin } : {}),
    },
    body: new Uint8Array(photo),
  });

/** Asks for a code as the screen does and reads it out of the address's fragment. */
async function mint(page: Page, session = SESSION, token = GUARDIAN): Promise<string> {
  const response = await screen(page, "capture", { session_id: session }, { token });
  assert.equal(response.status, 200, await response.clone().text());
  return new URL(((await response.json()) as { url: string }).url).hash.slice(1);
}

const take = (page: Page, session = SESSION, options: Screen = {}) => screen(page, "capture/take", { session_id: session }, options);
const bytesOf = async (response: Response) => Buffer.from(await response.arrayBuffer());
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
/** Everything the server keeps of its codes and photos, as text. */
const kept = (captures: Captures) => inspect(captures, { depth: 8, maxArrayLength: null, maxStringLength: null, breakLength: Infinity });

/** A whole answer but for the clock's header: what a phone could tell two answers apart by. */
async function said(response: Response) {
  return { status: response.status, headers: [...response.headers].filter(([name]) => name !== "date").sort(), body: await response.text() };
}

/**
 * A request written byte for byte, as fetch would not send it (a length it
 * does not have, a body in pieces): the status that came back and the answer.
 */
function exchange(server: Server, head: string, pieces: Buffer[] = []) {
  return new Promise<{ status: number | "closed"; reply: string }>((resolve) => {
    let reply = "";
    const socket = connect((server.address() as AddressInfo).port, "127.0.0.1", async () => {
      socket.write(`${head}\r\nHost: playground\r\n\r\n`);
      for (const piece of pieces) {
        await delay(10);
        if (!socket.destroyed) socket.write(piece);
      }
    });
    socket.setEncoding("utf8");
    socket.setTimeout(5_000, () => socket.destroy());
    socket.on("data", (chunk: string) => {
      reply += chunk;
      if (/\r\n\r\n/.test(reply)) socket.end();
    });
    // A write after the server closed fails; what it answered is still in `reply`.
    socket.on("error", () => undefined);
    socket.on("close", () => resolve({ status: reply ? Number(reply.split(" ")[1]) : "closed", reply }));
  });
}

// --- photos --------------------------------------------------------------------

const segment = (marker: number, body: Buffer | string) => {
  const bytes = typeof body === "string" ? Buffer.from(body, "latin1") : body;
  const head = Buffer.from([0xff, marker, 0, 0]);
  head.writeUInt16BE(bytes.length + 2, 2);
  return Buffer.concat([head, bytes]);
};
const START = Buffer.from([0xff, 0xd8]);
const END = Buffer.from([0xff, 0xd9]);
const JFIF = segment(0xe0, "JFIF\0\x01\x01\0\0\x01\0\x01\0\0");
// Where a camera writes the place and the phone: Exif and XMP, both in APP1.
const EXIF = segment(0xe1, "Exif\0\0MM\0*\0\0\0\x08\0\0");
const XMP = segment(0xe1, "http://ns.adobe.com/xap/1.0/\0<x:xmpmeta/>");

type Shape = { width?: number; height?: number; frame?: number; extra?: Buffer[]; scan?: Buffer; tail?: Buffer; end?: Buffer };
/**
 * A JPEG as its segments say it: the server reads them and never decodes, so
 * no picture is needed. The scan holds a stuffed 0xFF and a restart marker,
 * which are part of it.
 */
function jpeg({ width = 768, height = 1024, frame = 0xc0, extra = [], scan = Buffer.from([0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56]), tail = Buffer.alloc(0), end = END }: Shape = {}): Buffer {
  return Buffer.concat([
    START,
    JFIF,
    ...extra,
    segment(0xdb, Buffer.alloc(65, 1)),
    segment(frame, Buffer.from([8, height >> 8, height & 255, width >> 8, width & 255, 1, 1, 0x11, 0])),
    segment(0xc4, Buffer.alloc(20)),
    segment(0xda, Buffer.from([1, 1, 0, 0, 63, 0])),
    scan,
    end,
    tail,
  ]);
}

// What libjpeg writes (ImageMagick, with -strip): a 16×12 gradient, baseline
// and progressive, and 24×16 of noise with a restart marker after every block.
const ENCODED = {
  baseline: "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA0JCgsKCA0LCgsODg0PEyAVExISEyccHhcgLikxMC4pLSwzOko+MzZGNywtQFdBRkxOUlNSMj5aYVpQYEpRUk//wAALCAAMABABAREA/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAZEAABBQAAAAAAAAAAAAAAAAAAAxQVUmL/2gAIAQEAAD8AtZXQldEc4VsHCtj/2Q==",
  progressive: "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA0JCgsKCA0LCgsODg0PEyAVExISEyccHhcgLikxMC4pLSwzOko+MzZGNywtQFdBRkxOUlNSMj5aYVpQYEpRUk//wgALCAAMABABAREA/8QAFQABAQAAAAAAAAAAAAAAAAAAAAX/2gAIAQEAAAABtI7/xAAXEAEAAwAAAAAAAAAAAAAAAAAAARIT/9oACAEBAAEFAtWq0rS//8QAFBABAAAAAAAAAAAAAAAAAAAAIP/aAAgBAQAGPwIf/8QAFhABAQEAAAAAAAAAAAAAAAAAAGFx/9oACAEBAAE/IdNKKP/aAAgBAQAAABDP/8QAFBABAAAAAAAAAAAAAAAAAAAAIP/aAAgBAQABPxAUl//Z",
  restarts: "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABALDA4MChAODQ4SERATGCgaGBYWGDEjJR0oOjM9PDkzODdASFxOQERXRTc4UG1RV19iZ2hnPk1xeXBkeFxlZ2P/2wBDARESEhgVGC8aGi9jQjhCY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2P/wAARCAAQABgDASIAAhEBAxEB/8QAFwAAAwEAAAAAAAAAAAAAAAAAAAMFBP/EACAQAAIBBAIDAQAAAAAAAAAAAAECAAMEESESEzFRYZH/xAAWAQEBAQAAAAAAAAAAAAAAAAADAgT/xAAbEQACAwADAAAAAAAAAAAAAAABAgADERIhMf/aAAwDAQACEQMRAD8AjLeJUXjVGcevcV31EclW5J8mW9RUuH4E5znWom0q1eziPySo6wQayqjR5K6XLgDKaPnUI2hbmquyQQPEI618hrHDMzXoTP/Z",
};
const encoded = (name: keyof typeof ENCODED) => Buffer.from(ENCODED[name], "base64");

// --- asking for a code -----------------------------------------------------------

test("a code is given only to a signed-in guardian, from the page's own origin, for a session of theirs that is still running", async (t) => {
  const page = await open(t);

  // Nobody signed in, and a cookie that is no token: the platform is not even asked.
  for (const token of [null, "not-a-token"]) {
    const anonymous = await screen(page, "capture", { session_id: SESSION }, { token });
    assert.equal(anonymous.status, 401, String(token));
    assert.deepEqual(await anonymous.json(), { error: "not_signed_in" });
  }
  // Another site, a sandboxed frame, plain http, a look-alike host, the server's own address, and no Origin at all.
  for (const origin of ["https://other.example.org", "null", "http://playground.example.org", `${PUBLIC}.other.example`, page.api.slice(0, -"/playground/api".length), null]) {
    const elsewhere = await screen(page, "capture", { session_id: SESSION }, { origin });
    assert.equal(elsewhere.status, 403, String(origin));
    assert.deepEqual(await elsewhere.json(), { error: "wrong_origin" });
  }
  // What is no session's id as the platform writes it: in capitals the same session would count twice.
  for (const body of [{}, { session_id: 7 }, { session_id: "a1" }, { session_id: SESSION.toUpperCase() }, { session_id: `${SESSION}/end` }, { session_id: SESSION.replaceAll("-", "") }, "[]", "not json"]) {
    const malformed = await screen(page, "capture", body);
    assert.equal(malformed.status, 400, JSON.stringify(body));
    assert.deepEqual(await malformed.json(), { error: "bad_request" });
  }
  assert.equal((await screen(page, "capture", { session_id: SESSION }, { type: "text/plain" })).status, 400);
  assert.equal(asked.length, 0, "none of these reaches the platform");

  // The platform decides whose session it is: another family's and nobody's are one answer.
  const answers: Awaited<ReturnType<typeof said>>[] = [];
  for (const session of [THEIRS, NOBODYS]) {
    const refused = await screen(page, "capture", { session_id: session });
    assert.equal(refused.status, 404, session);
    answers.push(await said(refused));
  }
  assert.deepEqual(answers[0], answers[1]);
  assert.equal(answers[0]!.body, '{"error":"not_found"}');
  // A sign-in the platform no longer knows.
  const stale = await screen(page, "capture", { session_id: SESSION }, { token: SIGNED_OUT });
  assert.equal(stale.status, 401);
  assert.deepEqual(await stale.json(), { error: "not_signed_in" });

  // A session that has not started, has ended, lost its consent or ran out of time is not running.
  for (const change of [{ status: "created" }, { status: "ended", can_resume: false }, { can_resume: false }, { remaining_seconds: 0, can_resume: false }, { remaining_seconds: 0 }]) {
    sessions.set(SESSION, running([GUARDIAN]));
    Object.assign(sessions.get(SESSION)!.state, change);
    const over = await screen(page, "capture", { session_id: SESSION });
    assert.equal(over.status, 409, JSON.stringify(change));
    assert.deepEqual(await over.json(), { error: "session_over" });
  }

  // Theirs and running: the platform was asked about that session, with the guardian's own token.
  sessions.set(SESSION, running([GUARDIAN]));
  asked.length = 0;
  const given = await screen(page, "capture", { session_id: SESSION });
  assert.equal(given.status, 200);
  assert.equal(given.headers.get("cache-control"), "no-store");
  assert.deepEqual(Object.keys((await given.json()) as object).sort(), ["expires_in", "url"]);
  assert.deepEqual(asked, [{ method: "GET", url: `/v1/sessions/${SESSION}`, authorization: `Bearer ${GUARDIAN}` }]);

  // Only a POST asks for one.
  for (const method of ["GET", "HEAD", "PUT", "DELETE"]) {
    const other = await fetch(`${page.api}/capture`, { method, headers: { Cookie: `aule_guardian=${GUARDIAN}`, Origin: PUBLIC } });
    assert.equal(other.status, 405, method);
  }
});

test("a code is 128 random bits in the fragment of the page's public address, lasts five minutes at most, and only its hash is kept", async (t) => {
  const page = await open(t);
  const first = await screen(page, "capture", { session_id: SESSION });
  const { url, expires_in } = (await first.json()) as { url: string; expires_in: number };
  // The address is the page's public one whatever Host the request came to, and the code is its fragment.
  assert.match(url, /^https:\/\/playground\.example\.org\/playground\/foto#[A-Za-z0-9_-]{22}$/);
  assert.equal(new URL(url).search, "");
  assert.equal(expires_in, 300);
  assert.equal(expires_in, CODE_SECONDS);
  const code = new URL(url).hash.slice(1);
  assert.equal(Buffer.from(code, "base64url").length, 16);
  assert.notEqual(await mint(page, SECOND), code);

  // What the server keeps holds the code's SHA-256 and the asker's, never the code or the token.
  const held = kept(page.captures);
  assert.ok(held.includes(digest(code)));
  assert.ok(held.includes(ownerOf(GUARDIAN)));
  assert.ok(!held.includes(code));
  assert.ok(!held.includes(GUARDIAN));

  // A code never outlives the session: with two minutes left, it has two minutes.
  sessions.get(SECOND)!.state.remaining_seconds = 120;
  const short = await screen(page, "capture", { session_id: SECOND });
  assert.equal(((await short.json()) as { expires_in: number }).expires_in, 120);
});

// --- the photo's way ---------------------------------------------------------------

test("the phone's photo is answered with an empty 204, and the screen that asked collects it once", async (t) => {
  const page = await open(t);
  const code = await mint(page);
  const photo = encoded("baseline");

  // Nothing yet.
  const early = await take(page);
  assert.equal(early.status, 204);
  assert.equal((await bytesOf(early)).length, 0);

  const sent = await phone(page, code, photo);
  assert.equal(sent.status, 204);
  assert.equal(sent.headers.get("content-type"), null);
  assert.equal(sent.headers.get("set-cookie"), null);
  assert.equal((await bytesOf(sent)).length, 0);

  const collected = await take(page);
  assert.equal(collected.status, 200);
  assert.equal(collected.headers.get("content-type"), PHOTO_TYPE);
  assert.equal(collected.headers.get("cache-control"), "no-store");
  assert.equal(collected.headers.get("x-content-type-options"), "nosniff");
  assert.deepEqual(await bytesOf(collected), photo);

  // Handed over once: the server holds it no more, and a second asking has nothing.
  assert.doesNotMatch(kept(page.captures), /Buffer/);
  const again = await take(page);
  assert.equal(again.status, 204);
  assert.equal((await bytesOf(again)).length, 0);
});

test("a code that never was, an expired one, a spent one, an ended one and none at all get the same 401", async (t) => {
  const page = await open(t);
  const never = await said(await phone(page, "A".repeat(22)));
  assert.equal(never.status, 401);
  assert.equal(never.body, '{"error":"wrong_code"}');

  // Not a code's shape, another scheme, and no Authorization at all.
  assert.deepEqual(await said(await phone(page, "short")), never);
  assert.deepEqual(await said(await phone(page, `${"A".repeat(22)}=`)), never);
  assert.deepEqual(await said(await phone(page, null)), never);

  // Expired: five minutes and not a second more.
  const expired = await mint(page);
  page.later(CODE_SECONDS - 1);
  assert.equal((await phone(page, expired)).status, 204);
  page.later(1);
  assert.deepEqual(await said(await phone(page, expired)), never);

  // Spent: its three photos taken.
  const spent = await mint(page);
  for (let photo = 0; photo < 3; photo += 1) {
    assert.equal((await phone(page, spent)).status, 204);
    assert.equal((await take(page)).status, 200);
  }
  assert.deepEqual(await said(await phone(page, spent)), never);

  // Ended by the screen, and ended by the code that came after it.
  const revoked = await mint(page);
  assert.equal((await screen(page, "capture/revoke", { session_id: SESSION })).status, 204);
  assert.deepEqual(await said(await phone(page, revoked)), never);
  const replaced = await mint(page);
  await mint(page);
  assert.deepEqual(await said(await phone(page, replaced)), never);
});

test("only a whole JPEG of a megabyte at most, with no side over 1024 and no Exif, is kept", async (t) => {
  const page = await open(t);
  const code = await mint(page);
  const refused = async (photo: Buffer, status: number, error: string, options: Phone = {}) => {
    const response = await phone(page, code, photo, options);
    assert.equal(response.status, status, error);
    assert.deepEqual(await response.json(), { error });
    // Nothing of a refused photo waits for the screen.
    assert.equal((await take(page)).status, 204, error);
  };

  // Said to be something else, or nothing.
  for (const type of ["image/png", "image/jpg", "application/octet-stream", "multipart/form-data; boundary=x", "image/jpeg; charset=binary", null]) {
    await refused(jpeg(), 415, "not_jpeg", { type });
  }
  // Said to be a JPEG and is not one, or not a whole one.
  const png = Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), Buffer.alloc(64)]);
  for (const bytes of [
    png,
    Buffer.alloc(0),
    START,
    Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"),
    // Cut short, with something after its end, with two frames, without a scan, lossless, and of no height.
    jpeg({ end: Buffer.alloc(0) }),
    jpeg({ tail: Buffer.from("more") }),
    jpeg({ tail: jpeg() }),
    jpeg({ extra: [segment(0xc0, Buffer.from([8, 0, 16, 0, 16, 1, 1, 0x11, 0]))] }),
    Buffer.concat([START, JFIF, segment(0xc0, Buffer.from([8, 0, 16, 0, 16, 1, 1, 0x11, 0])), END]),
    jpeg({ frame: 0xc3 }),
    jpeg({ height: 0 }),
    encoded("baseline").subarray(0, 120),
  ]) {
    await refused(bytes, 415, "not_jpeg");
  }
  // Where the photo was taken and with what: refused here, whatever the phone's page did.
  await refused(jpeg({ extra: [EXIF] }), 422, "has_exif");
  await refused(jpeg({ extra: [XMP] }), 422, "has_exif");
  const real = encoded("baseline");
  await refused(Buffer.concat([real.subarray(0, 20), EXIF, real.subarray(20)]), 422, "has_exif");
  // The sides are read from the frame's header.
  await refused(jpeg({ width: MAX_PHOTO_SIDE + 1, height: 16 }), 422, "sides_too_long");
  await refused(jpeg({ width: 16, height: MAX_PHOTO_SIDE + 1 }), 422, "sides_too_long");
  await refused(jpeg({ width: 4032, height: 3024, frame: 0xc2 }), 422, "sides_too_long");

  // A megabyte is said up front and refused unread, or read in pieces up to the one that goes past.
  const post = `POST /playground/api/capture/photo HTTP/1.1\r\nAuthorization: Bearer ${code}\r\nOrigin: ${PUBLIC}\r\nContent-Type: ${PHOTO_TYPE}`;
  const declared = await exchange(page.server, `${post}\r\nContent-Length: ${MAX_PHOTO_BYTES + 1}`);
  assert.equal(declared.status, 413);
  assert.match(declared.reply, /\r\nConnection: close\r\n/i);
  assert.match(declared.reply, /\{"error":"too_large"\}/);
  const piece = Buffer.alloc(MAX_PHOTO_BYTES / 4, 1);
  const chunk = (bytes: Buffer) => Buffer.concat([Buffer.from(`${bytes.length.toString(16)}\r\n`), bytes, Buffer.from("\r\n")]);
  const chunked = await exchange(page.server, `${post}\r\nTransfer-Encoding: chunked`, [chunk(piece), chunk(piece), chunk(piece), chunk(piece), chunk(Buffer.from([1]))]);
  assert.equal(chunked.status, 413);
  assert.match(chunked.reply, /\r\nConnection: close\r\n/i);
  assert.equal((await take(page)).status, 204);

  // None of those was one of the code's three photos: the largest photo there
  // can be, a progressive one and one with restart markers are all kept as sent.
  const largest = jpeg({ width: MAX_PHOTO_SIDE, height: MAX_PHOTO_SIDE, scan: Buffer.alloc(MAX_PHOTO_BYTES - jpeg({ scan: Buffer.alloc(0) }).length) });
  assert.equal(largest.length, MAX_PHOTO_BYTES);
  for (const photo of [largest, encoded("progressive"), encoded("restarts")]) {
    assert.equal((await phone(page, code, photo)).status, 204);
    assert.deepEqual(await bytesOf(await take(page)), photo);
  }
});

test("a photo's segments are read without decoding it", () => {
  for (const name of ["baseline", "progressive", "restarts"] as const) assert.equal(photoProblem(encoded(name)), null, name);
  assert.equal(photoProblem(jpeg()), null);
  assert.equal(photoProblem(jpeg({ frame: 0xc1 })), null);
  assert.equal(photoProblem(jpeg({ frame: 0xc2, width: 1, height: 1 })), null);
  // Bytes of 0xFF may fill the space before a marker, and a comment is not Exif.
  assert.equal(photoProblem(jpeg({ extra: [Buffer.from([0xff, 0xff]), segment(0xfe, "synthetic")] })), null);
  // Every cut of a real picture is no picture, and none reads past its end.
  const real = encoded("restarts");
  for (let length = 0; length < real.length; length += 1) assert.equal(photoProblem(real.subarray(0, length)), "not_jpeg", String(length));
  // A segment that says it is longer than what is left, and a marker with no length where one is needed.
  assert.equal(photoProblem(Buffer.concat([START, Buffer.from([0xff, 0xe0, 0xff, 0xff]), END])), "not_jpeg");
  assert.equal(photoProblem(Buffer.concat([START, Buffer.from([0xff, 0xe0, 0x00, 0x01]), END])), "not_jpeg");
  assert.equal(photoProblem(Buffer.concat([START, START, END])), "not_jpeg");
  // Exif is refused wherever it is, after the picture's first scan too.
  assert.equal(photoProblem(jpeg({ end: Buffer.concat([EXIF, END]) })), "has_exif");
});

test("one photo waits at a time, a code takes three, and a session ten photos and six codes", async (t) => {
  const page = await open(t);
  const first = await mint(page);
  assert.equal((await phone(page, first)).status, 204);
  // The screen has not collected it yet.
  const waiting = await phone(page, first, encoded("progressive"));
  assert.equal(waiting.status, 409);
  assert.deepEqual(await waiting.json(), { error: "photo_pending" });
  assert.deepEqual(await bytesOf(await take(page)), jpeg(), "the one that waited, not the one refused");
  for (let photo = 2; photo <= 3; photo += 1) {
    assert.equal((await phone(page, first)).status, 204, `photo ${photo}`);
    // The third still waits for its screen though its code is spent.
    assert.equal((await take(page)).status, 200, `photo ${photo}`);
  }
  // The fourth is refused as a wrong code is, and the screen is told to ask for another.
  const fourth = await phone(page, first);
  assert.equal(fourth.status, 401);
  assert.deepEqual(await fourth.json(), { error: "wrong_code" });
  const gone = await take(page);
  assert.equal(gone.status, 410);
  assert.deepEqual(await gone.json(), { error: "capture_gone" });

  // Three codes of three photos and a fourth's first: the session's ten.
  for (let code = 2; code <= 3; code += 1) {
    const next = await mint(page);
    for (let photo = 0; photo < 3; photo += 1) {
      assert.equal((await phone(page, next)).status, 204);
      assert.equal((await take(page)).status, 200);
    }
  }
  const last = await mint(page);
  assert.equal((await phone(page, last)).status, 204);
  assert.equal((await take(page)).status, 200);
  assert.equal((await phone(page, last)).status, 401, "the eleventh");
  const full = await screen(page, "capture", { session_id: SESSION });
  assert.equal(full.status, 429);
  assert.deepEqual(await full.json(), { error: "capture_limit" });

  // Another session of the same guardian has its own counts: six codes, and no seventh.
  for (let code = 1; code <= 6; code += 1) await mint(page, SECOND);
  const seventh = await screen(page, "capture", { session_id: SECOND });
  assert.equal(seventh.status, 429);
  assert.deepEqual(await seventh.json(), { error: "capture_limit" });
});

test("asking for another code ends the one before and the photo that waited with it", async (t) => {
  const page = await open(t);
  const old = await mint(page);
  assert.equal((await phone(page, old, encoded("baseline"))).status, 204);
  const fresh = await mint(page);
  assert.notEqual(fresh, old);
  assert.equal((await phone(page, old)).status, 401);
  assert.equal((await take(page)).status, 204, "the photo sent with the old code is gone");
  assert.doesNotMatch(kept(page.captures), /Buffer/);
  assert.equal((await phone(page, fresh, encoded("progressive"))).status, 204);
  assert.deepEqual(await bytesOf(await take(page)), encoded("progressive"));
});

test("a photo reaches only the sign-in that asked for its code, in the session it asked for", async (t) => {
  const page = await open(t);
  const ours = encoded("baseline");
  const theirs = encoded("restarts");
  const code = await mint(page);
  assert.equal((await phone(page, code, ours)).status, 204);

  // Another family's guardian, signed in, with the session's id: no code to ask with, no photo to collect, nothing to end.
  const stranger = await screen(page, "capture", { session_id: SESSION }, { token: STRANGER });
  assert.equal(stranger.status, 404);
  for (const token of [STRANGER, SIGNED_OUT]) {
    const reach = await take(page, SESSION, { token });
    assert.equal(reach.status, 410, token);
    assert.deepEqual(await reach.json(), { error: "capture_gone" });
    assert.equal((await screen(page, "capture/revoke", { session_id: SESSION }, { token })).status, 204);
  }
  // Another sign-in of the same family did not ask for this code either.
  assert.equal((await take(page, SESSION, { token: SAME_FAMILY })).status, 410);
  // Nobody signed in, and another site with the guardian's cookie.
  assert.equal((await take(page, SESSION, { token: null })).status, 401);
  assert.equal((await take(page, SESSION, { origin: "https://other.example.org" })).status, 403);
  assert.equal((await take(page, SESSION, { origin: null })).status, 403);
  assert.equal((await screen(page, "capture/revoke", { session_id: SESSION }, { origin: "https://other.example.org" })).status, 403);

  // The other family's own code, in its own session: each screen gets its own photo.
  const other = await mint(page, THEIRS, STRANGER);
  assert.equal((await phone(page, other, theirs)).status, 204);
  assert.equal((await take(page, THEIRS)).status, 410, "their code is not ours to collect with");
  assert.deepEqual(await bytesOf(await take(page, THEIRS, { token: STRANGER })), theirs);
  // Through all of it, ours waited for us.
  assert.deepEqual(await bytesOf(await take(page)), ours);
  assert.equal((await take(page, THEIRS, { token: STRANGER })).status, 204);
  assert.equal((await take(page)).status, 204);
});

test("a code ends when the screen says so, when the session ends, and when the platform says it is over", async (t) => {
  const page = await open(t);

  // The screen: the tutor has the homework, or the panel was closed.
  const closed = await mint(page);
  assert.equal((await phone(page, closed)).status, 204);
  const ended = await screen(page, "capture/revoke", { session_id: SESSION });
  assert.equal(ended.status, 204);
  assert.equal((await bytesOf(ended)).length, 0);
  assert.equal((await phone(page, closed)).status, 401);
  assert.equal((await take(page)).status, 410);
  assert.doesNotMatch(kept(page.captures), /Buffer/);
  // Ending what is not there is the same empty answer.
  assert.equal((await screen(page, "capture/revoke", { session_id: SESSION })).status, 204);

  // The session ended on its own (its time, the tutor, the family's app): the
  // platform says so when the screen comes for the photo, which then goes.
  const outlived = await mint(page);
  assert.equal((await phone(page, outlived)).status, 204);
  sessions.get(SESSION)!.state.status = "ended";
  sessions.get(SESSION)!.state.can_resume = false;
  const late = await take(page);
  assert.equal(late.status, 410);
  assert.deepEqual(await late.json(), { error: "capture_gone" });
  assert.doesNotMatch(kept(page.captures), /Buffer/);
  assert.equal((await phone(page, outlived)).status, 401);

  // So does a session that is no longer the guardian's to see, and a sign-in that ended.
  sessions.set(SESSION, running([GUARDIAN]));
  const lost = await mint(page);
  assert.equal((await phone(page, lost)).status, 204);
  sessions.get(SESSION)!.owners = [];
  assert.equal((await take(page)).status, 404);
  assert.doesNotMatch(kept(page.captures), /Buffer/);
  assert.equal((await phone(page, lost)).status, 401);
});

// Regression: #578, a phone could still send a photo after the session ended elsewhere (#591).
test("an early end, lost consent or a missing session stops uploads before the screen asks", async (t) => {
  const page = await open(t);
  const never = await said(await phone(page, "A".repeat(22)));
  assert.equal(asked.length, 0, "an unknown code sends no request to the platform");
  for (const change of [{ status: "ended" }, { can_resume: false }, { remaining_seconds: 0 }, { remaining_seconds: "1" }, null]) {
    sessions.set(SESSION, running([GUARDIAN]));
    const code = await mint(page);
    if (change) Object.assign(sessions.get(SESSION)!.state, change);
    else sessions.delete(SESSION);
    assert.deepEqual(await said(await phone(page, code)), never);
    assert.equal(page.captures.waiting(SESSION, ownerOf(GUARDIAN)), "gone");
    assert.doesNotMatch(kept(page.captures), /Buffer/);
  }

  // A second upload after an external stop also clears a photo waiting for its screen.
  sessions.set(SESSION, running([GUARDIAN]));
  const pending = await mint(page);
  assert.equal((await phone(page, pending)).status, 204);
  sessions.get(SESSION)!.state.status = "ended";
  assert.deepEqual(await said(await phone(page, pending)), never);
  assert.doesNotMatch(kept(page.captures), /Buffer/);
});

test("a session ending as the phone finishes its upload leaves no waiting photo", async (t) => {
  const page = await open(t);
  const code = await mint(page);
  page.server.once("request", (request) => request.once("end", () => {
    sessions.get(SESSION)!.state.status = "ended";
  }));
  const sent = await phone(page, code);
  assert.equal(sent.status, 401);
  assert.deepEqual(await sent.json(), { error: "wrong_code" });
  assert.doesNotMatch(kept(page.captures), /Buffer/);
  assert.equal((await take(page)).status, 410);
});

test("a failed status check keeps no new photo, and a retry still belongs to the same sign-in", async (t) => {
  const page = await open(t);
  const code = await mint(page);
  unreachable = true;
  const failed = await phone(page, code);
  assert.equal(failed.status, 503);
  assert.deepEqual(await failed.json(), { error: "busy" });
  assert.doesNotMatch(kept(page.captures), /Buffer/);
  unreachable = false;
  page.server.once("request", (request) => request.once("end", () => { unreachable = true; }));
  const interrupted = await phone(page, code);
  assert.equal(interrupted.status, 503);
  assert.deepEqual(await interrupted.json(), { error: "busy" });
  assert.doesNotMatch(kept(page.captures), /Buffer/);
  unreachable = false;
  asked.length = 0;
  const photo = encoded("baseline");
  assert.equal((await phone(page, code, photo)).status, 204);
  assert.ok(asked.length > 0);
  for (const check of asked) {
    assert.deepEqual(check, { method: "GET", url: `/v1/sessions/${SESSION}`, authorization: `Bearer ${OPERATOR}` });
  }
  assert.equal((await take(page, SESSION, { token: SAME_FAMILY })).status, 410);
  assert.deepEqual(await bytesOf(await take(page)), photo);
  assert.equal(asked.at(-1)?.authorization, `Bearer ${GUARDIAN}`);
});

test("a status reply in flight cannot revive an old code or revoke its replacement", async () => {
  const owner = ownerOf(GUARDIAN);
  for (const answer of [true, false, null]) {
    const captures = new Captures();
    const old = captures.mint(SESSION, owner, 900)!;
    const check = captures.confirm(old.code, async (id) => {
      assert.equal(id, SESSION);
      return answer;
    });
    const next = captures.mint(SESSION, owner, 900)!;
    assert.equal(await check, "wrong_code");
    assert.equal(captures.store(old.code, jpeg()), "wrong_code");
    assert.equal(captures.store(next.code, jpeg()), null);
    assert.deepEqual(captures.collect(SESSION, owner), jpeg());
  }
});

test("ending the session from the page ends its code and the photo that waited", async (t) => {
  const page = await open(t);
  // The session starts as it does for a family, which leaves the page its recovery ticket.
  const started = await screen(page, "session", { student_id: CHILD, language: "es" });
  assert.equal(started.status, 200, await started.clone().text());
  const ticket = started.headers.get("set-cookie")!.split(";")[0]!;
  const code = await mint(page);
  assert.equal((await phone(page, code)).status, 204);
  assert.match(kept(page.captures), /Buffer/);

  const ended = await screen(page, "session/end", { session_id: SESSION }, { cookies: ticket });
  assert.equal(ended.status, 200, await ended.clone().text());
  assert.doesNotMatch(kept(page.captures), /Buffer/);
  assert.equal((await phone(page, code)).status, 401);
  assert.equal((await take(page)).status, 410);
  const after = await screen(page, "capture", { session_id: SESSION });
  assert.equal(after.status, 409);
  assert.deepEqual(await after.json(), { error: "session_over" });
});

// Regression: #578, the code could expire between checking it and looking it up again to keep the photo.
test("a photo arriving in the last millisecond of a code never outlives it", () => {
  let now = 0;
  const captures = new Captures(() => now++);
  const owner = ownerOf(GUARDIAN);
  const { code } = captures.mint(SESSION, owner, 900)!;
  const photo = encoded("baseline");

  assert.equal(captures.refusal(code), null);
  now = CODE_SECONDS * 1000 - 1;
  assert.equal(captures.store(code, photo), null);
  assert.equal(captures.collect(SESSION, owner), "gone");
  assert.equal(captures.store(code, photo), "wrong_code");
  assert.doesNotMatch(kept(captures), /Buffer/);
});

test("a code that expires during the upload cannot keep the photo", () => {
  let now = 0;
  const captures = new Captures(() => now);
  const owner = ownerOf(GUARDIAN);
  const { code } = captures.mint(SESSION, owner, 900)!;
  assert.equal(captures.refusal(code), null);
  now = CODE_SECONDS * 1000;
  assert.equal(captures.store(code, encoded("baseline")), "wrong_code");
  assert.equal(captures.collect(SESSION, owner), "gone");
  assert.doesNotMatch(kept(captures), /Buffer/);
});

test("after five minutes the code and its photo are gone, whether or not anyone asks", async (t) => {
  // Asked: the screen is told to get another code, the phone that its code is wrong.
  const page = await open(t);
  const code = await mint(page);
  assert.equal((await phone(page, code)).status, 204);
  page.later(CODE_SECONDS);
  const late = await take(page);
  assert.equal(late.status, 410);
  assert.deepEqual(await late.json(), { error: "capture_gone" });
  assert.doesNotMatch(kept(page.captures), /Buffer/);
  assert.equal((await phone(page, code)).status, 401);

  // Not asked: the photo leaves memory on the code's own timer.
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const captures = new Captures(() => 0);
  const minted = captures.mint(SESSION, ownerOf(GUARDIAN), 900)!;
  assert.equal(captures.store(minted.code, encoded("baseline")), null);
  t.mock.timers.tick(CODE_SECONDS * 1000 - 1);
  assert.match(kept(captures), /Buffer/);
  t.mock.timers.tick(1);
  assert.doesNotMatch(kept(captures), /Buffer/);
  assert.equal(captures.waiting(SESSION, ownerOf(GUARDIAN)), "gone");
});

test("sixty-four photos may wait in the whole server; the next phone is told it is busy", async (t) => {
  const page = await open(t);
  const owner = ownerOf(GUARDIAN);
  const session = (number: number) => `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`;
  for (let number = 1; number <= 64; number += 1) {
    const minted = page.captures.mint(session(number), owner, 900)!;
    assert.equal(page.captures.refusal(minted.code), null, String(number));
    assert.equal(page.captures.store(minted.code, encoded("baseline")), null, String(number));
  }
  const code = await mint(page);
  const busy = await phone(page, code);
  assert.equal(busy.status, 503);
  assert.deepEqual(await busy.json(), { error: "busy" });
  // It was not one of the code's photos, and a place frees when a screen collects.
  assert.notEqual(page.captures.collect(session(1), owner), "gone");
  assert.equal((await phone(page, code)).status, 204);
  assert.equal((await take(page)).status, 200);
});

test("ten wrong codes in a minute lock the phone's route for everyone, apart from the team's access code", async (t) => {
  const page = await open(t);
  const code = await mint(page);
  const team = (access: string) => fetch(`${page.api}/supervisor`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code: access }) });
  for (let guess = 0; guess < 10; guess += 1) assert.equal((await phone(page, `${String(guess).padStart(2, "0")}${"A".repeat(20)}`)).status, 401);
  // The right code too, until the minute passes.
  const locked = await phone(page, code);
  assert.equal(locked.status, 429);
  assert.deepEqual(await locked.json(), { error: "too_many_attempts" });
  // The screen's requests are not guesses, and the team's code has its own count.
  assert.equal((await take(page)).status, 204);
  assert.equal((await team("not the access code")).status, 401);

  // And the other way round: wrong access codes lock that door, not the phone's.
  const other = await open(t);
  const valid = await mint(other);
  const access = (code: string) => fetch(`${other.api}/supervisor`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }) });
  for (let guess = 0; guess < 10; guess += 1) assert.equal((await access(`wrong ${guess}`)).status, 401);
  assert.equal((await access("wrong again")).status, 429);
  assert.equal((await phone(other, valid)).status, 204);
});

test("a restart forgets every code: the screen is told to ask again", async (t) => {
  const before = await open(t);
  const code = await mint(before);
  assert.equal((await phone(before, code)).status, 204);
  const restarted = await open(t);
  const gone = await take(restarted);
  assert.equal(gone.status, 410);
  assert.deepEqual(await gone.json(), { error: "capture_gone" });
  assert.equal((await phone(restarted, code)).status, 401);
});

test("without a platform or a public address there are no codes at all", async (t) => {
  for (const env of [{ PLAYGROUND_PUBLIC_URL: "" }, { AULE_PLATFORM_URL: "" }] as Record<string, string>[]) {
    const page = await open(t, env);
    for (const path of ["capture", "capture/take", "capture/revoke"]) {
      const response = await screen(page, path, { session_id: SESSION }, { origin: page.api.slice(0, -"/playground/api".length) });
      assert.equal(response.status, 404, path);
      assert.deepEqual(await response.json(), { error: "not_found" });
    }
    assert.equal((await phone(page, "A".repeat(22))).status, 404);
  }
  assert.equal(asked.length, 0);
});

// --- what a phone, and a log, never learn -----------------------------------------

test("the phone is told nothing of the session: an empty 204 or an error's name, on its one route", async (t) => {
  const page = await open(t);
  const code = await mint(page);
  const bearer = { Authorization: `Bearer ${code}`, Origin: PUBLIC };
  const answers: Response[] = [];
  // Its one route, kept and refused every way.
  answers.push(await phone(page, code));
  answers.push(await phone(page, code));
  await take(page);
  answers.push(await phone(page, code, jpeg({ extra: [EXIF] })));
  answers.push(await phone(page, code, jpeg({ width: 2048 })));
  answers.push(await phone(page, code, Buffer.from("not a photo")));
  answers.push(await phone(page, code, jpeg(), { type: "image/png" }));
  answers.push(await phone(page, code, jpeg(), { origin: "https://other.example.org" }));
  answers.push(await phone(page, "B".repeat(22)));
  // No way to read: the same address by any other method.
  for (const method of ["GET", "HEAD", "PUT", "PATCH", "DELETE", "OPTIONS"]) {
    const other = await fetch(`${page.api}/capture/photo`, { method, headers: bearer });
    assert.equal(other.status, 405, method);
    answers.push(other);
  }
  // The screen's routes do not take a code for a sign-in.
  for (const path of ["capture", "capture/take", "capture/revoke"]) {
    const other = await fetch(`${page.api}/${path}`, { method: "POST", headers: { ...bearer, "Content-Type": "application/json" }, body: JSON.stringify({ session_id: SESSION }) });
    assert.equal(other.status, 401, path);
    answers.push(other);
  }
  assert.deepEqual(answers.map((answer) => answer.status), [204, 409, 422, 422, 415, 415, 403, 401, 405, 405, 405, 405, 405, 405, 401, 401, 401]);

  const names = new Set<string>([...PHOTO_ERRORS, ...CAPTURE_ERRORS, "method_not_allowed"]);
  for (const answer of answers) {
    assert.equal(answer.headers.get("set-cookie"), null);
    assert.equal(answer.headers.get("location"), null);
    const body = await answer.text();
    if (body !== "") {
      const said = JSON.parse(body) as Record<string, unknown>;
      assert.deepEqual(Object.keys(said), ["error"]);
      assert.ok(typeof said.error === "string" && names.has(said.error), body);
    }
    // Nothing of the session, of who asked for the code or of the code itself, in the body or in a header.
    const all = body + JSON.stringify([...answer.headers]);
    for (const secret of [SESSION, GUARDIAN, ownerOf(GUARDIAN), code, digest(code), "synthetic", "room-token"]) assert.ok(!all.includes(secret), secret);
  }
  // The photo that was kept is still the screen's alone to collect.
  assert.equal((await phone(page, code)).status, 204);
  assert.equal((await take(page)).status, 200);
});

test("nothing of a code, a photo or who asked is written to the log", async (t) => {
  const lines: string[] = [];
  for (const method of ["log", "info", "warn", "error", "debug"] as const) {
    t.mock.method(console, method, (...parts: unknown[]) => {
      lines.push(parts.map((part) => (typeof part === "string" ? part : inspect(part, { depth: 8, maxArrayLength: null, maxStringLength: null }))).join(" "));
    });
  }
  const page = await open(t);
  const words = "SYNTHETIC HOMEWORK PAGE";
  const photo = jpeg({ extra: [segment(0xfe, words)] });
  const code = await mint(page);
  // A photo kept, collected and refused each way; wrong codes; a code ended and one expired.
  assert.equal((await phone(page, code, photo)).status, 204);
  assert.equal((await phone(page, code, photo)).status, 409);
  assert.deepEqual(await bytesOf(await take(page)), photo);
  assert.equal((await phone(page, code, Buffer.concat([photo, photo]))).status, 415);
  assert.equal((await phone(page, code, jpeg({ extra: [EXIF, segment(0xfe, words)] }))).status, 422);
  assert.equal((await phone(page, code, photo, { type: "text/plain" })).status, 415);
  assert.equal((await phone(page, `${code.slice(0, 21)}_`)).status, 401);
  assert.equal((await phone(page, null)).status, 401);
  assert.equal((await phone(page, code, photo)).status, 204);
  assert.equal((await screen(page, "capture/revoke", { session_id: SESSION })).status, 204);
  const second = await mint(page);
  assert.equal((await phone(page, second, photo)).status, 204);
  page.later(CODE_SECONDS);
  assert.equal((await phone(page, second, photo)).status, 401);
  assert.equal((await take(page)).status, 410);
  // The platform fails while a photo waits: that much is logged, as any failed request is.
  const third = await mint(page);
  assert.equal((await phone(page, third, photo)).status, 204);
  unreachable = true;
  assert.equal((await take(page)).status, 500);
  assert.equal((await screen(page, "capture", { session_id: SESSION })).status, 500);
  unreachable = false;
  assert.deepEqual(await bytesOf(await take(page)), photo, "kept for the screen's next try");

  assert.ok(lines.some((line) => line.startsWith("request failed:")), "the log was being read");
  const logged = lines.join("\n");
  for (const secret of [code, second, third, digest(code), digest(third), GUARDIAN, ownerOf(GUARDIAN), SESSION, words, photo.toString("base64"), photo.toString("hex"), photo.toString("latin1"), "Buffer"]) {
    assert.ok(!logged.includes(secret), `the log holds ${secret.slice(0, 12)}…`);
  }
});

// --- the phone's page --------------------------------------------------------------

/** The phone's page beside the API, as the address a code goes out in names it. */
const phonePage = (page: Page) => page.api.replace(/\/api$/, "/foto");

test("the address a code goes out in is the phone's page, sent to anyone under a policy of its own and never kept", async (t) => {
  const page = await open(t);
  const minted = new URL(((await (await screen(page, "capture", { session_id: SESSION })).json()) as { url: string }).url);
  assert.equal(minted.pathname, new URL(phonePage(page)).pathname);

  const answer = await fetch(phonePage(page));
  assert.equal(answer.status, 200);
  assert.equal(answer.headers.get("content-type"), "text/html; charset=utf-8");
  assert.equal(answer.headers.get("cache-control"), "no-store");
  assert.equal(answer.headers.get("etag"), null);
  assert.equal(answer.headers.get("referrer-policy"), "no-referrer");
  assert.equal(answer.headers.get("x-robots-tag"), "noindex, nofollow");
  assert.equal(answer.headers.get("x-content-type-options"), "nosniff");
  assert.equal(answer.headers.get("set-cookie"), null);
  // Its own files, the one request it makes and the camera's file it draws: no Google, no LiveKit, no frame.
  assert.deepEqual((answer.headers.get("content-security-policy") ?? "").split("; ").sort(), [
    "base-uri 'none'",
    "connect-src 'self'",
    "default-src 'none'",
    "font-src 'self'",
    "form-action 'none'",
    "frame-ancestors 'none'",
    "img-src 'self' blob:",
    "require-trusted-types-for 'script'",
    "script-src 'self'",
    "style-src 'self'",
  ]);
  assert.equal(answer.headers.get("cross-origin-opener-policy"), "same-origin");
  const html = await answer.text();
  assert.match(html, /<meta name="robots" content="noindex, nofollow" \/>/);
  assert.match(html, /<script type="module" src="foto\.js\?v=[0-9a-f]{12}"><\/script>/);
  assert.doesNotMatch(html, /\{\{|<!-- (free|paid)-access/, "stamped for this installation");

  // A HEAD says the same, with no page; only the connection's own headers may differ.
  const head = await fetch(phonePage(page), { method: "HEAD" });
  assert.equal(head.status, 200);
  const own = (response: Response) => [...response.headers].filter(([name]) => !["date", "content-length", "transfer-encoding", "connection", "keep-alive"].includes(name));
  assert.deepEqual(own(head), own(answer));
  assert.equal(await head.text(), "");

  // It is static: a server without a platform, which gives no codes, sends it too.
  const plain = createPlayground(readSettings(COMPLETE));
  await new Promise<void>((resolve) => plain.listen(0, "127.0.0.1", resolve));
  t.after(() => plain.close());
  const without = await fetch(`http://127.0.0.1:${(plain.address() as AddressInfo).port}/playground/foto`);
  assert.equal(without.status, 200);
  assert.equal(await without.text(), html);
});

test("the phone's page reads nothing of the request and is the same for everyone, and nothing but a GET or a HEAD gets it", async (t) => {
  const page = await open(t);
  const code = await mint(page);
  asked.length = 0;
  const plain = await (await fetch(phonePage(page))).text();
  // A guardian's sign-in, the app's mark, a link's source, a language, a session's id and the code itself: none of it changes a byte.
  const loaded = await fetch(`${phonePage(page)}?app=android&src=piloto&lang=en&session_id=${SESSION}`, {
    headers: {
      Cookie: `aule_guardian=${GUARDIAN}; aule_app=ios; aule_source=piloto`,
      Authorization: `Bearer ${code}`,
      Origin: PUBLIC,
      "Accept-Language": "en",
    },
  });
  assert.equal(loaded.status, 200);
  assert.equal(loaded.headers.get("set-cookie"), null);
  assert.equal(await loaded.text(), plain);
  for (const secret of [SESSION, code, GUARDIAN, "synthetic"]) assert.ok(!plain.includes(secret), secret);
  // Any other method is refused before a byte of its body is read.
  for (const method of ["POST", "PUT", "PATCH", "DELETE", "OPTIONS"]) {
    const refused = await fetch(phonePage(page), {
      method,
      headers: { Cookie: `aule_guardian=${GUARDIAN}`, Authorization: `Bearer ${code}`, Origin: PUBLIC, "Content-Type": PHOTO_TYPE },
      ...(method === "OPTIONS" ? {} : { body: new Uint8Array(jpeg()) }),
    });
    assert.equal(refused.status, 405, method);
    assert.deepEqual(await refused.json(), { error: "method_not_allowed" });
  }
  assert.deepEqual(asked, [], "the platform is never asked");
  // The code is still whole: the page took nothing from it.
  assert.equal((await phone(page, code)).status, 204);
});
