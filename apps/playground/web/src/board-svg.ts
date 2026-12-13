// The board's drawing primitives moved to the design system, visuals/design.ts;
// this module keeps the names that the page and the tests import from here, and
// what a handle on the drawing needs for a finger to drag it.
export { escape, fitted, FONT, GLYPH, GREY, H, INK, line, numericLabel, rect, text, textWidth, TYPE, W } from "./visuals/design.ts";

/**
 * Keeps a finger that lands on one of `handles` (a selector of the drawing's
 * own parts) for the widget's pointer events, while `locked` says no: a phone
 * takes a drag as a pan of the board after a few pixels and cancels the
 * pointer, and Chromium does not honour touch-action on an SVG's children.
 * Cancelling the touch as it starts holds all of it for the drag; a touch
 * anywhere else on the drawing still scrolls the board. It listens on the
 * <svg>, which stays while a widget draws its own layer again. Returns what
 * takes it off.
 */
export function holdTouch(svg: SVGSVGElement, handles: string, locked: () => boolean = () => false) {
  const hold = (event: TouchEvent) => {
    if (event.cancelable && !locked() && (event.target as Element | null)?.closest?.(handles)) event.preventDefault();
  };
  svg.addEventListener("touchstart", hold, { passive: false });
  return () => svg.removeEventListener("touchstart", hold);
}
