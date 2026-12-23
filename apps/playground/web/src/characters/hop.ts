// A round white bunny: one ear up, the other folded over, a fluffy chest and a pink nose.
import type { CharacterSpec } from "wobnimo";
import { anchors, cheeks, coat, eyes, frameOf, mouth, oval, pair, shiny, sides, spring } from "./model.ts";

export const hop = {
  id: "hop", name: "Bunny", tagline: "A white bunny with one ear up and the other folded over",
  accent: "#d98a9a", frame: { target: 0.46, radius: 0.54 }, bound: { y: 0.46, radius: 0.72 },
  motion: { hop: 0.2, squash: 1.35, talkSquash: 0.6 },
  materials: { fur: coat("#f0e4e6", "#ffffff"), inner: coat("#f0959c", "#ffd3d8"), nose: shiny("#d9737a"), fluff: coat("#fffaf2", "#ffffff") },
  bones: [
    ...frameOf(0.14, [0, 0.28, 0.03]),
    ...pair("ear", "head", [0.105, 0.33, -0.02], 0.12, spring([0, 1, 0], 0.25, 0.4)),
    { name: "fold", parent: "earR", pivot: [0.0, 0.16, 0], rest: { rz: -2.0 }, ...spring([0, 1, 0], 0.15, 0.3) },
    ...pair("arm", "body", [0.12, 0.23, 0.12], 0, {}, 0.8),
  ],
  parts: [
    oval("body", "fur", [0, 0.17, 0], [0.19, 0.185, 0.175]),
    oval("body", "fluff", [0, 0.24, 0.115], [0.105, 0.075, 0.07], { blend: 0.02 }),
    ...sides.flatMap(s => [
      oval("body", "fur", [s * 0.13, 0.045, 0.1], [0.082, 0.047, 0.13], { blend: 0.02 }),
      oval(s < 0 ? "armL" : "armR", "fur", [s * 0.01, -0.05, 0.05], [0.045, 0.062, 0.045]),
    ]),
    oval("earL", "fur", [0, 0.15, 0], [0.068, 0.185, 0.045], { blend: 0.02 }),
    oval("earL", "inner", [0, 0.155, 0.028], [0.036, 0.135, 0.028]),
    oval("earR", "fur", [0, 0.08, 0], [0.066, 0.115, 0.045], { blend: 0.02 }),
    oval("fold", "fur", [0, 0.08, 0.01], [0.064, 0.12, 0.042], { blend: 0.02 }),
    oval("fold", "inner", [0, 0.085, 0.035], [0.034, 0.08, 0.026]),
    oval("head", "fur", [0, 0.175, 0], [0.275, 0.205, 0.215], { blend: 0.04 }),
    ...sides.map(s => oval("head", "fluff", [s * 0.045, 0.09, 0.185], [0.066, 0.052, 0.05], { blend: 0.02 })),
    oval("head", "nose", [0, 0.128, 0.232], [0.025, 0.018, 0.016]),
  ],
  paints: cheeks(["fur"], 0.18, 0.105, 0.17, 0.055),
  eyes: eyes(0.128, 0.195, 0.155, "fur", 0.066, "#4a2036"), face: mouth(["fluff", "fur"], 0.078, 0.24, 0.055), anchors: anchors(0.42, [0, 0.07, 0.27]),
  acting: {
    listening: { earL: { rz: 0.1 }, fold: { rz: 1.5 } }, speaking: { earL: { rz: [0, 0.08, 2.2] }, fold: { rz: [0, 0.1, 2.2, 1.5] } },
    surprised: { fold: { rz: 1.9 } }, celebrating: { earL: { rz: [0, 0.2, 5] }, fold: { rz: [0.5, 0.4, 5, 3.14] } },
    sad: { earL: { rz: 1.3 }, earR: { rz: -0.4 }, head: { rx: 0.12 } }, sleeping: { earL: { rz: 0.9 } },
  },
} satisfies CharacterSpec;
export default hop;
