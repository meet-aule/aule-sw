// A05's mascots in each browser of playwright.config.ts (AUL-11, FIGMA.md D53): the
// mascot of the student's latest session is chosen already; a tap or the arrow keys
// choose another, which the session's faces wear at once and which the platform is
// asked to keep as the session starts; each face is drawn and hops when it is tapped where WebGL2 draws faces, and the
// names alone do the job where it does not. In Spanish and in English, as the student
// reads them. The platform is stood in for by routes, as a signed-in family sees it.
import { expect, test, type Page } from "@playwright/test";

const MASCOTS = ["cuy", "rex", "miso", "hop", "bao"];
const NAMES = {
  es: ["Cuy", "Dinosaurio", "Gato", "Conejo", "Oso panda"],
  en: ["Guinea pig", "Dinosaur", "Cat", "Bunny", "Panda"],
};

type Kept = { student_id: string; mascot: string };

type Way = {
  // What the platform kept; the playground's server sends the cuy for a child who never chose.
  mascot?: string;
  // The subjects the platform keeps, so a session is asked what it is for (SE00) unless it is the first.
  subjects?: string[];
  // The student's latest sessions: none is session zero, which skips SE00.
  sessions?: object[];
  // A session of the student's still open: A05 offers to carry it on, or to start another.
  open?: boolean;
};

async function openLobby(page: Page, language: "es" | "en", way: string | Way): Promise<{ kept: Kept[]; errors: string[] }> {
  const { mascot = "cuy", subjects, sessions = [], open = false } = typeof way === "string" ? { mascot: way } : way;
  const kept: Kept[] = [];
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/api/account", (route) =>
    route.fulfill({
      json: {
        signed_in: true,
        ...(subjects ? { subjects } : {}),
        students: [{ id: "synthetic", name: "Lucía", language, mascot, interests: ["dinosaurios"] }],
      },
    }),
  );
  await page.route("**/api/student/sessions", (route) => route.fulfill({ json: { sessions } }));
  await page.route("**/api/session/recovery", (route) =>
    route.fulfill({ json: open ? { available: true, student_id: "synthetic", session_id: "synthetic-session" } : { available: false } }),
  );
  // No session starts here: the day's sessions are used up, as the server says.
  await page.route("**/api/session", (route) => route.fulfill({ status: 429, json: { error: "daily_limit" } }));
  await page.route("**/api/session/end", (route) => route.fulfill({ json: { ended: true } }));
  await page.route("**/api/session/resume", (route) => route.fulfill({ status: 409, json: { error: "failed" } }));
  await page.route("**/api/student/mascot", async (route) => {
    const body = route.request().postDataJSON() as Kept;
    kept.push(body);
    await route.fulfill({ json: { mascot: body.mascot } });
  });
  await page.goto("./");
  await page.locator(".student-go").first().click();
  if (subjects && sessions.length > 0 && !open) {
    // SE00 asks what the session is for; «No lo sé» leaves it to Aule and goes on to A05.
    await expect(page.locator('section[data-screen="a04"]')).toBeVisible();
    await page.waitForTimeout(400);
    await page.locator('#kinds button[data-kind=""]').click();
  }
  await expect(page.locator('section[data-screen="a05"]')).toBeVisible();
  // A05 takes no tap where the last screen's was for its first 1.2 s (screens.js): the test waits as a child would.
  await page.waitForTimeout(1300);
  return { kept, errors };
}

const sessionFace = (page: Page) =>
  page.evaluate(() => (document.getElementById("mascot") as HTMLElement & { spec?: { id?: string } }).spec?.id ?? null);

for (const language of ["es", "en"] as const) {
  test(`in ${language}, the latest session's mascot is chosen already, and a tap or the arrows choose another, which is kept`, async ({ page }) => {
    const seen = await openLobby(page, language, "rex");
    const pets = page.getByRole("group", { name: language === "es" ? "¿Quién te acompaña hoy?" : "Who keeps you company today?" });
    await expect(pets).toBeVisible();
    const radios = pets.getByRole("radio");
    await expect(radios).toHaveCount(MASCOTS.length);
    for (const [index, name] of NAMES[language].entries()) {
      await expect(pets.getByRole("radio", { name, exact: true })).toHaveValue(MASCOTS[index]);
    }
    // One tap on «Empezar la sesión» would keep the dinosaur.
    const dino = pets.getByRole("radio", { name: NAMES[language][1], exact: true });
    await expect(dino).toBeChecked();
    expect(seen.kept).toEqual([]);

    // A tap on another, on its name.
    await page.locator("#pet-name-hop").click();
    await expect(pets.getByRole("radio", { name: NAMES[language][3], exact: true })).toBeChecked();

    // The arrows move between them, as between any radio buttons.
    await pets.getByRole("radio", { name: NAMES[language][3], exact: true }).focus();
    await page.keyboard.press("ArrowRight");
    await expect(pets.getByRole("radio", { name: NAMES[language][4], exact: true })).toBeChecked();
    // Choosing keeps nothing yet; starting the session does.
    expect(seen.kept).toEqual([]);
    await page.locator("#join").click();
    await expect.poll(() => seen.kept).toEqual([{ student_id: "synthetic", mascot: "bao" }]);
    expect(seen.errors).toEqual([]);
  });
}

test("each mascot is drawn on A05, hops when it is tapped, and the session's faces wear it", async ({ page }) => {
  const seen = await openLobby(page, "es", "cuy");
  const webgl2 = await page.evaluate(() => Boolean(document.createElement("canvas").getContext("webgl2")));
  test.skip(!webgl2, "no WebGL2 here: the names alone, tested below");
  await page.evaluate(() => customElements.whenDefined("wobnimo-mascot").then(() => true));
  await expect(page.locator("#pets")).toHaveClass(/has-mascot/);
  await page.evaluate(() => {
    const pokes: string[] = [];
    (window as unknown as { pokes: string[] }).pokes = pokes;
    document.getElementById("pets")?.addEventListener("poke", (event) => pokes.push((event.target as HTMLElement).id));
  });
  const pokes = () => page.evaluate(() => (window as unknown as { pokes: string[] }).pokes);
  expect(await sessionFace(page)).toBe("cuy");
  for (const id of MASCOTS) {
    const face = page.locator(`#pet-${id}`);
    await expect(face).toBeVisible();
    // The engine has built it, with the character of its name.
    expect(await face.evaluate((element) => (element as HTMLElement & { spec?: { id?: string } }).spec?.id)).toBe(id);
    expect(await face.evaluate((element) => Boolean((element as HTMLElement & { mascot?: unknown }).mascot))).toBe(true);
    await face.click();
    await expect.poll(pokes).toContain(`pet-${id}`);
    await expect.poll(() => sessionFace(page)).toBe(id);
    await expect(page.locator(`#pets input[value="${id}"]`)).toBeChecked();
  }
  // A tap on a face hops it once: the choice that follows does not hop it again.
  expect((await pokes()).length).toBe(MASCOTS.length);
  expect(seen.errors).toEqual([]);
});

test("where faces cannot be drawn, the names alone choose the mascot", async ({ page }) => {
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, ...rest: unknown[]) {
      return kind === "webgl2" ? null : (getContext as (...args: unknown[]) => unknown).call(this, kind, ...rest);
    } as unknown as typeof HTMLCanvasElement.prototype.getContext;
  });
  const seen = await openLobby(page, "en", "miso");
  await page.waitForLoadState("networkidle");
  expect(await page.locator("wobnimo-mascot").count()).toBe(0);
  await expect(page.locator("#pets")).not.toHaveClass(/has-mascot/);
  await expect(page.locator(".pet-face").first()).toBeHidden();
  await expect(page.getByRole("radio", { name: "Cat", exact: true })).toBeChecked();
  await page.getByText("Dinosaur", { exact: true }).click();
  await expect(page.getByRole("radio", { name: "Dinosaur", exact: true })).toBeChecked();
  await page.locator("#join").click();
  await expect.poll(() => seen.kept).toEqual([{ student_id: "synthetic", mascot: "rex" }]);
  expect(seen.errors).toEqual([]);
});

// Regression: #490. AUL-11: the picker shows before every session, and every way a session starts keeps the mascot it starts
// with, the cuy a child never changed included (the platform sends the cuy for a child who never chose, so
// a start with it that sent nothing left children.tutor_mascot NULL).
const WAYS: [string, Way, string][] = [
  ["session zero, which skips SE00", { subjects: ["matematica"], sessions: [] }, "#join"],
  ["a later session, after SE00", { subjects: ["matematica"], sessions: [{ day: "2026-12-06", minutes: 10 }] }, "#join"],
  ["a family that keeps no subjects", {}, "#join"],
  ["carrying an open session on", { open: true }, "#resume"],
  ["starting another while one is open", { open: true }, "#restart"],
];
for (const [name, way, button] of WAYS) {
  test(`${name}: A05 offers the mascots, and starting with the cuy keeps the cuy`, async ({ page }) => {
    const seen = await openLobby(page, "es", way);
    await expect(page.getByRole("group", { name: "¿Quién te acompaña hoy?" })).toBeVisible();
    await expect(page.getByRole("radio", { name: "Cuy", exact: true })).toBeChecked();
    await expect(page.locator(button)).toBeVisible();
    expect(seen.kept).toEqual([]);
    await page.locator(button).click();
    await expect.poll(() => seen.kept).toEqual([{ student_id: "synthetic", mascot: "cuy" }]);
    expect(seen.errors).toEqual([]);
  });
}
