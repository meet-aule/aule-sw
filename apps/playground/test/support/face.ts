import type { CharacterSpec, Mascot } from "wobnimo";
import type { WobnimoMascotElement } from "wobnimo/element";

// The tests supply the part of the engine's element under observation, without a WebGL context.
export function testFace(face: {
  mascot?: Partial<Pick<Mascot, "play" | "pause" | "tick">> | null;
  spec?: Pick<CharacterSpec, "id">;
  parentElement?: { classList: { contains(name: string): boolean } };
}) {
  return face as WobnimoMascotElement;
}

/** Like the engine, build a fresh mascot each time the page gives the element a character. */
export function pixelFace(initial: CharacterSpec) {
  const qualities: number[] = [];
  const given: string[] = [];
  let character = initial;
  let mascot: Pick<Mascot, "tick"> = { tick() {} };
  const face = testFace({
    parentElement: { classList: { contains: (name) => name === "pixels" } },
    get mascot() { return mascot; },
    get spec() { return character; },
    set spec(value: CharacterSpec) {
      given.push(value.id);
      character = value;
      mascot = { tick: (_dt, _time, quality) => qualities.push(quality) };
    },
  });
  return { face, given, qualities };
}
