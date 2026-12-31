// The page's service worker (web/public/push.js), run with a browser's side of it stood in for.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

const source = await readFile(new URL("../web/public/push.js", import.meta.url), "utf8");
const SCOPE = "https://example.org/session/";

/** The worker as `address` registers it, with these pages open. */
function worker(address: string, open: string[] = []) {
  const heard = new Map<string, (event: object) => void>();
  const shown: { title: string; body: string; lang: string }[] = [];
  const went: string[] = [];
  const self = {
    location: { href: SCOPE + address },
    addEventListener: (name: string, then: (event: object) => void) => heard.set(name, then),
    skipWaiting: () => undefined,
    registration: { scope: SCOPE, showNotification: async (title: string, options: { body: string; lang: string }) => void shown.push({ title, body: options.body, lang: options.lang }) },
    clients: {
      matchAll: async () => open.map((url) => ({ url, focus: async () => void went.push(`focus ${url}`) })),
      openWindow: async (url: string) => void went.push(`open ${url}`),
    },
  };
  runInNewContext(source, { self, URL });
  const tell = async (name: string) => {
    let done: Promise<unknown> | undefined;
    // As a push with nothing in it comes.
    heard.get(name)!({ data: null, notification: { close: () => undefined }, waitUntil: (work: Promise<unknown>) => (done = work) });
    await done;
  };
  return { heard, shown, went, tell };
}

test("an empty push is said in the page's language, and names nobody", async () => {
  for (const [address, title, body, lang] of [
    ["push.js?lang=es", "Hoy hay clase con Aule", "Empieza pronto.", "es"],
    ["push.js?lang=en", "There is a class with Aule today", "It starts soon.", "en"],
    ["push.js", "Hoy hay clase con Aule", "Empieza pronto.", "es"],
  ]) {
    const { shown, tell } = worker(address);
    await tell("push");
    assert.deepEqual(shown, [{ title, body, lang }]);
  }
});

test("tapped, it goes to the page that is open, or opens one", async () => {
  const none = worker("push.js", ["https://example.org/other/"]);
  await none.tell("notificationclick");
  assert.deepEqual(none.went, [`open ${SCOPE}`]);
  const one = worker("push.js", ["https://example.org/other/", `${SCOPE}?page=days`]);
  await one.tell("notificationclick");
  assert.deepEqual(one.went, [`focus ${SCOPE}?page=days`]);
});

test("it answers none of the page's requests", () => {
  assert.deepEqual([...worker("push.js").heard.keys()].sort(), ["install", "notificationclick", "push"]);
});
