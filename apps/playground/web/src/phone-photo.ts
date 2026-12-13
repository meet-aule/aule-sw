// What the phone's page does with a photo before it sends it
// (phone-photo-page.ts): the code it was opened with, and the photo drawn
// again as a JPEG the server keeps (src/capture.ts photoProblem). No function
// here runs as the module loads, so the tests import it as it is.

import { MAX_PHOTO_BYTES, MAX_PHOTO_SIDE, PHOTO_TYPE } from "./contracts/capture.ts";

// A JPEG's markers: the start of its scan, after which only the picture comes,
// and APP1, where a camera writes Exif and XMP (the place, the time, the phone).
const SCAN = 0xda;
const APP1 = 0xe1;
// Each try a little rougher, should a busy page be over the server's megabyte.
const QUALITIES = [0.85, 0.7, 0.55, 0.4];

/** The code in the page's address, `#<code>` (src/server.ts mints it): null for none. */
export function codeIn(fragment: string): string | null {
  return /^#([\w-]+)$/.exec(fragment)?.[1] ?? null;
}

/** A picture's size once its longer side is at most `longest`: never larger than it was. */
export function fitting(width: number, height: number, longest = MAX_PHOTO_SIDE): { width: number; height: number } {
  const scale = Math.min(1, longest / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/**
 * The JPEG without its APP1 segments, which the server refuses. Drawn again
 * on a canvas, a photo leaves the camera's Exif behind, but a browser's own
 * encoder may write one of its own; whatever its segments before the scan
 * hold, the scan itself is copied as it is. Bytes that are no JPEG's come
 * back as they are, for the server to refuse.
 */
export function withoutApp1(jpeg: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> {
  if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8) return jpeg;
  const kept: Uint8Array[] = [jpeg.subarray(0, 2)];
  let at = 2;
  for (;;) {
    let marker = at;
    // Any number of 0xFF may fill the space before a marker.
    while (jpeg[marker] === 0xff && jpeg[marker + 1] === 0xff) marker++;
    if (jpeg[marker] !== 0xff || marker + 4 > jpeg.length) return jpeg;
    const kind = jpeg[marker + 1];
    if (kind === SCAN) break;
    const end = marker + 2 + ((jpeg[marker + 2] << 8) | jpeg[marker + 3]);
    if (end > jpeg.length) return jpeg;
    if (kind !== APP1) kept.push(jpeg.subarray(at, end));
    at = end;
  }
  kept.push(jpeg.subarray(at));
  const result = new Uint8Array(kept.reduce((sum, part) => sum + part.length, 0));
  kept.reduce((offset, part) => {
    result.set(part, offset);
    return offset + part.length;
  }, 0);
  return result;
}

/**
 * The photo in `file`, drawn on `canvas` the right way up and no longer on its
 * longer side than the tutor takes, and that drawing as the JPEG the page
 * sends. Only the pixels cross over from the camera's file. Rejects when the
 * browser cannot read the file as a picture, or no quality brings it within
 * the server's megabyte.
 */
export async function photoFrom(file: Blob, canvas: HTMLCanvasElement): Promise<Uint8Array<ArrayBuffer>> {
  const address = URL.createObjectURL(file);
  try {
    const picture = new Image();
    await new Promise((resolve, reject) => {
      picture.onload = resolve;
      picture.onerror = reject;
      picture.src = address;
    });
    // A browser turns a picture as its Exif says, and gives its size turned
    // (image-orientation: from-image, the default from Safari 13.1, Chrome 81
    // and Firefox 77), drawn on a canvas too.
    const { width, height } = fitting(picture.naturalWidth, picture.naturalHeight);
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("no canvas");
    context.imageSmoothingQuality = "high";
    context.drawImage(picture, 0, 0, width, height);
  } finally {
    URL.revokeObjectURL(address);
  }
  for (const quality of QUALITIES) {
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, PHOTO_TYPE, quality));
    if (!blob) throw new Error("not encoded");
    const jpeg = withoutApp1(new Uint8Array(await blob.arrayBuffer()));
    if (jpeg.length <= MAX_PHOTO_BYTES) return jpeg;
  }
  throw new Error("too large");
}
