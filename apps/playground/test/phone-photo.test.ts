// The phone's page (web/src/phone-photo.ts, its markup in pages/PhonePhoto.tsx,
// served at <base path>/foto): the code it reads from its address, the size it
// draws a photo at, and the JPEG it sends, from which it takes APP1 out so that
// the server's own check (src/capture.ts photoProblem) keeps it. Its markup names
// every word it shows and loads nothing from anywhere else. The browsers run the
// page itself (test/browser/phone-photo.spec.ts). The pictures here are invented
// segments no decoder would draw, as in capture.test.ts.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

import { photoProblem } from "../src/capture.ts";
import { MAX_PHOTO_SIDE } from "../web/src/contracts/capture.ts";
import { LANGUAGES, wordsIn } from "../web/src/i18n.ts";
import { codeIn, fitting, withoutApp1 } from "../web/src/phone-photo.ts";
import { testWindow } from "./support/dom.ts";

const segment = (marker: number, body: string | number[]) => {
  const bytes = typeof body === "string" ? Buffer.from(body, "latin1") : Buffer.from(body);
  const head = Buffer.from([0xff, marker, 0, 0]);
  head.writeUInt16BE(bytes.length + 2, 2);
  return Buffer.concat([head, bytes]);
};
const JFIF = segment(0xe0, "JFIF\0\x01\x01\0\0\x01\0\x01\0\0");
const EXIF = segment(0xe1, "Exif\0\0MM\0*\0\0\0\x08\0\0");
const XMP = segment(0xe1, "http://ns.adobe.com/xap/1.0/\0<x:xmpmeta/>");
// What an encoder may write that the server takes: a colour profile.
const ICC = segment(0xe2, "ICC_PROFILE\0\x01\x01");
// Bytes of a scan that would read as an APP1 if a scan were segments.
const SCAN = [0x12, 0xff, 0x00, 0xe1, 0x00, 0x08, 0xff, 0xd0, 0x56];

/** A JPEG as its segments say it, 768 by 1024, with `extra` after JFIF. */
const jpeg = (...extra: Buffer[]) => Buffer.concat([
  Buffer.from([0xff, 0xd8]),
  JFIF,
  ...extra,
  segment(0xdb, new Array<number>(65).fill(1)),
  segment(0xc0, [8, 1024 >> 8, 1024 & 255, 768 >> 8, 768 & 255, 1, 1, 0x11, 0]),
  segment(0xc4, new Array<number>(20).fill(0)),
  segment(0xda, [1, 1, 0, 0, 63, 0]),
  Buffer.from(SCAN),
  Buffer.from([0xff, 0xd9]),
]);
const stripped = (photo: Buffer) => Buffer.from(withoutApp1(new Uint8Array(photo)));

test("the code is the address's fragment, in base64url, and anything else is none", () => {
  assert.equal(codeIn("#Synthetic_code-0123456"), "Synthetic_code-0123456");
  for (const fragment of ["", "#", "Synthetic", "#a b", "#a#b", "#<b>", "#%41", "#código", "#a.b"]) {
    assert.equal(codeIn(fragment), null, fragment);
  }
});

test("a photo is drawn with its longer side at most what the tutor takes, and never larger than it came", () => {
  assert.deepEqual(fitting(4032, 3024), { width: MAX_PHOTO_SIDE, height: 768 });
  assert.deepEqual(fitting(3024, 4032), { width: 768, height: MAX_PHOTO_SIDE });
  assert.deepEqual(fitting(1024, 1024), { width: 1024, height: 1024 });
  assert.deepEqual(fitting(800, 600), { width: 800, height: 600 });
  // A sliver keeps a pixel.
  assert.deepEqual(fitting(4000, 3), { width: 1024, height: 1 });
});

test("the JPEG goes without its APP1 segments, Exif and XMP, and the server keeps it; the rest is copied as it is", () => {
  const camera = jpeg(EXIF, ICC, XMP);
  assert.equal(photoProblem(camera), "has_exif");
  const sent = stripped(camera);
  assert.equal(photoProblem(sent), null);
  assert.deepEqual(sent, jpeg(ICC));
  // Fill bytes before a marker are part of the JPEG: the APP1 after them goes with them.
  const filled = jpeg(Buffer.concat([Buffer.from([0xff, 0xff]), EXIF]));
  assert.equal(photoProblem(filled), "has_exif");
  assert.deepEqual(stripped(filled), jpeg());
  // A JPEG with no APP1 is the same bytes; what is no JPEG comes back as it is, for the server to refuse.
  assert.deepEqual(stripped(jpeg()), jpeg());
  for (const other of [Buffer.from("not a photo"), Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0x40, 0x00])]) {
    assert.deepEqual(stripped(other), other);
  }
});

const html = await readFile(new URL("../public/foto.html", import.meta.url), "utf8");
const page = new (testWindow().DOMParser)().parseFromString(html, "text/html");

test("the page's words are the words' Spanish, each named, and every language has them", () => {
  assert.equal(page.documentElement.lang, "es");
  const named = [...page.querySelectorAll<HTMLElement>("[data-i18n]")];
  assert.ok(named.length >= 6);
  for (const element of named) {
    const key = element.dataset.i18n!;
    assert.equal(element.textContent, wordsIn("es", key), key);
    for (const language of Object.keys(LANGUAGES)) assert.notEqual(wordsIn(language, key), "", `${language} ${key}`);
  }
  for (const element of page.querySelectorAll<HTMLElement>("[data-i18n-attr]")) {
    for (const pair of element.dataset.i18nAttr!.split(" ")) {
      const [attribute, key] = pair.split(":");
      assert.equal(element.getAttribute(attribute), wordsIn("es", key), pair);
    }
  }
  // Outside them only Aule's name, the logo's.
  const loose = [...page.body.querySelectorAll("*")]
    .filter((element) => !element.closest("[data-i18n]"))
    .flatMap((element) => [...element.childNodes].filter((node) => node.nodeType === 3).map((node) => node.textContent!.trim()))
    .filter(Boolean);
  assert.deepEqual(loose, []);
  assert.deepEqual([...page.querySelectorAll("[alt]")].map((image) => image.getAttribute("alt")), ["Aule"]);
});

test("the page loads its own files only and runs no script or style of its own markup, as its policy asks", () => {
  for (const element of page.querySelectorAll("[src], [href]")) {
    const address = element.getAttribute("src") ?? element.getAttribute("href")!;
    assert.doesNotMatch(address, /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i, address);
  }
  const scripts = [...page.querySelectorAll("script")];
  assert.deepEqual(scripts.map((script) => [script.type, script.getAttribute("src"), script.textContent]), [["module", "foto.js", ""]]);
  assert.equal(page.querySelectorAll("style, [style]").length, 0);
  // The phone's own camera, its back one, and nothing else of the phone's.
  const camera = page.querySelector<HTMLInputElement>("input[type=file]")!;
  assert.equal(camera.getAttribute("accept"), "image/*");
  assert.equal(camera.getAttribute("capture"), "environment");
  assert.equal(page.querySelectorAll("input, form, iframe, video, audio").length, 1);
});
