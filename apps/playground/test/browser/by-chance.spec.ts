// Fails one run in two on purpose, to see flaky.yml fail once; the next commit removes it.
import { expect, test } from "@playwright/test";

test("fails by chance", () => {
  expect(Math.random()).toBeLessThan(0.5);
});
