import { wordsIn } from "./i18n.ts";

// Move the mounted surface with its event handlers and current exercise. The
// dialog supplies the keyboard focus boundary and native Escape/back behavior.
export function setupBoardFocus($: (id: string) => HTMLElement, language: () => string) {
  const dialog = $("board-focus") as HTMLDialogElement, stage = $("stage"), controls = $("board-controls");
  const toggle = $("board-expand");
  function label(open: boolean) {
    const text = wordsIn(language(), open ? "session.board_shrink" : "session.board_expand");
    toggle.setAttribute("aria-expanded", String(open));
    toggle.setAttribute("aria-label", text);
    toggle.title = text;
  }
  function restore() {
    if (!dialog.contains(stage)) return;
    dialog.before(stage, controls);
    label(false);
    if (!controls.hidden && stage.dataset.shows === "drawing") toggle.focus({ preventScroll: true });
  }
  function close() {
    if (dialog.open) dialog.close();
    restore();
  }
  toggle.addEventListener("click", () => {
    if (dialog.open) return close();
    if (stage.dataset.shows !== "drawing") return;
    dialog.append(stage, controls);
    try {
      dialog.showModal();
    } catch {
      restore();
      return;
    }
    label(true);
    toggle.focus({ preventScroll: true });
  });
  dialog.addEventListener("close", () => { if (!dialog.open) restore(); });
  new MutationObserver(() => {
    if (dialog.open && (stage.dataset.shows !== "drawing" || controls.hidden)) close();
  }).observe(stage, { attributes: true, attributeFilter: ["data-shows"] });
  return { close };
}
