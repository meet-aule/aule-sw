import assert from "node:assert/strict";
import { test } from "node:test";
import { bindHomeMenu } from "../web/src/home-menu.js";

// Drive the native events and finish animations by hand to cover races that a
// browser can otherwise complete between two test actions.
function fixture() {
  const page = new EventTarget();
  const menu = new EventTarget();
  const summary = new EventTarget();
  const panel = { inert: false };
  const child = { open: false };
  page.defaultView = {
    matchMedia: (query) => Object.assign(new EventTarget(), { matches: query.includes("any-hover") }),
    getComputedStyle: () => ({ opacity: "1", transform: "none" }),
  };
  menu.open = false;
  menu.ownerDocument = page;
  menu.contains = (target) => [menu, summary, panel, child].includes(target);
  menu.querySelector = (selector) => selector === "nav" ? panel : summary;
  menu.querySelectorAll = () => child.open ? [child] : [];
  const animations = [];
  panel.animate = () => {
    const animation = { cancel() {} };
    animations.push(animation);
    return animation;
  };
  const controls = bindHomeMenu(menu);
  const move = (type, pointerType = "mouse") => menu.dispatchEvent(Object.assign(new Event(type), { pointerType }));
  const click = () => summary.dispatchEvent(Object.assign(new Event("click", { cancelable: true }), { detail: 1 }));
  return { menu, panel, child, controls, animations, move, click };
}

test("hover previews can be pinned and touch toggles directly", (context) => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const { menu, panel, animations, move, click } = fixture();
  move("pointerenter", "touch");
  assert.equal(menu.open, false);
  click();
  assert.equal(menu.open, true);
  click();
  animations.at(-1).onfinish();
  assert.equal(menu.open, false);

  move("pointerenter");
  click();
  move("pointerleave");
  context.mock.timers.tick(1000);
  assert.equal(panel.inert, false, "click pins the preview before the pointer leaves");
  assert.equal(menu.open, true);
  click();
  assert.equal(panel.inert, true);
  animations.at(-1).onfinish();
  assert.equal(menu.open, false);
});

test("returning to billing cancels a pending dismissal and navigation clears nested disclosures", (context) => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const { menu, panel, child, controls, animations, move } = fixture();
  move("pointerenter");
  move("pointerleave");
  context.mock.timers.tick(179);
  assert.equal(panel.inert, false);
  context.mock.timers.tick(1);
  assert.equal(panel.inert, true);
  const closing = animations.at(-1);

  controls.open();
  child.open = true;
  closing.onfinish();
  assert.equal(menu.open, true);
  assert.equal(panel.inert, false, "the payment summary can take focus");
  assert.equal(child.open, true);
  controls.reset();
  assert.equal(menu.open, false);
  assert.equal(child.open, false);
});

test("a blur without a new focus target leaves the menu open for the tap in progress", () => {
  const { menu, controls, panel } = fixture();
  controls.open();
  menu.dispatchEvent(Object.assign(new Event("focusout"), { relatedTarget: null }));
  assert.equal(menu.open, true);
  assert.equal(panel.inert, false);
  menu.dispatchEvent(Object.assign(new Event("focusout"), { relatedTarget: new EventTarget() }));
  assert.equal(panel.inert, true);
});
