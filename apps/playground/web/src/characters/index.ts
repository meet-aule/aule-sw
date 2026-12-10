import type { CharacterSpec } from "wobnimo";
import type { Mascot } from "../contracts/student.ts";
import { axolotl } from "../axolotl.ts";
import { cuy } from "../cuy.ts";
import { hummingbird } from "./hummingbird.ts";
import { platypus } from "./platypus.ts";
import { rex } from "./rex.ts";
import { spinosaurus } from "./spinosaurus.ts";
import { velociraptor } from "./velociraptor.ts";

// Stock characters are already installed by the engine when their elements connect.
export const customCharacters: Partial<Record<Mascot, CharacterSpec>> = {
  cuy, rex, axolotl, spinosaurus, velociraptor, hummingbird, platypus,
};
