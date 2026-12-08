// Google's button laid over the row the entry draws for it (google.ts): where
// it is in its slot and how much it is stretched. Nothing is imported, so a
// test runs these as they are.

export type Box = { width: number; height: number };

/**
 * The transform that lays a button exactly over its row: the button is `width` by `height`, at `left`, `top`
 * in its slot, whose corner is the row's; the row is `width` by `height`. Moved so the button's corner is the
 * slot's, then stretched from that corner.
 */
export function cover(row: Box, button: Box & { left: number; top: number }): string {
  return `scale(${row.width / button.width}, ${row.height / button.height}) translate(${-button.left}px, ${-button.top}px)`;
}

/** Lays Google's button over the whole of its row. */
export function fitGoogle(slot: HTMLElement) {
  const row = slot.parentElement;
  // Google's script draws the button in a frame; before the frame is in, whatever it has put there.
  const drawn = (slot.querySelector("iframe") ?? slot.firstElementChild) as HTMLElement | null;
  if (!row || !drawn?.offsetWidth || !drawn.offsetHeight || !row.clientWidth) return;
  // Where it is laid out in the slot and its size, as they are before any stretching.
  let left = 0;
  let top = 0;
  for (let box: HTMLElement | null = drawn; box && box !== slot; box = box.offsetParent as HTMLElement | null) {
    left += box.offsetLeft;
    top += box.offsetTop;
  }
  // Google's frame is larger than the button in it, with room for the button's ring, and is pulled back by
  // as much with negative margins: those say where in the frame the button is.
  const margins = getComputedStyle(drawn);
  const aside = Math.max(0, -parseFloat(margins.marginLeft) || 0);
  const above = Math.max(0, -parseFloat(margins.marginTop) || 0);
  slot.style.transform = cover(
    { width: row.clientWidth, height: row.clientHeight },
    { left: left + aside, top: top + above, width: drawn.offsetWidth - 2 * aside, height: drawn.offsetHeight - 2 * above },
  );
}
