// The whiteboard's tab and its tools, and Aule's latest line in its card (FIGMA.md D55, D58).
//
// The tab hangs from the board's frame and says what it does now: «Herramientas» opens six square
// tiles over the board, «Ocultar» puts them away, and while the camera shows it is «Volver», which
// turns the camera off; while the board offers the ways to take a photo of the homework (D59) it is
// «Volver» too, which closes them. A tool does nothing of its own: it presses the control the page
// already has for it (the camera's and the photo's buttons, the board's «Ampliar» and «Imprimir», «Terminar»), so
// each keeps its one way of working, its states and its checks; «Repetir» goes back over the board's
// step in hand, which brings the steps' strip. «Salir» is the one way out of a session: «Terminar»
// itself is out of sight, and still asks before it ends anything. Nothing here reads or keeps what a
// child says: the line beside Aule's face is the tutor's own, copied from the conversation while it
// is there.
import { words } from "./first-steps.ts";

const TOOLS = ["camera", "print", "replay", "expand", "upload", "exit"] as const;
type Tool = (typeof TOOLS)[number];
// The student's words for each tool (words/, `first`).
const LABELS: Record<Tool, string> = {
  camera: "cam_label", upload: "upload_photo", replay: "tool_replay", expand: "tool_expand", print: "tool_print", exit: "tool_exit",
};

interface Controls {
  /** Whether the board has a step to go back over. */
  canReplay: () => boolean;
  /** Shows the board's step in hand again, as a step of its history. */
  replay: () => void;
  /** Closes the ways to take a photo of the homework (homework-photo.ts). */
  back: () => void;
}

export function setupSessionTools($: (id: string) => HTMLElement, language: () => string, { canReplay, replay, back }: Controls) {
  const board = $("whiteboard"), stage = $("stage"), tab = $("tools-tab"), panel = $("tools");
  const card = $("avatar-card"), line = $("tutor-line"), transcript = $("transcript");
  // The page the board is on, and its own observer: a test's page is not the global one.
  const page = board.ownerDocument;
  const Observer = page.defaultView?.MutationObserver ?? MutationObserver;
  const tiles = new Map<Tool, HTMLButtonElement>();
  for (const tile of panel.querySelectorAll<HTMLButtonElement>("[data-tool]")) tiles.set(tile.dataset.tool as Tool, tile);
  const button = (id: string) => $(id) as HTMLButtonElement;
  const aiming = () => stage.dataset.shows === "camera";
  // The ways to take a photo of the homework, on the board as the camera is (frame 3).
  const choosing = () => stage.dataset.shows === "choose";
  // The board shows a panel of its own: the tab says «Volver», and the tools stay away.
  const away = () => aiming() || choosing();
  const pressable = (id: string) => !button(id).hidden && !button(id).disabled;

  // What each tool presses, and whether it can be pressed now: the page's own control says.
  const can: Record<Tool, () => boolean> = {
    camera: () => pressable("cam"),
    upload: () => pressable("upload"),
    replay: canReplay,
    // The board enlarges a drawing, and prints the steps it has (board-focus.ts, board-print.ts).
    expand: () => stage.dataset.shows === "drawing" && !$("board-controls").hidden,
    print: () => !$("board-controls").hidden,
    exit: () => true,
  };
  const press: Record<Tool, () => void> = {
    camera: () => button("cam").click(),
    upload: () => button("upload").click(),
    replay,
    expand: () => button("board-expand").click(),
    print: () => button("board-print").click(),
    exit: () => button("end").click(),
  };

  function say(element: HTMLElement, key: string) {
    const spoken = language();
    const text = words(key, spoken);
    if (element.textContent !== text) element.textContent = text;
    element.lang = spoken;
  }

  /** The tab's words, icon and state for what it does now, and each tool's words and whether it can be pressed. */
  function show() {
    const open = !panel.hidden;
    say($("tools-tab-label"), away() ? "back" : open ? "tools_hide" : "tools");
    const icon = tab.querySelector<HTMLElement>(".icon");
    if (icon) icon.dataset.icon = away() || open ? "chevron_left" : "apps";
    // While the camera or the ways to take a photo show the tab opens nothing: it is a plain button, and
    // says so to a screen reader.
    if (away()) {
      tab.removeAttribute("aria-expanded");
      tab.removeAttribute("aria-controls");
    } else {
      tab.setAttribute("aria-expanded", String(open));
      tab.setAttribute("aria-controls", panel.id);
    }
    board.toggleAttribute("data-tools", open);
    // While the camera or the ways to take a photo show the board is a plain panel, with no frame drawn
    // around it (the style sheet's).
    board.toggleAttribute("data-camera", away());
    // The camera and the ways to take a photo have the conversation's spare room on one column (the
    // style sheet's), marked here by name for browsers without :has(). Not the tools: a board that
    // grew as they opened took the tab from under the finger, and a second tap fell on a tile.
    const screen = board.closest(".screen");
    if (away()) screen?.setAttribute("data-board-panel", aiming() ? "camera" : "choose");
    else screen?.removeAttribute("data-board-panel");
    say($("camera-title"), "camera_title");
    panel.setAttribute("aria-label", words("tools", language()));
    panel.lang = language();
    for (const [tool, tile] of tiles) {
      const label = tile.querySelector<HTMLElement>(".board-tool-label");
      if (label) say(label, LABELS[tool]);
      tile.disabled = !can[tool]();
    }
  }

  function open() {
    if (away()) return;
    panel.hidden = false;
    show();
  }

  /** Puts the tools away; with `focus`, the keyboard's place goes to the tab, which is where they came from. */
  function close({ focus = false } = {}) {
    const was = !panel.hidden;
    const inside = panel.contains(page.activeElement);
    panel.hidden = true;
    show();
    if (was && (focus || inside)) tab.focus({ preventScroll: true });
  }

  tab.addEventListener("click", () => {
    if (choosing()) return back();
    // «Volver»: «Cancelar» while the child aims, else the camera's own switch (a tutor that takes no pictures).
    if (aiming()) return (button("cam-cancel").hidden ? button("cam") : button("cam-cancel")).click();
    if (panel.hidden) open();
    else close();
  });

  panel.addEventListener("click", (event) => {
    const tile = (event.target as Element | null)?.closest<HTMLButtonElement>("[data-tool]");
    const tool = tile?.dataset.tool as Tool | undefined;
    if (!tile || tile.disabled || !tool || !TOOLS.includes(tool)) return;
    // The tools go first, with the keyboard's place on the tab: what the tool opens takes it from there
    // (the camera's line, a dialog), and gives it back to the tab when it closes.
    close({ focus: true });
    press[tool]();
  });

  // Escape puts the tools away, unless a dialog over the page has it (the board enlarged, «¿Terminamos por hoy?»).
  page.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || panel.hidden || page.querySelector("dialog[open]")) return;
    event.preventDefault();
    close({ focus: true });
  });

  // The camera or the ways to take a photo take the board: the tools go, and the tab is «Volver»
  // until they close. One that closed with the keyboard's place on one of its buttons leaves it on
  // the tab, not on nothing; a new drawing alone moves no one's place.
  new Observer((records) => {
    if (away()) panel.hidden = true;
    show();
    const left = records.some((record) => record.oldValue === "camera" || record.oldValue === "choose");
    if (left && !away() && page.activeElement === page.body && page.documentElement.dataset.screen === "session") {
      tab.focus({ preventScroll: true });
    }
  }).observe(stage, { attributes: true, attributeFilter: ["data-shows"], attributeOldValue: true });

  // The steps' strip shows while the child goes back over them: «Volver al directo» is there only then.
  const live = $("board-live");
  const review = () => board.toggleAttribute("data-review", !live.hidden);
  new Observer(review).observe(live, { attributes: true, attributeFilter: ["hidden"] });
  review();

  // Aule's latest line, beside its face on one column. The conversation is where it is read aloud.
  // A question written on the board (app.ts writeOnce, D80) is not written here too: what Aule said
  // just before it stays, but nothing from before the student last spoke.
  const latest = () => {
    let said: HTMLElement | undefined, onBoard = false;
    for (const one of [...transcript.querySelectorAll<HTMLElement>("li[data-who]")].reverse()) {
      if (one.hidden) continue;
      if (one.dataset.who !== "tutor") {
        if (onBoard) break;
      } else if (one.hasAttribute("data-on-board")) onBoard = true;
      else {
        said = one;
        break;
      }
    }
    const text = said?.textContent?.trim() ?? "";
    if (line.textContent !== text) line.textContent = text;
    if (said?.lang) line.lang = said.lang;
    card.toggleAttribute("data-said", text !== "");
  };
  new Observer(latest).observe(transcript, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["hidden", "data-on-board"] });
  latest();

  show();
  return {
    /** As a session shows: the tools away, and every word in its language. */
    reset() {
      panel.hidden = true;
      show();
    },
    open,
    close,
  };
}
