// Enhance one native disclosure for the lifetime of the page. The home resets
// it on navigation; a payment return can open it before focusing its own panel.
export function bindHomeMenu(menu: HTMLDetailsElement) {
  const page = menu.ownerDocument;
  const view = page.defaultView!;
  const toggle = menu.querySelector("summary")!;
  const panel = menu.querySelector("nav")!;
  const reducedMotion = view.matchMedia("(prefers-reduced-motion: reduce)");
  const canHover = view.matchMedia("(any-hover: hover)");
  let hoverPreview = false;
  let mouseInside = false;
  let leaveTimer: ReturnType<typeof setTimeout> | undefined;
  let animation: Animation | undefined;

  // The native details stays open while a closing panel fades out. In that
  // interval it is inert and can be reopened from its current position.
  const expanded = () => menu.open && !panel.inert;
  function settle(open: boolean) {
    clearTimeout(leaveTimer);
    animation?.cancel();
    animation = undefined;
    panel.inert = false;
    menu.open = open;
    if (!open) {
      hoverPreview = false;
      for (const child of menu.querySelectorAll<HTMLDetailsElement>("details[open]")) child.open = false;
    }
  }

  function setOpen(open: boolean) {
    clearTimeout(leaveTimer);
    if (expanded() === open) return;
    if (reducedMotion.matches || !panel.animate) {
      settle(open);
      return;
    }
    const style = view.getComputedStyle(panel);
    const hidden = { opacity: 0, transform: "translateY(-6px)" };
    const from = menu.open ? { opacity: style.opacity, transform: style.transform } : hidden;
    animation?.cancel();
    menu.open = true;
    panel.inert = !open;
    const fade = panel.animate([from, open ? { opacity: 1, transform: "translateY(0)" } : hidden], {
      duration: open ? 480 : 280, easing: "cubic-bezier(0.22, 0.61, 0.36, 1)", fill: "both",
    });
    animation = fade;
    fade.onfinish = () => { if (animation === fade) settle(open); };
  }

  menu.addEventListener("pointerenter", (event) => {
    if (event.pointerType !== "mouse" || !canHover.matches) return;
    mouseInside = true;
    clearTimeout(leaveTimer);
    if (!expanded()) {
      hoverPreview = true;
      setOpen(true);
    }
  });
  menu.addEventListener("pointerleave", (event) => {
    if (event.pointerType !== "mouse") return;
    mouseInside = false;
    if (hoverPreview && !menu.contains(page.activeElement)) leaveTimer = setTimeout(() => setOpen(false), 180);
  });
  toggle.addEventListener("click", (event) => {
    event.preventDefault();
    const pin = hoverPreview && event.detail > 0;
    hoverPreview = false;
    setOpen(pin || !expanded());
  });

  // Escape closes a nested account or language disclosure before its parent.
  menu.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    const child = (event.target as Element | null)?.closest<HTMLDetailsElement>("details[open]");
    if (!child || child === menu) return;
    event.stopPropagation();
    event.preventDefault();
    child.open = false;
    child.querySelector("summary")?.focus();
  });
  page.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !expanded()) return;
    event.preventDefault();
    const returnFocus = mouseInside || menu.contains(page.activeElement);
    setOpen(false);
    if (returnFocus) toggle.focus();
  });
  menu.addEventListener("click", (event) => {
    const link = (event.target as Element | null)?.closest<HTMLAnchorElement>("a[href]");
    if (!link) return;
    setOpen(false);
    if (link.target === "_blank") toggle.focus();
  });
  menu.addEventListener("focusout", (event) => {
    // WebKit can blur the disclosure without focusing a radio that was tapped.
    // The outside pointer listener handles a tap that actually leaves the menu.
    if (!mouseInside && event.relatedTarget && !menu.contains(event.relatedTarget as Node)) setOpen(false);
  });
  function dismissOutside(event: Event) {
    if (!menu.contains(event.target as Node | null)) setOpen(false);
  }
  page.addEventListener("pointerdown", dismissOutside);
  page.addEventListener("focusin", dismissOutside);
  reducedMotion.addEventListener("change", () => {
    if (reducedMotion.matches && animation) settle(expanded());
  });

  return {
    open() { hoverPreview = false; settle(true); },
    reset() { mouseInside = false; settle(false); },
  };
}
