// The whiteboard's tab and its tools (web/src/session-tools.ts, FIGMA.md D55, D58), run on the
// session's own markup in a page of happy-dom: what the tab says and does closed, open and
// while the camera shows, each tool pressing the control the page already has, the steps'
// strip showing only while the child goes back over them, and Aule's latest line beside its
// face. test/browser/session-screen.spec.ts runs the same in a browser, with a session.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

import { testWindow } from "./support/dom.ts";
import { setupSessionTools } from "../web/src/session-tools.ts";
import { words } from "../web/src/first-steps.ts";

const html = await readFile(new URL("../public/index.html", import.meta.url), "utf8");
const markup = html.slice(html.indexOf('<section class="screen" data-screen="session"'), html.indexOf('data-screen="session-end"'));

/** The session's screen with the tools wired, and counters for what they press. */
function screen({ language = "es", steps = 1 } = {}) {
  const window = testWindow();
  const { document } = window;
  document.body.innerHTML = `${markup}></section>`;
  const $ = (id: string) => {
    const found = document.getElementById(id);
    assert.ok(found, id);
    return found;
  };
  const pressed: Record<string, number> = {};
  for (const id of ["cam", "upload", "board-expand", "board-print", "end", "cam-cancel"]) {
    $(id).addEventListener("click", () => (pressed[id] = (pressed[id] ?? 0) + 1));
  }
  const state = { language, steps, replayed: 0, closed: 0 };
  const tools = setupSessionTools($, () => state.language, {
    canReplay: () => state.steps > 0,
    replay: () => (state.replayed += 1),
    back: () => (state.closed += 1),
  });
  const tile = (tool: string) => document.querySelector<HTMLButtonElement>(`#tools [data-tool="${tool}"]`)!;
  // What the session's page has done by the time a child opens the tools: the tutor is in, with a
  // camera to show and photos to take, and a drawing on the board with its steps.
  const ready = () => {
    for (const id of ["cam", "upload", "board-controls"]) $(id).hidden = false;
    $("stage").dataset.shows = "drawing";
  };
  // MutationObserver's callbacks run after the script that made the change.
  const settled = () => new Promise((resolve) => setTimeout(resolve, 0));
  return { window, document, $, pressed, state, tools, tile, ready, settled };
}

test("the tab is a disclosure: «Herramientas» opens the tools, «Ocultar» puts them away, and it says which", () => {
  const { $, document } = screen();
  const tab = $("tools-tab"), panel = $("tools"), board = $("whiteboard");
  assert.equal(tab.textContent.trim(), "Herramientas");
  assert.equal(tab.getAttribute("aria-expanded"), "false");
  assert.equal(tab.getAttribute("aria-controls"), "tools");
  assert.equal(panel.hidden, true);
  assert.equal(panel.getAttribute("role"), "group");
  assert.equal(panel.getAttribute("aria-label"), "Herramientas");
  tab.click();
  assert.equal(panel.hidden, false);
  assert.equal(tab.textContent.trim(), "Ocultar");
  assert.equal(tab.getAttribute("aria-expanded"), "true");
  assert.equal(tab.querySelector<HTMLElement>(".icon")?.dataset.icon, "chevron_left");
  // The board under the tools is marked, for the style sheet to take it out of reach.
  assert.equal(board.hasAttribute("data-tools"), true);
  // Regression: the screen gave the open tools the conversation's room, as it does the camera; on a
  // short phone the board grew some 80 px, the tab went from under the finger and a second tap
  // pressed «Subir una foto». Only the camera and the ways to take a photo are marked.
  assert.equal(board.closest(".screen")!.hasAttribute("data-board-panel"), false);
  tab.click();
  assert.equal(panel.hidden, true);
  assert.equal(tab.textContent.trim(), "Herramientas");
  assert.equal(tab.getAttribute("aria-expanded"), "false");
  assert.equal(tab.querySelector<HTMLElement>(".icon")?.dataset.icon, "apps");
  assert.equal(board.hasAttribute("data-tools"), false);
  assert.equal(board.closest(".screen")!.hasAttribute("data-board-panel"), false);
  // Six tiles, in the owner's sketch's order, each a button with its word.
  assert.deepEqual(Array.from(document.querySelectorAll("#tools .board-tool"), (one) => [one.tagName, one.getAttribute("data-tool"), one.textContent.trim()]), [
    ["BUTTON", "camera", "Cámara"], ["BUTTON", "print", "Imprimir"], ["BUTTON", "replay", "Repetir"],
    ["BUTTON", "expand", "Agrandar"], ["BUTTON", "upload", "Subir una foto"], ["BUTTON", "exit", "Salir"],
  ]);
});

test("each tool presses the control the page already has, with the tools away and the keyboard on the tab", () => {
  const { $, document, pressed, state, tile, ready } = screen();
  ready();
  const tab = $("tools-tab"), panel = $("tools");
  // «Terminar» is out of sight: «Salir» is how a session is left, and presses it all the same.
  assert.equal($("end").hidden, true);
  for (const [tool, id] of [["camera", "cam"], ["upload", "upload"], ["expand", "board-expand"], ["print", "board-print"], ["exit", "end"]]) {
    tab.click();
    assert.equal(tile(tool).disabled, false, tool);
    tile(tool).click();
    assert.equal(pressed[id], 1, `${tool} presses #${id}`);
    assert.equal(panel.hidden, true, `${tool} puts the tools away`);
    assert.equal(document.activeElement, tab, `${tool} leaves the keyboard on the tab`);
  }
  // «Repetir» goes back over the board's step in hand.
  tab.click();
  tile("replay").click();
  assert.equal(state.replayed, 1);
  assert.equal(panel.hidden, true);
  // Nothing else was pressed: no tool does two things. And nothing showed «Terminar».
  assert.deepEqual(pressed, { cam: 1, upload: 1, "board-expand": 1, "board-print": 1, end: 1 });
  assert.equal($("end").hidden, true);
});

test("a tool whose control cannot be pressed now cannot be either, and «Salir» always can", () => {
  const { $, pressed, state, tile } = screen({ steps: 0 });
  const tab = $("tools-tab");
  // Before the tutor is ready: no camera, no photo, and a board with nothing on it.
  tab.click();
  for (const tool of ["camera", "upload", "replay", "expand", "print"]) assert.equal(tile(tool).disabled, true, tool);
  assert.equal(tile("exit").disabled, false);
  tile("camera").click();
  assert.deepEqual(pressed, {});
  tab.click();
  // The tutor takes pictures but no uploaded photos; the camera's button is dashed while a picture goes.
  $("cam").hidden = false;
  ($("cam") as HTMLButtonElement).disabled = true;
  tab.click();
  assert.equal(tile("camera").disabled, true);
  tab.click();
  ($("cam") as HTMLButtonElement).disabled = false;
  // A drawing with no step kept cannot be enlarged or printed; steps with the camera on the board, neither enlarged.
  $("stage").dataset.shows = "drawing";
  state.steps = 2;
  tab.click();
  assert.deepEqual(["camera", "upload", "replay", "expand", "print"].map((tool) => tile(tool).disabled), [false, true, false, true, true]);
  tab.click();
  $("board-controls").hidden = false;
  tab.click();
  assert.deepEqual(["replay", "expand", "print"].map((tool) => tile(tool).disabled), [false, false, false]);
});

test("Escape puts the tools away and gives the keyboard back to the tab, unless a dialog over the page has it", () => {
  const { $, window, document, tile, ready } = screen();
  ready();
  const tab = $("tools-tab"), panel = $("tools");
  const escape = () => {
    const event = new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    (document.activeElement ?? document.body).dispatchEvent(event);
    return event;
  };
  // Closed, Escape is nobody's here.
  assert.equal(escape().defaultPrevented, false);
  tab.click();
  tile("replay").focus();
  assert.equal(escape().defaultPrevented, true);
  assert.equal(panel.hidden, true);
  assert.equal(document.activeElement, tab);
  // «¿Terminamos por hoy?» over the open tools: Escape is the dialog's, and the tools stay.
  tab.click();
  $("end-confirm").setAttribute("open", "");
  assert.equal(escape().defaultPrevented, false);
  assert.equal(panel.hidden, false);
});

test("while the camera shows the tab is «Volver», a plain button that turns the camera off, and the board is marked as the camera's", async () => {
  const { $, pressed, ready, settled } = screen();
  ready();
  const tab = $("tools-tab"), panel = $("tools"), stage = $("stage"), board = $("whiteboard");
  assert.equal(board.hasAttribute("data-camera"), false);
  tab.click();
  // The child aims («Cancelar» shows): the tools go, and the tab opens nothing.
  $("cam-cancel").hidden = false;
  stage.dataset.shows = "camera";
  await settled();
  assert.equal(panel.hidden, true);
  // For the style sheet, which draws the board as a plain panel while the camera has it.
  assert.equal(board.hasAttribute("data-camera"), true);
  // And the screen says which panel has the board: a short phone gives the camera the conversation's room.
  assert.equal(board.closest(".screen")!.getAttribute("data-board-panel"), "camera");
  assert.equal(tab.textContent.trim(), "Volver");
  assert.equal(tab.hasAttribute("aria-expanded"), false);
  assert.equal(tab.hasAttribute("aria-controls"), false);
  tab.click();
  assert.equal(panel.hidden, true);
  assert.deepEqual(pressed, { "cam-cancel": 1 });
  // A tutor that takes no pictures has no «Cancelar»: the camera's own switch turns it off.
  $("cam-cancel").hidden = true;
  tab.click();
  assert.deepEqual(pressed, { "cam-cancel": 1, cam: 1 });
  // The camera off: the tab is the tools' again.
  stage.dataset.shows = "drawing";
  await settled();
  assert.equal(tab.textContent.trim(), "Herramientas");
  assert.equal(tab.getAttribute("aria-expanded"), "false");
  assert.equal(tab.getAttribute("aria-controls"), "tools");
  assert.equal(board.hasAttribute("data-camera"), false);
});

test("while the ways to take a photo of the homework show, the tab is «Volver», which closes them, and the board is a plain panel", async () => {
  const { $, pressed, ready, settled, state } = screen();
  ready();
  const tab = $("tools-tab"), panel = $("tools"), stage = $("stage"), board = $("whiteboard");
  tab.click();
  stage.dataset.shows = "choose";
  await settled();
  assert.equal(panel.hidden, true, "the tools go");
  assert.equal(board.hasAttribute("data-camera"), true);
  assert.equal(board.closest(".screen")!.getAttribute("data-board-panel"), "choose");
  assert.equal(tab.textContent.trim(), "Volver");
  assert.equal(tab.hasAttribute("aria-expanded"), false);
  tab.click();
  assert.equal(state.closed, 1, "the tab closes the ways, and presses nothing of the camera's");
  assert.deepEqual(pressed, {});
  assert.equal(panel.hidden, true);
  stage.dataset.shows = "drawing";
  await settled();
  assert.equal(tab.textContent.trim(), "Herramientas");
  assert.equal(board.hasAttribute("data-camera"), false);
  assert.equal(board.closest(".screen")!.hasAttribute("data-board-panel"), false);
});

test("the steps' strip is marked to show only while the child goes back over the board", async () => {
  const { $, settled } = screen();
  const board = $("whiteboard"), live = $("board-live");
  assert.equal(board.hasAttribute("data-review"), false);
  live.hidden = false;
  await settled();
  assert.equal(board.hasAttribute("data-review"), true);
  live.hidden = true;
  await settled();
  assert.equal(board.hasAttribute("data-review"), false);
});

test("Aule's latest line is copied beside its face, kept from a screen reader, and goes with the conversation", async () => {
  const { $, document, settled } = screen();
  const line = $("tutor-line"), card = $("avatar-card"), transcript = $("transcript");
  assert.equal(line.getAttribute("aria-hidden"), "true");
  assert.equal(card.hasAttribute("data-said"), false);
  const say = (who: string, text: string) => {
    const item = document.createElement("li");
    item.dataset.who = who;
    item.lang = "es";
    item.textContent = text;
    transcript.append(item);
    return item;
  };
  const first = say("tutor", "Hola.");
  await settled();
  assert.equal(line.textContent, "Hola.");
  assert.equal(line.lang, "es");
  assert.equal(card.hasAttribute("data-said"), true);
  // A line that grows as it is said, the student's own, which is never copied, and Aule's next.
  first.textContent = "Hola. ¿Empezamos?";
  say("you", "sí");
  await settled();
  assert.equal(line.textContent, "Hola. ¿Empezamos?");
  say("tutor", "Mira la pizarra.");
  await settled();
  assert.equal(line.textContent, "Mira la pizarra.");
  // The session's end empties the conversation (forgetWords): the copy goes with it.
  transcript.replaceChildren();
  await settled();
  assert.equal(line.textContent, "");
  assert.equal(card.hasAttribute("data-said"), false);
});

test("a question written on the board is not copied beside Aule's face, nor is anything from before the student spoke", async () => {
  const { $, document, settled } = screen();
  const line = $("tutor-line"), card = $("avatar-card"), transcript = $("transcript");
  const say = (who: string, text: string, onBoard = false) => {
    const item = document.createElement("li");
    item.dataset.who = who;
    item.textContent = text;
    item.toggleAttribute("data-on-board", onBoard);
    transcript.append(item);
    return item;
  };
  say("tutor", "¿Empezamos los retos?");
  say("you", "sí");
  const question = say("tutor", "¿Cuánto es 2 + 3?", true);
  await settled();
  assert.equal(line.textContent, "", "the student already answered the line before");
  assert.equal(card.hasAttribute("data-said"), false);
  say("you", "cinco");
  await settled();
  assert.equal(line.textContent, "", "nor does it come back as the student answers the board");
  say("tutor", "Gracias.");
  const next = say("tutor", "¿Cuánto es 4 + 4?", true);
  question.toggleAttribute("data-on-board", false);
  await settled();
  assert.equal(line.textContent, "Gracias.");
  // The board goes on to something else: the question is a line like any other.
  next.toggleAttribute("data-on-board", false);
  await settled();
  assert.equal(line.textContent, "¿Cuánto es 4 + 4?");
});

test("the tools are in the session's language, written again as a session shows", () => {
  const { $, document, state, tools } = screen();
  $("tools-tab").click();
  state.language = "en";
  tools.reset();
  assert.equal($("tools").hidden, true, "a session shows with its tools away");
  assert.equal($("tools-tab").textContent.trim(), "Tools");
  assert.equal($("tools-tab").lang, "");
  assert.equal($("tools-tab-label").lang, "en");
  assert.equal($("tools").getAttribute("aria-label"), "Tools");
  assert.equal($("camera-title").textContent, "Take the photo");
  assert.deepEqual(Array.from(document.querySelectorAll("#tools .board-tool-label"), (one) => one.textContent), ["Camera", "Print", "Replay", "Enlarge", "Upload a photo", "Leave"]);
  $("tools-tab").click();
  assert.equal($("tools-tab").textContent.trim(), "Hide");
  // Every word the tools say is one of the student's, in both languages.
  for (const key of ["tools", "tools_hide", "back", "cam_label", "upload_photo", "tool_replay", "tool_expand", "tool_print", "tool_exit", "camera_title"]) {
    for (const language of ["es", "en"]) assert.ok(words(key, language), `${key} in ${language}`);
    assert.notEqual(words(key, "es"), words(key, "en"), key);
  }
});
