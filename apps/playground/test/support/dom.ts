import { Window } from "happy-dom";

// happy-dom ships its own class declarations. Only cross that type boundary here,
// for the browser APIs the page and its test events share.
type TestWindow = Pick<typeof globalThis,
  "document" | "DOMParser" | "DOMMatrix" | "Event" | "KeyboardEvent" | "MouseEvent" | "PointerEvent" | "TouchEvent"
>;

export function testWindow(): TestWindow {
  return new Window() as unknown as TestWindow;
}
