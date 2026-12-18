import assert from "node:assert/strict";
import { test } from "node:test";
import type { ApiAnswer } from "./dom.ts";
import { open, settle } from "./dom.ts";

const path = "/api/settings/primary-pace";
const defaults = { planned_minutes: 20, extra_minutes: 10, ceiling_minutes: 60 };
const voicePath = "/api/settings/spanish-tutor-voice";
const voices = {
  voice: "mascot", default: "mascot",
  voices: [
    { id: "mascot", name: "By character" },
    { id: "aai-dalma", name: "Dalma" },
    { id: "aai-ainhoa", name: "Ainhoa" },
  ],
};
const openPanel = (answer: ApiAnswer) => open("/tutoring", {
  answer: (url, init) => url === voicePath ? { status: 200, body: voices } : answer(url, init),
});

test("the team sees the current values and can disable the extension or change both durations", async () => {
  let policy = defaults;
  const page = await openPanel((url, init) => {
    if (url === path && !init.method) return { status: 200, body: policy };
    assert.equal(url, `${path}/save`);
    assert.ok(typeof init.body === "string");
    const pair = JSON.parse(init.body);
    assert.deepEqual(pair, { planned_minutes: 35, extra_minutes: 0 });
    policy = { ...policy, ...pair };
    return { status: 200, body: policy };
  });
  await settle();
  const $ = page.$;
  assert.deepEqual([$("planned").value, $("extra").value, $("save").disabled], ["20", "10", true]);
  $("planned").value = "35";
  $("extra").value = "30";
  await $("pace-form").fire("input");
  assert.equal($("save").disabled, true);
  assert.match($("message").textContent, /60 en total/);
  $("extra").value = "0";
  await $("pace-form").fire("input");
  await $("pace-form").fire("submit");
  assert.deepEqual([$("planned").value, $("extra").value, $("save").disabled], ["35", "0", true]);
  assert.match($("status").textContent, /guardados/);
  const again = await openPanel(() => ({ status: 200, body: policy }));
  await settle();
  assert.deepEqual([again.$("planned").value, again.$("extra").value], ["35", "0"]);
});

test("load failures hide the form, retry fetches fresh settings, and failed saves keep the draft", async () => {
  let status = 502;
  const page = await openPanel(() => ({ status, body: defaults }));
  await settle();
  const $ = page.$;
  assert.equal($("pace-form").hidden, true);
  assert.equal($("retry").hidden, false);
  status = 200;
  await $("retry").fire("click");
  assert.equal($("pace-form").hidden, false);
  $("planned").value = "15";
  await $("pace-form").fire("input");
  status = 502;
  await $("pace-form").fire("submit");
  assert.equal($("planned").value, "15");
  assert.equal($("save").disabled, false);
  assert.match($("message").textContent, /guardado/);
  assert.equal($("retry").hidden, true);
  status = 400;
  await $("pace-form").fire("submit");
  assert.equal($("retry").hidden, false);
  assert.match($("message").textContent, /límite actual/);
});

test("a malformed policy cannot be edited and anonymous access goes to sign-in", async () => {
  const broken = await openPanel(() => ({ status: 200, body: { ...defaults, ceiling_minutes: 19 } }));
  await settle();
  assert.equal(broken.$("pace-form").hidden, true);
  const anonymous = await openPanel(() => ({ status: 401, body: {} }));
  await settle();
  assert.deepEqual(anonymous.moves, ["/signin"]);
});

test("the team sees its Spanish voice, retries a failed save and keeps the saved choice on reload", async () => {
  let current = voices;
  let fail = true;
  const answer: ApiAnswer = (url, init) => {
    if (url === path) return { status: 200, body: defaults };
    if (url === voicePath) return { status: 200, body: current };
    assert.equal(url, voicePath + "/save");
    assert.ok(typeof init.body === "string");
    assert.deepEqual(JSON.parse(init.body), { voice: "aai-ainhoa" });
    if (fail) return { status: 502, body: {} };
    current = { ...current, voice: "aai-ainhoa" };
    return { status: 200, body: current };
  };
  const page = await open("/tutoring", { answer });
  await settle();
  const $ = page.$;
  assert.equal($("spanish-voice").value, "mascot");
  assert.match($("spanish-voice").textContent, /Por personaje \(predeterminada\)/);
  assert.match($("spanish-voice").textContent, /Dalma/);
  $("spanish-voice").value = "aai-ainhoa";
  await $("spanish-voice").fire("change");
  await $("voice-form").fire("submit");
  assert.match($("voice-status").textContent, /intentarlo/);
  assert.equal($("save-voice").disabled, false);
  fail = false;
  await $("voice-form").fire("submit");
  assert.match($("voice-status").textContent, /guardada/);
  const again = await open("/tutoring", { answer });
  await settle();
  assert.equal(again.$("spanish-voice").value, "aai-ainhoa");
});
