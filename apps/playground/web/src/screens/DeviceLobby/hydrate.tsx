import { hydrate, render } from "preact";
import { MascotChoices } from "./MascotChoices.tsx";

/** Keep the server's mascot elements. The renderer owns their canvases for the whole visit. */
export function mountMascotChoices(field: HTMLElement, choose: (id: string) => void) {
  hydrate(<MascotChoices choose={choose} />, field);
  return (language: string, selected: string) => render(<MascotChoices language={language} selected={selected} choose={choose} />, field);
}
