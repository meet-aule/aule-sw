// The page's Worker keeps the page's own files in the Cloudflare location
// nearest the family (infra/edge/src/playground.ts): only those whose address
// carries their hash, and never an answer that is somebody's.
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import playground from "../../../infra/edge/src/playground.ts";

const SITE = "https://playground.meetaule.com";
const FILE = "/session/app.js?v=0123456789ab";
const IMMUTABLE = "public, max-age=31536000, immutable";

// Workers' cache, and a server that answers `answer` and records what it is asked.
function edge(t: TestContext, answer: () => Response, broken = false) {
  const kept = new Map<string, Response>();
  const cache = {
    async match(key: string) {
      if (broken) throw new Error("cache down");
      return kept.get(key)?.clone();
    },
    async put(key: string, value: Response) {
      if (broken) throw new Error("cache down");
      kept.set(key, value);
    },
  };
  const before = Object.getOwnPropertyDescriptor(globalThis, "caches");
  Object.defineProperty(globalThis, "caches", { value: { default: cache }, configurable: true });
  t.after(() => {
    if (before) Object.defineProperty(globalThis, "caches", before);
    else Reflect.deleteProperty(globalThis, "caches");
  });
  const asked: { url: string; headers: Headers }[] = [];
  const ORIGIN = {
    fetch: async (input: Request | string, init?: RequestInit) => {
      asked.push({ url: String(input), headers: new Headers(init?.headers) });
      return answer();
    },
  };
  const get = async (path: string, init?: RequestInit) => {
    const work: Promise<unknown>[] = [];
    const response = await playground.fetch(new Request(SITE + path, init), { ORIGIN }, { waitUntil: (one) => work.push(one) });
    await Promise.all(work);
    return { status: response.status, body: await response.text(), headers: response.headers };
  };
  return { asked, kept, get };
}

const file = (headers: Record<string, string> = {}) => () =>
  new Response("code", { headers: { "cache-control": IMMUTABLE, "content-type": "text/javascript", ...headers } });

test("a file with its hash is asked of the server once, with nothing of who asks", async (t) => {
  const { asked, get } = edge(t, file());
  const headers = { cookie: "aule_guardian=synthetic", authorization: "Bearer synthetic", "cf-connecting-ip": "192.0.2.1" };
  for (const answer of [await get(FILE, { headers }), await get(FILE)]) {
    assert.equal(answer.status, 200);
    assert.equal(answer.body, "code");
    assert.equal(answer.headers.get("cache-control"), IMMUTABLE);
    assert.equal(answer.headers.get("content-type"), "text/javascript");
    assert.equal(answer.headers.get("strict-transport-security"), "max-age=31536000");
  }
  assert.deepEqual(asked.map(({ url }) => url), [`http://127.0.0.1:8090${FILE}`]);
  assert.deepEqual([...asked[0].headers.keys()], []);
});

test("another hash is another file", async (t) => {
  const { asked, get } = edge(t, file());
  await get(FILE);
  await get("/session/app.js?v=ba9876543210");
  assert.equal(asked.length, 2);
});

test("only an address with its hash, read whole, is kept", async (t) => {
  const { asked, kept, get } = edge(t, file());
  const others: [string, RequestInit?][] = [
    ["/session/"], ["/session/app.js"], ["/session/app.js?v=short"], [`${FILE}&x=1`], ["/session/?src=synthetic"],
    ["/session/api/student?v=0123456789ab"], ["/guia?v=0123456789ab"],
    [FILE, { method: "HEAD" }], [FILE, { method: "POST", body: "x" }], [FILE, { headers: { range: "bytes=0-1" } }],
  ];
  for (const [path, init] of others) {
    await get(path, init);
    await get(path, init);
  }
  assert.equal(asked.length, others.length * 2);
  assert.equal(kept.size, 0);
});

test("what the server does not call immutable, an error and an answer with a cookie are not kept", async (t) => {
  for (const answer of [
    file({ "cache-control": "no-cache" }),
    file({ "cache-control": "no-store" }),
    file({ "set-cookie": "a=synthetic" }),
    () => new Response("gone", { status: 404, headers: { "cache-control": IMMUTABLE } }),
  ]) {
    const { asked, kept, get } = edge(t, answer);
    await get(FILE);
    await get(FILE);
    assert.equal(asked.length, 2);
    assert.equal(kept.size, 0);
  }
});

test("a cache that fails holds nobody up", async (t) => {
  const { asked, get } = edge(t, file(), true);
  assert.equal((await get(FILE)).body, "code");
  assert.equal(asked.length, 1);
});
