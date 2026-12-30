// The (i) on Aule's card (FIGMA.md D84): what Aule's card has to say of Aule is behind it, not
// written on the card. On a first run those are the card's own two lines (D28), and in their place
// the standing notices of a first meeting once Aule says them (notices.ts, D83). The (i) is a
// button after the card's title (after the clock where the card is a scene, D90), there only
// while there are words behind it. Its panel shows while a mouse is on the button or on the
// panel, while the keyboard is on the button, and after a tap or a click, which a second one
// undoes; it goes when the mouse leaves, the keyboard moves on, with Escape and with a press
// anywhere else.
//
// For a screen reader the button is a disclosure (aria-expanded, aria-controls) whose description
// is the panel's words, so they are heard with its name whether it is open or not. New words
// behind it are said once, politely, in a status no one sees: Aule's other lines reach a screen
// reader as they are written in the conversation, and these are not written there.
//
// Words between quotation marks, and the phrase that says what Aule is, are in bold (emphasis.ts).
// Nothing here reaches the network, and nothing is kept after the session.
import { inBold } from "./emphasis.ts";
import { words } from "./first-steps.ts";

// The least the panel keeps between its foot and the screen's, and the bar to talk.
const FOOT = 8;

// With less than this of the card under the (i), the panel is under the card and not over it.
const LOW_CARD_PX = 120;

export function setupCardInfo($: (id: string) => HTMLElement, language: () => string) {
  const card = $("avatar-card"), button = $("card-info"), panel = $("card-info-panel");
  const box = $("card-info-words"), said = $("card-info-said");
  // The page the card is on, and its window: a test's page is not the global one.
  const page = card.ownerDocument;
  const view = page.defaultView!;
  // The lines behind the (i), a paragraph each.
  let lines: readonly string[] = [];
  // A mouse is on the button or on the panel.
  let over = false;
  // The last press was on the button or on the panel, and no key has been pressed since. A finger's
  // press is over before the focus moves (the browser moves it on the mouse's events it makes up
  // afterwards), so this is not whether a press is still down.
  let pressed = false;

  const within = (target: EventTarget | null) =>
    target instanceof view.Node && (button.contains(target) || panel.contains(target));

  function paragraph(text: string) {
    const line = page.createElement("p");
    line.append(...inBold(page, text, words("intro_ai", language())));
    return line;
  }

  /**
   * The panel's place, as wide as the card: right under the (i), over the landscape, where the card
   * goes on under it; and under the card where the card is low, as on one column (D90), so the
   * panel covers nothing of the scene. Its own
   * padding, the style sheet's, keeps its words off the card's sides and off the (i); its arrow
   * points at the (i), and what is between the two is the panel's to a mouse on its way down.
   */
  function place() {
    const at = button.getBoundingClientRect(), around = card.getBoundingClientRect();
    const top = around.bottom - at.bottom < LOW_CARD_PX ? around.bottom : at.bottom;
    panel.style.left = `${around.left}px`;
    panel.style.top = `${top}px`;
    panel.style.width = `${around.width}px`;
    panel.style.setProperty("--at", `${at.left + at.width / 2 - around.left}px`);
    panel.style.setProperty("--reach", `${top - at.bottom}px`);
  }

  function open(shown: boolean) {
    const next = shown && !button.hidden;
    if (next === !panel.hidden) return;
    panel.hidden = !next;
    button.setAttribute("aria-expanded", String(next));
    if (next) place();
  }

  for (const part of [button, panel]) {
    part.addEventListener("pointerenter", (event) => {
      // A finger does not hover: its tap is the click below.
      if (event.pointerType === "touch") return;
      over = true;
      open(true);
    });
    part.addEventListener("pointerleave", (event) => {
      // From the button onto the panel, or back, the mouse has not left.
      if (event.pointerType === "touch" || within(event.relatedTarget)) return;
      over = false;
      open(false);
    });
  }
  // A tap, a click, Enter or Space shows the words, and the next one puts them away. A click of the
  // mouse that already holds them open leaves them so.
  button.addEventListener("click", () => open(over || Boolean(panel.hidden)));
  button.addEventListener("focus", () => {
    // A press gives the button the focus too, and its click decides; the keyboard's focus shows the words.
    if (view.CSS.supports("selector(:focus-visible)") && !button.matches(":focus-visible")) return;
    open(true);
  });
  button.addEventListener("blur", () => {
    // A press on the words takes the focus from the button: they stay while they are read. The
    // keyboard moving on puts them away.
    if (!pressed) open(false);
  });
  page.addEventListener("pointerdown", (event) => {
    pressed = within(event.target);
    if (!pressed) open(false);
  }, true);
  page.addEventListener("keydown", (event) => {
    pressed = false;
    if (event.key === "Escape") open(false);
  }, true);
  // The panel is placed on the screen, not in the page: it follows the (i) when the window changes
  // or anything scrolls under it.
  for (const moved of ["resize", "scroll"]) {
    view.addEventListener(moved, () => {
      if (!panel.hidden) place();
    }, true);
  }

  return {
    /**
     * The words behind the (i), a paragraph each, in the session's language; with none, there is
     * no (i). Those that were not there before are said once to a screen reader.
     */
    show(next: readonly string[]) {
      const spoken = language();
      button.setAttribute("aria-label", words("intro_about", spoken));
      button.lang = box.lang = said.lang = spoken;
      if (next.length === lines.length && next.every((line, at) => line === lines[at])) return;
      const fresh = next.filter((line) => !lines.includes(line));
      lines = [...next];
      said.textContent = fresh.join(" ");
      box.replaceChildren(...lines.map(paragraph));
      const none = lines.length === 0;
      if (none) {
        open(false);
        over = false;
        // The keyboard's place does not go with the button: the title takes it.
        if (page.activeElement === button) $("session-title").focus({ preventScroll: true });
      }
      button.hidden = none;
      card.toggleAttribute("data-info", !none);
      if (!panel.hidden) place();
    },
    /**
     * Whether the panel would hold these lines with its foot on the screen and clear of the bar
     * to talk. One it cannot hold whole is left to the conversation (notices.ts): the panel does
     * not scroll, nothing of a notice is cut, and the bar is never under it. Measured in the
     * panel itself, unseen, and put back at once.
     */
    holds(next: readonly string[]) {
      const was = { words: [...box.childNodes], button: button.hidden, panel: panel.hidden, info: card.hasAttribute("data-info") };
      box.replaceChildren(...next.map(paragraph));
      button.hidden = false;
      card.setAttribute("data-info", "");
      panel.style.visibility = "hidden";
      panel.hidden = false;
      place();
      const shown = panel.getBoundingClientRect(), bar = page.getElementById("talk")?.getBoundingClientRect();
      const onBar = bar !== undefined && bar.width > 0 && shown.right > bar.left && shown.left < bar.right && shown.bottom > bar.top - FOOT;
      const fits = shown.bottom <= view.innerHeight - FOOT && !onBar;
      box.replaceChildren(...was.words);
      button.hidden = was.button;
      card.toggleAttribute("data-info", was.info);
      panel.hidden = was.panel;
      panel.style.removeProperty("visibility");
      if (!panel.hidden) place();
      return fits;
    },
  };
}
