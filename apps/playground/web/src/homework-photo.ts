// A photo of the homework on the session's screen, read into a sheet the student accepts (FIGMA.md D59:
// the owner's sketch, frames 3, 5, 6, 7 and 8; contracts/homework).
//
// «Cámara» among the tools opens the chooser on the board (frame 3): this device's camera on the left
// and, on the right, a code the family's phone scans to take the photo with its own camera. Whichever
// gives the photo, the screen shows it beside the sheet the tutor reads from it (frames 5 and 6):
// «Aule está dibujando…» until the sheet comes, then the sheet, with «Volver a tomar foto» under the
// photo and «Aprobar contenido» under the sheet. Approved, the sheet stays with the session: the board
// is big with the sheet as a tile in its corner, and a tap on the tile swaps them (frames 7 and 8).
// When Aule draws something new the board comes back big.
//
// What the screen sends the tutor is the photo, as any photo the student chooses (contracts/photo),
// and requests that name a photo or a reading by its number: never a word of the homework. What the
// tutor tells is checked against the contract before anything of it is drawn, and the sheet is drawn
// as text: no field of it ever becomes markup. Nothing is kept in the browser.

import type { HomeworkRequest, HomeworkState, PhotoSource, Sheet, SheetItem } from "./contracts/homework.ts";
import { stateFrom } from "./contracts/homework.ts";
import type { CaptureCode } from "./contracts/capture.ts";
import { SETTLE_MS } from "./ai-report.ts";
import { qrPath } from "./qr.ts";
import { runs } from "./visuals/design.ts";

/** The longest side of a photo the tutor takes (contracts/photo). */
export const PHOTO_SIDE = 1024;
// How long the screen waits for the sheet after the tutor says it is reading: its own limit, 20 s, and
// the time its answer takes to arrive.
const READ_MS = 30_000;
// The tutor reads for at most 20 s and has 5 s to deliver the sheet. Ask once for a missed
// result, without sending another copy of the photo or extending the deadline.
const SYNC_MS = 25_000;
// How often the screen asks whether the phone's photo is in, and how long before a code ends it asks
// for the next.
const TAKE_MS = 2_000;
const RENEW_BEFORE_S = 20;

type View = "closed" | "choosing" | "reading" | "proposed";

/** The session's room, as the photo needs it: what app.ts gives while a session is joined. */
export interface HomeworkRoom {
  /** Sends the photo to the tutor (contracts/photo); resolves to its stream's id. */
  sendPhoto(canvas: HTMLCanvasElement): Promise<string>;
  /** Asks the tutor (the RPC `homework`); resolves to its answer as it came. */
  ask(request: HomeworkRequest): Promise<string>;
}

export interface HomeworkPage {
  $: (id: string) => HTMLElement;
  /** The words of `key` in the session's language (first-steps.js `words`). */
  say: (key: string) => string;
  language: () => string;
  /** A line over the board that passes (app.ts showPassingMessage). */
  passing: (key: string) => void;
  /** The session the screen is in, for the phone's code; null when it has none of a family's. */
  session: () => string | null;
  /** Turns on this device's camera on the board (app.ts aimCamera, frame 4). */
  aim: () => void;
  /** The stage says what it shows (app.ts showStage): the chooser covers the board. */
  staged: () => void;
  /** A line in the conversation that the student showed their homework. */
  shown: () => void;
  fetch: typeof fetch;
  /** A photo upright, as its camera took it (app.ts decodePhoto). */
  decode: (picture: Blob) => Promise<ImageBitmap>;
}

/** A canvas of `source` no larger than PHOTO_SIDE a side: what is sent and what is previewed. */
export function photoCanvas(document: Document, source: CanvasImageSource, width: number, height: number) {
  const scale = Math.min(1, PHOTO_SIDE / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const drawing = canvas.getContext("2d");
  if (!drawing) throw new Error("Canvas unavailable");
  drawing.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/**
 * Writes `sheet` into `into` as the screen's own elements, every string of it as text: its heading,
 * each exercise with its label, a stacked fraction where the board stacks one (visuals/design.ts
 * runs), «¿Dice esto?» beside an exercise that may have been read wrong, and a quiet line where one
 * could not be read.
 */
export function drawSheet(into: HTMLElement, sheet: Sheet, say: (key: string) => string, language?: string) {
  const document = into.ownerDocument;
  const element = (tag: string, className?: string, text?: string) => {
    const made = document.createElement(tag);
    if (className) made.className = className;
    if (text !== undefined) made.textContent = text;
    return made;
  };
  // The screen's own words, in the session's language; the homework's are the photo's.
  const own = (tag: string, className: string, key: string) => {
    const made = element(tag, className, say(key));
    if (language) made.lang = language;
    return made;
  };
  const parts: HTMLElement[] = [];
  if (sheet.title) parts.push(element("h3", "homework-title", sheet.title));
  const list = element("ol", "homework-items");
  for (const item of sheet.items) list.append(exercise(item));
  parts.push(list);
  if (sheet.more) parts.push(own("p", "homework-more", "homework_more"));
  into.replaceChildren(...parts);

  function exercise(item: SheetItem) {
    const row = element("li", "homework-item");
    row.dataset.read = item.read;
    row.append(element("span", "homework-label", item.label));
    if (item.read === "illegible") {
      row.append(own("span", "homework-illegible", "homework_illegible"));
      return row;
    }
    const text = element("span", "homework-text");
    for (const run of runs(item.text)) {
      if ("text" in run) text.append(document.createTextNode(run.text));
      else {
        const fraction = element("span", "homework-fraction");
        fraction.append(element("span", "homework-num", run.num), element("span", "homework-den", run.den));
        // A screen reader hears the fraction as written: a name needs a role that takes one.
        fraction.setAttribute("role", "img");
        fraction.setAttribute("aria-label", `${run.num}/${run.den}`);
        text.append(fraction);
      }
    }
    row.append(text);
    if (item.expression) row.append(element("span", "homework-answer"));
    if (item.read === "unsure") row.append(own("small", "homework-unsure", "homework_unsure"));
    return row;
  }
}

export function setupHomeworkPhoto(page: HomeworkPage) {
  const { $ } = page;
  const document = $("homework-review").ownerDocument;
  let room: HomeworkRoom | null = null;
  let view: View = "closed";
  // Bumped whenever what the screen waits for is given up: a late answer then changes nothing.
  let generation = 0;
  let revision: number | null = null;
  let proposed: Sheet | null = null;
  let accepted: Sheet | null = null;
  let homeworkBig = false;
  // «Aprobar contenido» is on its way to the tutor: the photo is not taken again under it.
  let approving = false;
  // When the chooser showed: its ways take no press for a moment (D20).
  let chosenAt = 0;
  let readTimer: ReturnType<typeof setTimeout> | undefined;
  let syncTimer: ReturnType<typeof setTimeout> | undefined;
  let syncing = false;
  let restoring = false;
  // The text stream can beat the RPC that identifies this reading. Only while waiting for
  // that number, keep one checked result per revision (the contract bounds them).
  let early: Map<number, HomeworkState> | null = null;
  // The phone's code: asked for as the chooser opens, and ended as it closes.
  let phone = 0;
  let phoneTimer: ReturnType<typeof setTimeout> | undefined;
  let phoneCode = false;

  const button = (id: string) => $(id) as HTMLButtonElement;

  // As with board-focus.ts, move the actual surface into the dialog. There is only
  // one copy of the preview to forget, even if the tutor replies while it is open.
  const photo = $("homework-photo") as HTMLCanvasElement;
  const expand = button("homework-expand");
  const dialog = $("homework-focus") as HTMLDialogElement;
  expand.hidden = typeof dialog.showModal !== "function";
  function restorePhoto() {
    if (!dialog.open && dialog.contains(photo)) expand.before(photo);
  }
  function closePhoto() {
    if (dialog.open) dialog.close();
    restorePhoto();
  }
  expand.addEventListener("click", () => {
    if (dialog.open || (view !== "reading" && view !== "proposed") || !photo.width) return;
    dialog.prepend(photo);
    try {
      dialog.showModal();
      $("homework-close").focus({ preventScroll: true });
    } catch {
      closePhoto();
    }
  });
  $("homework-close").addEventListener("click", closePhoto);
  dialog.addEventListener("close", restorePhoto);

  function draw() {
    const document = $("whiteboard").ownerDocument;
    // Where the keyboard is now: if what had it goes out of sight, it moves to what took its place.
    const active = document.activeElement as HTMLElement | null;
    const review = view === "reading" || view === "proposed";
    if (view !== "proposed") approving = false;
    if (view !== "reading") {
      clearTimeout(readTimer);
      clearTimeout(syncTimer);
      early = null;
      syncing = false;
    }
    // The approved sheet has its own copy. Neither an approved nor a discarded photo stays
    // in a hidden canvas, and a new reading starts at the top of an empty panel.
    if (!review && !$("homework-review").hidden) {
      closePhoto();
      $("homework-sheet").replaceChildren();
      photo.width = photo.height = 0;
    }
    $("photo-choose").hidden = view !== "choosing";
    $("homework-review").hidden = !review;
    // The session's screen gives the two boards its board's place (the style sheet's).
    $("session-body").closest(".screen")?.toggleAttribute("data-homework-review", review);
    // What the page has to say floats over whichever board shows: the boards hide the whiteboard.
    const notice = $("session-body").querySelector<HTMLElement>(".session-notice");
    const home = review ? $("homework-review") : $("whiteboard");
    if (notice && notice.parentElement !== home) home.prepend(notice);
    $("homework-reading").hidden = view !== "reading";
    $("homework-sheet").hidden = view !== "proposed";
    button("homework-approve").disabled = view !== "proposed" || approving;
    button("homework-retake").disabled = approving;
    // Frames 7 and 8: an approved sheet is a tile in the board's corner, or the board's own page. On
    // a phone the tile hangs from the frame as a second tab, so it covers nothing (the style sheet's).
    const tile = Boolean(accepted) && view === "closed";
    $("board-swap").hidden = !tile;
    $("whiteboard").toggleAttribute("data-swap", tile);
    $("homework-big").hidden = !(tile && homeworkBig);
    $("whiteboard").toggleAttribute("data-sheet", tile && homeworkBig);
    const swapIcon = $("board-swap").querySelector<HTMLElement>(".icon");
    if (swapIcon) swapIcon.dataset.icon = homeworkBig ? "school" : "assignment";
    for (const [id, key] of [
      ["board-swap-label", homeworkBig ? "homework_tab_board" : "homework_tab_sheet"],
      ["photo-here-label", "cam_label"], ["photo-phone-label", "photo_phone"], ["homework-reading", "homework_reading"],
      ["homework-retake-label", "homework_retake"], ["homework-approve-label", "homework_approve"],
      ["homework-close", "homework_close"],
    ] as const) {
      // Written only when it changes: a live region is not read out again for the same words.
      const words = page.say(key);
      if ($(id).textContent !== words) $(id).textContent = words;
      $(id).lang = page.language();
    }
    photo.setAttribute("aria-label", page.say("homework_photo"));
    dialog.setAttribute("aria-label", page.say("homework_photo"));
    expand.title = page.say("homework_expand");
    expand.setAttribute("aria-label", expand.title);
    photo.lang = dialog.lang = expand.lang = page.language();
    page.staged();
    if (document.documentElement.dataset.screen === "session" && (!active || active === document.body || !active.getClientRects().length)) {
      const next = view === "reading" ? "homework-reading" : view === "proposed" ? "homework-approve"
        : view === "choosing" ? "photo-here" : accepted ? "board-swap" : "tools-tab";
      $(next).focus({ preventScroll: true });
    }
  }

  // ---- The phone: a code to scan, and the photo it sends --------------------------------------

  async function capture(path: string) {
    const session = page.session();
    if (!session) return null;
    return page.fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ session_id: session }) });
  }

  async function decodedPhoto(file: Blob) {
    const picture = await page.decode(file);
    try {
      return photoCanvas(document, picture, picture.width, picture.height);
    } finally {
      picture.close();
    }
  }

  /** Asks for a code and draws it, then asks for the photo until one comes or the chooser closes. */
  async function phoneOpen(mine: number) {
    clearTimeout(phoneTimer);
    $("photo-phone").hidden = true;
    let answer: CaptureCode;
    try {
      const response = await capture("api/capture");
      if (!response?.ok) return;
      answer = await response.json() as CaptureCode;
    } catch {
      return;
    }
    if (mine !== phone || view !== "choosing" || typeof answer?.url !== "string") return;
    let drawn;
    try {
      drawn = qrPath(answer.url);
    } catch {
      return;
    }
    phoneCode = true;
    const svg = $("photo-qr");
    svg.setAttribute("viewBox", `0 0 ${drawn.size} ${drawn.size}`);
    $("photo-qr-path").setAttribute("d", drawn.d);
    $("photo-phone").hidden = false;
    const renew = Math.max(30, (Number(answer.expires_in) || 300) - RENEW_BEFORE_S) * 1000;
    const started = Date.now();
    const take = async () => {
      if (mine !== phone || view !== "choosing") return;
      if (Date.now() - started > renew) return phoneOpen(mine);
      let response;
      try {
        response = await capture("api/capture/take");
      } catch {
        response = null;
      }
      if (mine !== phone || view !== "choosing") return;
      // Ended (expired, spent, the server restarted): a new code, drawn in its place.
      if (response?.status === 410) return phoneOpen(mine);
      if (response?.status === 200) {
        let canvas;
        try {
          canvas = await decodedPhoto(await response.blob());
        } catch {
          if (mine !== phone || view !== "choosing") return;
          page.passing("homework_unseen");
          phoneTimer = setTimeout(take, TAKE_MS);
          return;
        }
        if (mine !== phone || view !== "choosing") return;
        phoneClose();
        return read(canvas, "phone");
      }
      phoneTimer = setTimeout(take, TAKE_MS);
    };
    phoneTimer = setTimeout(take, TAKE_MS);
  }

  /** Stops asking for the phone's photo and ends its code. */
  function phoneClose() {
    phone += 1;
    clearTimeout(phoneTimer);
    $("photo-phone").hidden = true;
    $("photo-qr-path").removeAttribute("d");
    if (phoneCode) capture("api/capture/revoke")?.catch(() => undefined);
    phoneCode = false;
  }

  // ---- Reading ---------------------------------------------------------------------------------

  function preview(canvas: HTMLCanvasElement) {
    photo.width = canvas.width;
    photo.height = canvas.height;
    photo.getContext("2d")?.drawImage(canvas, 0, 0);
  }

  function deadline(mine: number) {
    clearTimeout(readTimer);
    readTimer = setTimeout(() => {
      if (mine === generation) failed("unavailable");
    }, READ_MS);
  }

  async function read(canvas: HTMLCanvasElement, source: PhotoSource) {
    const asking = room;
    if (!asking) return;
    const mine = ++generation;
    view = "reading";
    revision = null;
    proposed = null;
    preview(canvas);
    draw();
    // Bound the byte stream as well as the reading.
    deadline(mine);
    try {
      const stream = await asking.sendPhoto(canvas);
      if (mine !== generation) return;
      early = new Map();
      const answer = stateFrom(await asking.ask({ action: "read", stream, source }));
      if (mine !== generation) {
        // The student went back for another photo before this reading had its number, so «Volver a
        // tomar foto» could not name it. The tutor is told now: it would go on reading a photo no
        // one waits for, and answer the next one that it is busy.
        if (answer?.state === "reading" && room === asking) asking.ask({ action: "retake", revision: answer.revision }).catch(() => undefined);
        return;
      }
      page.shown();
      if (answer?.state === "reading") {
        revision = answer.revision;
        const result = early.get(revision);
        early = null;
        if (result) return receive(result);
        syncTimer = setTimeout(syncReading, SYNC_MS);
        deadline(mine);
        return;
      }
      failed(answer?.state === "failed" ? answer.reason : "unavailable");
    } catch {
      if (mine === generation) failed("unavailable");
    }
  }

  /** What the tutor said came of a reading, in a line over the board; then the board or the chooser. */
  function failed(reason: string) {
    generation += 1;
    revision = null;
    proposed = null;
    // A page with no homework on it, or none that could be read: another photo. Set aside by a gate,
    // the tutor said its own line, and the screen goes back to the board.
    if (reason === "unreadable" || reason === "no_homework") {
      page.passing("homework_unread");
      return choose();
    }
    if (reason !== "declined") page.passing("homework_unseen");
    view = "closed";
    draw();
  }

  /** Frame 3: the chooser, with a new code for the phone. */
  function choose() {
    generation += 1;
    view = "choosing";
    chosenAt = Date.now();
    draw();
    phoneOpen(phone);
  }

  // A stream can finish a reading. Only a direct answer can confirm an approval.
  function receive(state: HomeworkState) {
    if (state.state !== "proposed" && state.state !== "failed" && state.state !== "discarded") return;
    if (state.revision === undefined) return;
    if (early) {
      early.set(state.revision, state);
      return;
    }
    if (state.revision !== revision) return;
    if (state.state === "proposed" && view === "reading") {
      proposed = state.sheet;
      drawSheet($("homework-sheet"), state.sheet, page.say, page.language());
      view = "proposed";
      draw();
    } else if (state.state === "failed") failed(state.reason);
    else if (state.state === "discarded") {
      generation += 1;
      revision = null;
      proposed = null;
      view = "closed";
      draw();
    }
  }

  async function sync(asking: HomeworkRoom) {
    try {
      return stateFrom(await asking.ask({ action: "sync" }));
    } catch {
      return null;
    }
  }

  async function syncReading() {
    if (!room || view !== "reading" || revision === null || syncing) return;
    const mine = generation;
    syncing = true;
    const state = await sync(room);
    if (mine !== generation) return;
    syncing = false;
    if (view === "reading" && state) receive(state);
  }

  function accept(sheet: Sheet) {
    accepted = sheet;
    drawSheet($("homework-big"), sheet, page.say, page.language());
    homeworkBig = false;
    revision = null;
    proposed = null;
    view = "closed";
    draw();
  }

  // A resumed room announces the tutor's capabilities asynchronously, sometimes repeatedly.
  // Only restore a sheet already approved in that room. The photo is never recovered.
  async function ready() {
    if (!room || !restoring) return;
    restoring = false;
    if (view !== "closed" || accepted) return;
    const mine = generation;
    const state = await sync(room);
    if (mine === generation && view === "closed" && state?.state === "approved" && state.sheet) accept(state.sheet);
  }

  async function approve() {
    const asking = room;
    const sheet = proposed;
    if (!asking || view !== "proposed" || revision === null || !sheet) return;
    const mine = ++generation;
    // Neither tab takes a press while the tutor answers: a photo taken again then left the tutor
    // with an approved sheet and the screen with none.
    approving = true;
    draw();
    let answer: HomeworkState | null;
    try {
      answer = stateFrom(await asking.ask({ action: "approve", revision }));
    } catch {
      if (mine !== generation) return;
      // The tutor may already have accepted it. Never submit the same work again.
      answer = await sync(asking);
    }
    if (mine !== generation) return;
    approving = false;
    if (answer?.state !== "approved" || answer.revision !== sheet.revision) {
      return failed(answer?.state === "failed" ? answer.reason : "unavailable");
    }
    accept(sheet);
  }

  function retake() {
    if (approving) return;
    const asking = room;
    if (asking && revision !== null && (view === "reading" || view === "proposed")) {
      asking.ask({ action: "retake", revision }).catch(() => undefined);
    }
    revision = null;
    proposed = null;
    choose();
  }

  $("photo-here").addEventListener("click", () => {
    // The chooser's own camera stands where «Cámara» was among the tools: the second tap of a double
    // tap there must not skip the chooser, so it takes no press for a moment after it shows (D20).
    if (view !== "choosing" || Math.abs(Date.now() - chosenAt) < SETTLE_MS) return;
    phoneClose();
    view = "closed";
    draw();
    page.aim();
  });
  $("homework-retake").addEventListener("click", retake);
  $("homework-approve").addEventListener("click", () => {
    approve();
  });
  $("board-swap").addEventListener("click", () => {
    homeworkBig = !homeworkBig;
    draw();
  });

  draw();
  return {
    /** Attach the room while a session is joined. reset() releases it on exit. */
    connect(joined: HomeworkRoom, resumed = false) {
      room = joined;
      restoring = resumed;
    },
    ready,
    syncReading,
    /** «Cámara» among the tools, with a tutor that reads homework: frame 3. */
    open() {
      if (!room || view === "reading" || view === "proposed") return;
      choose();
    },
    /** «Volver» on the board's tab while the chooser shows. */
    close() {
      if (view !== "choosing") return;
      phoneClose();
      view = "closed";
      draw();
    },
    choosing: () => view === "choosing",
    /** «Listo» on this device's camera: the frame it sees. */
    fromCamera(canvas: HTMLCanvasElement) {
      return read(canvas, "camera");
    },
    /** «Subir una foto»: a photo the student chose. */
    async fromFile(file: Blob) {
      const joined = room;
      if (!joined || view !== "closed") return;
      // Decoding can finish in a different session, or after another photo was chosen.
      const mine = ++generation;
      let canvas;
      try {
        canvas = await decodedPhoto(file);
      } catch {
        if (joined === room && mine === generation) page.passing("homework_unseen");
        return;
      }
      if (joined !== room || mine !== generation) return;
      return read(canvas, "file");
    },
    told(text: unknown) {
      const state = stateFrom(text);
      if (state) receive(state);
    },
    /** Aule drew something new: the board comes back big. */
    painted() {
      if (!homeworkBig) return;
      homeworkBig = false;
      draw();
    },
    /**
     * Whether the photo's panels cover the board, as the camera does: the tutor is then told the board
     * is not in sight (board.ts visible). Not with the sheet big in its place, which a new drawing
     * takes back (`painted`).
     */
    covering: () => view === "reading" || view === "proposed" || view === "choosing",
    /** As a session ends or shows: nothing of the last one's photo or sheet stays. */
    reset() {
      phoneClose();
      generation += 1;
      restoring = false;
      room = null;
      view = "closed";
      revision = null;
      proposed = null;
      accepted = null;
      homeworkBig = false;
      $("homework-big").replaceChildren();
      draw();
    },
  };
}
