import { wordsIn } from "./i18n.ts";

// On one column, put the same board by the microphone while the student reads the chat.
// Only its handle takes a drag. The work itself can scroll, take an answer or move a ruler.
export function setupBoardDock($: (id: string) => HTMLElement, language: () => string) {
  const board = $("whiteboard"), handle = $("board-handle"), drawing = $("board-drawing");
  const screen = board.closest<HTMLElement>(".screen")!, work = board.querySelector<HTMLElement>(".work")!;
  const single = matchMedia("(max-width: 900px) and (min-height: 640px), (max-width: 559px)");
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  let mini = false, pageTop = 0, drawingTop = 0;
  let drag: { id: number; x: number; y: number; limit: number } | undefined;
  let moved = false;
  let settling: Animation | undefined;

  function label() {
    const lang = language();
    handle.lang = $("board-gesture").lang = lang;
    const text = wordsIn(lang, mini ? "session.board_restore" : "session.board_minimize");
    handle.title = text;
    handle.setAttribute("aria-label", text);
    handle.setAttribute("aria-expanded", String(!mini));
    $("board-handle-label").textContent = mini ? text : "";
    $("board-gesture").textContent = wordsIn(lang, "session.board_gesture");
  }

  function cancel() {
    drag = undefined;
    screen.removeAttribute("data-board-pulling");
    board.style.removeProperty("transform");
    settling?.cancel();
    settling = undefined;
  }

  function setMini(next: boolean, animate = false) {
    // Anchor the motion to the bottom edge under the finger. A full-size board
    // starting at the thumbnail's top would sweep across the microphone.
    const returning = mini && !next;
    const from = animate && !reduce.matches ? handle.getBoundingClientRect() : null;
    cancel();
    if (mini !== next) {
      if (next) {
        pageTop = work.scrollTop;
        drawingTop = drawing.scrollTop;
      }
      mini = next;
      screen.toggleAttribute("data-board-mini", mini);
      $("tools-tab-label").classList.toggle("sr-only", mini);
      work.inert = mini;
      if (!mini) {
        work.scrollTop = pageTop;
        drawing.scrollTop = drawingTop;
      }
      label();
    }
    if (from !== null) {
      if (!mini) screen.toggleAttribute("data-board-pulling", true);
      const to = handle.getBoundingClientRect();
      const distance = from.bottom - to.bottom;
      const scale = mini ? 1 : returning ? 0.7 : from.width / to.width;
      settling = board.animate([{ transform: `translateY(${distance}px) scale(${scale})` }, { transform: "none" }],
        { duration: 180, easing: "ease-out" });
      settling.onfinish = () => screen.removeAttribute("data-board-pulling");
    }
  }

  handle.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || !event.isPrimary) return;
    moved = false;
    cancel();
    const limit = screen.querySelector(".talking")!.getBoundingClientRect().height;
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, limit };
    handle.setPointerCapture(event.pointerId);
  });
  handle.addEventListener("pointermove", (event) => {
    if (event.pointerId !== drag?.id) return;
    const dy = event.clientY - drag.y;
    if (!moved && Math.hypot(event.clientX - drag.x, dy) < 8) return;
    moved = true;
    const offset = Math.min(drag.limit, Math.max(0, mini ? -dy : dy));
    // Reveal the chat behind the board once. Only the transform changes per frame.
    if (!mini && offset > 0) screen.toggleAttribute("data-board-pulling", true);
    const scale = mini || reduce.matches ? 1 : 1 - 0.4 * offset / Math.max(1, drag.limit);
    board.style.transform = `translateY(${mini ? -offset : offset}px) scale(${scale})`;
  });
  handle.addEventListener("pointerup", (event) => {
    if (event.pointerId !== drag?.id) return;
    const dy = event.clientY - drag.y;
    const commit = (mini ? -dy : dy) >= 40 && Math.abs(dy) > Math.abs(event.clientX - drag.x);
    if (moved && (mini || screen.hasAttribute("data-board-pulling"))) setMini(commit ? !mini : mini, true);
    else cancel();
  });
  function interrupted(event: PointerEvent) {
    if (event.pointerId === drag?.id) cancel();
  }
  handle.addEventListener("lostpointercapture", interrupted);
  handle.addEventListener("pointercancel", interrupted);
  handle.addEventListener("click", (event) => {
    // A pointer may send a click after a drag, including one that snapped back.
    // A tap puts the next target in place immediately. Sliding it across the text
    // box let a second tap land in that box while the button was still moving.
    if (!moved || !event.detail) setMini(!mini);
  });
  handle.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    setMini(event.key === "ArrowDown");
  });

  // Give the board back to the tools, camera or homework. The homework switch uses
  // this same corner. In two columns the conversation already has its own space.
  function sync() {
    const available = single.matches && !board.matches("[data-tools], [data-camera], [data-swap]") &&
      !screen.hasAttribute("data-homework-review");
    if (!available) setMini(false);
    if (!available && handle === document.activeElement) $("tools-tab").focus({ preventScroll: true });
    handle.hidden = !available;
  }
  single.addEventListener("change", sync);
  const observer = new MutationObserver(sync);
  observer.observe(board, { attributes: true, attributeFilter: ["data-tools", "data-camera", "data-swap"] });
  observer.observe(screen, { attributes: true, attributeFilter: ["data-homework-review"] });
  return {
    reset() {
      setMini(false);
      label();
      sync();
    },
    reveal() {
      pageTop = drawingTop = 0;
      setMini(false);
    },
  };
}
