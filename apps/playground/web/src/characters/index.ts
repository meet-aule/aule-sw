import type { CharacterSpec } from "wobnimo";
import { bao } from "wobnimo/characters/bao";
import { hop } from "wobnimo/characters/hop";
import { miso } from "wobnimo/characters/miso";
import type { Mascot } from "../contracts/student.ts";
import { axolotl } from "../axolotl.ts";
import { cuy } from "../cuy.ts";
import { hummingbird } from "./hummingbird.ts";
import { platypus } from "./platypus.ts";
import { rex } from "./rex.ts";
import { spinosaurus } from "./spinosaurus.ts";
import { velociraptor } from "./velociraptor.ts";

/**
 * A face that looks at you talks with its mouth and ears alone (FIGMA.md D67). The engine's speech marks, two
 * blue arcs beside the mouth, land on such a face's cheeks and read as tears; drawn in profile, as the
 * dinosaurs, the hummingbird and the platypus are, they fly ahead of the snout, as speech.
 */
export function facing(spec: CharacterSpec): CharacterSpec {
  const replace = spec.fx?.replace ?? [];
  return { ...spec, fx: { ...spec.fx, syllable: [], replace: replace.includes("syllable") ? replace : [...replace, "syllable"] } };
}

/** Aule's face: the cuy, before anyone chose, and the mascot a student has until choosing one. */
export const aule = facing(cuy);

// Every mascot as the page draws it: Aule's own characters, and the engine's three (mascots.ts STOCK_MASCOTS)
// from its package, so that those that look at you can talk as the others do.
export const customCharacters: Partial<Record<Mascot, CharacterSpec>> = {
  cuy: aule, axolotl: facing(axolotl), miso: facing(miso), hop: facing(hop), bao: facing(bao),
  rex, spinosaurus, velociraptor, hummingbird, platypus,
};
