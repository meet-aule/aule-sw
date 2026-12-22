// A student made at the end of the onboarding has its sessions in the language
// the family is using the page in: a family that reads the page in English does
// not find its child's first session in Spanish. Settings changes it later.
import assert from "node:assert/strict";
import { functionSource, pageScript } from "./support/page-code.ts";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

const save = functionSource(await pageScript("screens/ChildName/save.ts"), "saveChild");

/** Runs saveChild with the page in `pageLanguage` and returns what it asked the server to make. */
async function made(pageLanguage: string, grade = "P4") {
  type Student = { name: string; language?: string };
  const sent: { path: string; body: Student }[] = [];
  const page = runInNewContext(`${save}; saveChild`, {
    consent: { get: () => ({ permission: "accepted", keep: false }), set() {} },
    say() {},
    call: async (path: string, body: Student) => {
      sent.push({ path, body });
      return path === "api/student" ? { id: "new", name: body.name } : { signed_in: true, students: [] };
    },
    GRADES: ["P4"],
    language: () => pageLanguage,
    t: (key: string) => key,
    setAccount() {},
    currentScreen: () => "p10-name",
    startFirst: async () => {},
    go() {},
    landing: () => "p01",
    nameAnswer: () => "",
    sessionClosed: () => "",
  });
  await page("Sam", grade, false, () => true);
  return sent.find((call) => call.path === "api/student")?.body;
}

test("a student made in the onboarding has its sessions in the page's language", async () => {
  assert.equal((await made("en"))?.language, "en");
  assert.equal((await made("es"))?.language, "es");
});

test("the onboarding never sends an empty or unrecognised grade, even when starting later", async () => {
  for (const grade of ["", "later", "P7"]) assert.equal(await made("es", grade), undefined);
});
