import type { CharacterSpec } from "wobnimo";
import type { Mascot } from "../contracts/student.ts";
import { axolotl } from "../axolotl.ts";
import { cuy } from "../cuy.ts";
import { bao } from "./bao.ts";
import { hop } from "./hop.ts";
import { hummingbird } from "./hummingbird.ts";
import { miso } from "./miso.ts";
import { platypus } from "./platypus.ts";
import { rex } from "./rex.ts";
import { spinosaurus } from "./spinosaurus.ts";
import { velociraptor } from "./velociraptor.ts";

/**
 * A face that looks at you talks with its mouth and ears alone (FIGMA.md D67). The engine's speech marks, two
 * blue arcs beside the mouth, land on such a face's cheeks and read as tears; the hummingbird, which has a
 * bill in place of a mouth, keeps them: they fly off its tip, as song.
 */
export function facing(spec: CharacterSpec): CharacterSpec {
  const replace = spec.fx?.replace ?? [];
  return { ...spec, fx: { ...spec.fx, syllable: [], replace: replace.includes("syllable") ? replace : [...replace, "syllable"] } };
}

// What the engine lets fly off a character for the state it is in: marks, dots, a dream's letters.
const MARKS = ["idle", "thinking", "listening", "speaking", "sleeping", "working", "error", "surprised", "celebrating", "sad", "happy"] as const;
const MARKED = [...MARKS, ...MARKS.map((state) => `enter:${state}` as const), "ambient", "land"] as const;
const bare = new Map<CharacterSpec, CharacterSpec>();

/**
 * The character with nothing flying off it, for the scene Aule's card is on one column (FIGMA.md D90):
 * its face has the scene's height there, and the edge of its own drawing cut each mark in two. What goes
 * with each word as it talks stays, the song at the hummingbird's bill. The same one each time for the
 * same character, since a face is built again for another (pixels.ts dress).
 */
export function unmarked(spec: CharacterSpec): CharacterSpec {
  const made = bare.get(spec) ?? {
    ...spec,
    fx: {
      ...spec.fx,
      ...Object.fromEntries(MARKED.map((trigger) => [trigger, []])),
      replace: [...new Set([...(spec.fx?.replace ?? []), ...MARKED])],
    },
  };
  bare.set(spec, made);
  return made;
}

/** Aule's face: the cuy, before anyone chose, and the mascot a student has until choosing one. */
export const aule = facing(cuy);

// Every mascot as the page draws it, all of them Aule's own (model.ts has what they share).
export const customCharacters: Partial<Record<Mascot, CharacterSpec>> = {
  cuy: aule, axolotl: facing(axolotl), miso: facing(miso), hop: facing(hop), bao: facing(bao),
  rex: facing(rex), spinosaurus: facing(spinosaurus), velociraptor: facing(velociraptor), hummingbird, platypus: facing(platypus),
};
