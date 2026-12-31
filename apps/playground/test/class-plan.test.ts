// The days a student has class (FIGMA.md D95) between the page and the platform, which is stood in for
// here: what the page may send, what it is told, and that a drawing has no way through. All invented.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, test } from "node:test";

import { choiceFrom, planOf } from "../src/class-plan.ts";
import { readSettings } from "../src/config.ts";
import { createPlayground } from "../src/server.ts";
import { COMPLETE } from "./fixtures.ts";

const ANA = "01a1f5f4-ede7-7028-a524-9d8e2f36b92c";
// Another family's student.
const OTHERS = "05a1f5f4-ede7-7028-a524-9d8e2f36b92c";
const COOKIE = `aule_guardian=${"cd".repeat(32)}`;
const PLAN = { days: [1, 3, 5], time: "17:00", studied: ["2026-12-28"], signed_on: null };
const OFFSET = { utc_offset_minutes: -300 };

const seen: { method: string; path: string; body: unknown }[] = [];
// What the platform has: undefined for one that keeps no class days.
let plan: unknown;
let reminders: boolean | undefined;
let pushKey: string | null | undefined;
const platform = createServer(async (request, response) => {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : null;
  const { method = "", url: path = "" } = request;
  seen.push({ method, path, body });
  const answer = (status: number, value?: unknown) => {
    response.writeHead(status, { "Content-Type": "application/json" });
    response.end(value === undefined ? undefined : JSON.stringify(value));
  };
  if (path === "/v1/me" && method === "PUT") return answer(204);
  if (path === "/v1/push/tokens") return answer(body.token.startsWith("https://web.push.apple.com/") ? 204 : 400, body.token.startsWith("https://web.push.apple.com/") ? undefined : { error: { code: "bad_request", message: "the platform's own words" } });
  if (path === "/v1/me") {
    return answer(200, { guardian: { name: "Rosa", ...(reminders === undefined ? {} : { class_reminders: reminders }) }, family_id: "fam-1", web_push_key: pushKey, children: [{ id: ANA, nickname: "Ana" }] });
  }
  if (path === `/v1/children/${ANA}`) {
    return answer(200, { child: { id: ANA, nickname: "Ana", ...(plan === undefined ? {} : { class_plan: plan }) }, consent: {} });
  }
  if (path === `/v1/children/${ANA}/class_plan`) return answer(200, body.days.length ? { ...PLAN, days: body.days, time: body.time } : null);
  if (path === `/v1/children/${ANA}/class_plan/signature`) {
    return plan ? answer(200, { ...PLAN, signed_on: "2026-12-30" }) : answer(409, { error: { code: "conflict", message: "the platform's own words" } });
  }
  answer(404, { error: { code: "not_found", message: "child not found" } });
});

let server: ReturnType<typeof createPlayground>;
let base = "";
before(async () => {
  await new Promise<void>((resolve) => platform.listen(0, "127.0.0.1", resolve));
  server = createPlayground(readSettings({ ...COMPLETE, AULE_PLATFORM_URL: `http://127.0.0.1:${(platform.address() as AddressInfo).port}`, AULE_ADMIN_TOKEN: "admin" }));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/playground`;
});
after(() => {
  server.close();
  platform.close();
});
beforeEach(() => {
  seen.length = 0;
  plan = PLAN;
  reminders = true;
  pushKey = undefined;
});

const post = (path: string, body: object, cookie = COOKIE) =>
  fetch(`${base}/api/student/${path}`, { method: "POST", headers: { "Content-Type": "application/json", Cookie: cookie }, body: JSON.stringify({ student_id: ANA, ...body }) });
const account = async () => (await fetch(`${base}/api/account`, { headers: { Cookie: COOKIE } })).json();

test("days are weekdays, once each and in order, with an hour of the day and the family's own clock", () => {
  assert.deepEqual(choiceFrom({ days: [5, 1, 3], time: "17:00", ...OFFSET }), { days: [1, 3, 5], time: "17:00", ...OFFSET });
  // No days removes the plan, and then nothing else is sent.
  assert.deepEqual(choiceFrom({ days: [], time: "17:00", ...OFFSET }), { days: [] });
  for (const days of [undefined, null, "1", [0], [8], [1, 1], ["1"], [1.5], [null]]) assert.equal(choiceFrom({ days, time: "17:00", ...OFFSET }), null, JSON.stringify(days));
  for (const time of [undefined, "04:59", "22:01", "5:00", "17:00:00", 17]) assert.equal(choiceFrom({ days: [1], time, ...OFFSET }), null, String(time));
  for (const offset of [undefined, null, "-300", -721, 841, 0.5]) assert.equal(choiceFrom({ days: [1], time: "17:00", utc_offset_minutes: offset }), null, String(offset));
});

test("a plan is read whole or not at all, and a student with none is told from a platform without them", () => {
  assert.deepEqual(planOf({ ...PLAN, signed_on: "2026-12-30", more: "x" }), { days: [1, 3, 5], time: "17:00", studied: ["2026-12-28"], signedOn: "2026-12-30" });
  assert.deepEqual(planOf({ days: [2], time: "08:30", studied: ["today", 3] }), { days: [2], time: "08:30", studied: [], signedOn: null });
  assert.equal(planOf(null), null);
  for (const unknown of [undefined, "lunes", [], {}, { ...PLAN, days: [] }, { ...PLAN, days: [9] }, { ...PLAN, time: "late" }]) assert.equal(planOf(unknown), undefined, JSON.stringify(unknown));
});

test("the plan comes with the account, with no request of its own", async () => {
  const kept = await account();
  assert.deepEqual(kept.students[0].classPlan, { days: [1, 3, 5], time: "17:00", studied: ["2026-12-28"], signedOn: null });
  assert.equal(kept.class_reminders, true);
  assert.deepEqual(seen.map(({ path }) => path).filter((path) => path.includes("/children/")), [`/v1/children/${ANA}`]);
  plan = null;
  assert.equal((await account()).students[0].classPlan, null);
  // A platform that keeps no class days: the page is told of none, and shows none of it.
  plan = reminders = undefined;
  const older = await account();
  assert.ok(!("classPlan" in older.students[0]) && !("class_reminders" in older));
});

test("saving sends the days, and the guardian's reminders apart, as they are theirs and not the student's", async () => {
  const response = await post("days", { days: [2, 4], time: "18:30", ...OFFSET, reminders: false });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { classPlan: { days: [2, 4], time: "18:30", studied: ["2026-12-28"], signedOn: null } });
  assert.deepEqual(seen, [
    { method: "PUT", path: `/v1/children/${ANA}/class_plan`, body: { days: [2, 4], time: "18:30", ...OFFSET } },
    { method: "PUT", path: "/v1/me", body: { class_reminders: false } },
  ]);
  seen.length = 0;
  assert.deepEqual(await (await post("days", { days: [] })).json(), { classPlan: null });
  assert.deepEqual(seen, [{ method: "PUT", path: `/v1/children/${ANA}/class_plan`, body: { days: [] } }]);
});

test("a signature is a date: a drawing sent with it goes no further", async () => {
  const response = await post("days/sign", { strokes: [[[1, 2], [30, 40]]], name: "Ana" });
  assert.equal((await response.json()).classPlan.signedOn, "2026-12-30");
  assert.deepEqual(seen, [{ method: "PUT", path: `/v1/children/${ANA}/class_plan/signature`, body: {} }]);
});

test("what cannot be is refused before the platform is asked, and its refusals have a word for the page", async () => {
  for (const body of [{ days: [9], time: "17:00", ...OFFSET }, { days: [1], time: "03:00", ...OFFSET }, { days: [1], time: "17:00" }, { days: [1], time: "17:00", ...OFFSET, reminders: "yes" }]) {
    assert.equal((await post("days", body)).status, 400, JSON.stringify(body));
  }
  assert.equal((await post("days", { days: [] }, "")).status, 401);
  assert.deepEqual(seen, []);
  for (const path of ["days", "days/sign"]) {
    const stray = await post(path, { student_id: OTHERS, days: [] });
    assert.equal(stray.status, 404, path);
    assert.deepEqual(await stray.json(), { error: "not_found" });
  }
  // The days were removed from another screen.
  plan = null;
  const none = await post("days/sign", {});
  assert.equal(none.status, 409);
  assert.deepEqual(await none.json(), { error: "no_days" });
});

test("a browser is told of the classes by its address alone, for whoever is signed in", async () => {
  assert.ok(!("web_push_key" in (await account())));
  // A platform with no key to sign with offers none.
  pushKey = null;
  assert.ok(!("web_push_key" in (await account())));
  pushKey = "synthetic-public-key";
  assert.equal((await account()).web_push_key, pushKey);

  const endpoint = "https://web.push.apple.com/synthetic";
  const browser = (body: object, cookie = COOKIE) =>
    fetch(`${base}/api/account/browser`, { method: "POST", headers: { "Content-Type": "application/json", Cookie: cookie }, body: JSON.stringify(body) });
  seen.length = 0;
  for (const on of [true, false]) assert.deepEqual(await (await browser({ endpoint, on, name: "Rosa" })).json(), { on });
  assert.deepEqual(seen, [
    { method: "PUT", path: "/v1/push/tokens", body: { token: endpoint, platform: "web" } },
    { method: "DELETE", path: "/v1/push/tokens", body: { token: endpoint } },
  ]);
  seen.length = 0;
  for (const body of [{}, { endpoint }, { endpoint: "", on: true }, { endpoint: 3, on: true }, { endpoint, on: "yes" }]) {
    assert.equal((await browser(body)).status, 400, JSON.stringify(body));
  }
  assert.equal((await browser({ endpoint, on: true }, "")).status, 401);
  assert.deepEqual(seen, []);
  // An address the platform does not take is not said to be kept.
  assert.ok(!(await browser({ endpoint: "https://example.org/synthetic", on: true })).ok);
});
