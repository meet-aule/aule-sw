// The help beside the entry's email field (Regression: #272): it stays out of
// the heading, and hover, keyboard focus or a tap reveals it. A tap keeps it
// open when the finger leaves; Escape or a press elsewhere closes it. `show`
// draws it open or closed (Entry.tsx).
export function entryHelp(show: (open: boolean) => void) {
  let pinned = false;
  const set = (open: boolean) => {
    show(open);
    if (!open) pinned = false;
  };
  return {
    /** A pointer came over it: a mouse's or a pen's opens it, a finger does not hover. */
    enter(pointerType: string) {
      if (pointerType !== "touch") set(true);
    },
    /** The pointer left: it closes unless a tap keeps it open or the trigger has the focus. */
    leave(triggerFocused: boolean) {
      if (!pinned && !triggerFocused) set(false);
    },
    focus: () => set(true),
    blur: () => set(false),
    /** A tap on the trigger opens it and keeps it open, or closes it. */
    tap() {
      pinned = !pinned;
      set(pinned);
    },
    key(key: string) {
      if (key === "Escape") set(false);
    },
    /** A press somewhere on the page: it closes unless the press is on it. */
    press(inside: boolean) {
      if (!inside) set(false);
    },
    close: () => set(false),
  };
}
