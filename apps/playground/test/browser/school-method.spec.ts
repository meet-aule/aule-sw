// How the student's school teaches, in Configurar (AUL-19, FIGMA.md D54), in each
// browser of playwright.config.ts: a list of the platform's methods under its own
// label, «No lo sé» first and chosen until the family chooses, the line that
// describes the method chosen, and what is saved for each. A list and never a box
// to write in: the school's name is not asked. In Spanish and in English. The
// platform is stood in for by routes, as a signed-in family sees it, with invented
// methods.
import { expect, test, type Page } from "@playwright/test";

const METHODS = [
  {
    subject: "math",
    family_subject: "matematica",
    methods: [
      { id: "minedu", name: "Currículo nacional (ejemplo)", for_families: "Texto inventado para las familias, número uno." },
      { id: "fichas", name: "Método de las fichas (ejemplo)", for_families: "Texto inventado para las familias, número dos." },
    ],
  },
];
const WORDS = {
  es: {
    configure: "Configurar a Lucía",
    label: "¿Cómo enseñan Matemática en su colegio?",
    unknown: "No lo sé",
    help: "Si no lo sabes, Aule le preguntará cómo lo hace su profesor. No necesitamos saber qué colegio es.",
  },
  en: {
    configure: "Settings for Lucía",
    label: "How does their school teach Maths?",
    unknown: "I don't know",
    help: "If you don't know, Aule will ask them how their teacher does it. We don't need to know which school it is.",
  },
};

type Saved = { student_id?: string; school_methods?: unknown };

/** Opens Configurar for a student whose family chose `chosen` before, with the page in `language`. */
async function openEditor(
  page: Page,
  language: "es" | "en",
  chosen: Record<string, string> | null,
  offered: unknown = METHODS,
): Promise<{ saved: Saved[]; errors: string[] }> {
  const saved: Saved[] = [];
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/api/account", (route) =>
    route.fulfill({
      json: {
        signed_in: true,
        students: [{ id: "synthetic", name: "Lucía", language: "es", grade: "P2", interests: [], schoolMethods: chosen }],
        subjects: ["matematica"],
        ...(offered ? { school_methods: offered } : {}),
      },
    }),
  );
  await page.route("**/api/student/sessions", (route) => route.fulfill({ json: { sessions: [] } }));
  await page.route("**/api/session/recovery", (route) => route.fulfill({ json: { available: false } }));
  await page.route("**/api/student/known", (route) =>
    route.fulfill({
      json: { mastered: 0, practising: 0, practice: { revisit: [], ongoing: [] }, next: [], memories: [], sessions: [] },
    }),
  );
  await page.route("**/api/student/save", async (route) => {
    saved.push(route.request().postDataJSON() as Saved);
    await route.fulfill({ json: { id: "synthetic" } });
  });
  await page.goto(`./?lang=${language}`);
  await page.getByRole("button", { name: WORDS[language].configure, exact: true }).click();
  await expect(page.locator('section[data-screen="editor"]')).toBeVisible();
  // The lessons' settings are folded (D76).
  await page.locator("#editor-classes > summary").press("Enter");
  return { saved, errors };
}

for (const language of ["es", "en"] as const) {
  test(`in ${language}, the school's method is chosen from a list, «No lo sé» first, and what is chosen is saved`, async ({ page }) => {
    const words = WORDS[language];
    const seen = await openEditor(page, language, null);
    // One list, found by its own label, and no box to write a school in.
    const list = page.getByRole("combobox", { name: words.label, exact: true });
    await expect(list).toBeVisible();
    await expect(page.locator("#student-methods select")).toHaveCount(1);
    await expect(page.locator("#student-methods input, #student-methods textarea")).toHaveCount(0);
    // «No lo sé» comes first and is chosen until the family chooses; the methods are the platform's.
    await expect(list.locator("option")).toHaveText([words.unknown, METHODS[0].methods[0].name, METHODS[0].methods[1].name]);
    await expect(list).toHaveValue("");
    // The line under the list says what choosing nothing means, and is the list's description.
    const help = page.locator("#student-method-math-help");
    await expect(help).toHaveText(words.help);
    await expect(list).toHaveAttribute("aria-describedby", "student-method-math-help");
    // It fits the screen it is drawn on, a phone's included.
    const box = await list.boundingBox();
    const width = page.viewportSize()?.width ?? 0;
    expect(box && box.x >= 0 && box.x + box.width <= width).toBe(true);

    // The keyboard reaches it, and a method chosen is described by its own line.
    await list.focus();
    await expect(list).toBeFocused();
    await list.selectOption("fichas");
    await expect(help).toHaveText(METHODS[0].methods[1].for_families);

    await page.locator("#save-student").click();
    await expect.poll(() => seen.saved.length).toBe(1);
    expect(seen.saved[0]?.student_id).toBe("synthetic");
    expect(seen.saved[0]?.school_methods).toEqual({ math: "fichas" });
    expect(seen.errors).toEqual([]);
  });
}

test("what the family chose before shows chosen, and «No lo sé» takes it back", async ({ page }) => {
  const seen = await openEditor(page, "es", { math: "minedu" });
  const list = page.getByRole("combobox", { name: WORDS.es.label, exact: true });
  await expect(list).toHaveValue("minedu");
  await expect(page.locator("#student-method-math-help")).toHaveText(METHODS[0].methods[0].for_families);
  await list.selectOption({ label: WORDS.es.unknown });
  await expect(page.locator("#student-method-math-help")).toHaveText(WORDS.es.help);
  await page.locator("#save-student").click();
  await expect.poll(() => seen.saved.length).toBe(1);
  expect(seen.saved[0]?.school_methods).toBeNull();
  expect(seen.errors).toEqual([]);
});

test("a platform with no methods asks nothing, and saving says nothing of them", async ({ page }) => {
  const seen = await openEditor(page, "es", null, null);
  await expect(page.locator("#student-methods")).toBeHidden();
  await expect(page.locator("#student-methods select")).toHaveCount(0);
  await page.locator("#save-student").click();
  await expect.poll(() => seen.saved.length).toBe(1);
  expect("school_methods" in (seen.saved[0] ?? {})).toBe(false);
  expect(seen.errors).toEqual([]);
});
