// A round chestnut platypus: a wide slate bill, webbed feet and a waffled paddle of a tail that pats the floor.
import type { CharacterSpec } from "wobnimo";
import { anchors, cheeks, coat, eyes, frameOf, mouth, oval, pair, sides } from "./model.ts";

export const platypus = {
  id: "platypus", name: "Platypus", tagline: "A chestnut platypus with a wide slate bill, webbed feet and a paddle tail",
  accent: "#b37847", frame: { target: 0.36, radius: 0.5 }, bound: { y: 0.36, radius: 0.68 },
  motion: { hop: 0.11, squash: 1.45, talkSquash: 0.65 },
  materials: { fur: coat("#a9683a", "#e0b48c"), bill: coat("#64789c", "#b4c2da"), tail: coat("#7a4630", "#b58870"), nostril: { color: "#34415c" } },
  bones: [
    ...frameOf(0.32, [0, 0.26, 0.04]),
    { name: "paddle", parent: "body", pivot: [-0.13, 0.11, -0.12], rest: { rz: 0.95 } },
    ...pair("arm", "body", [0.17, 0.24, 0.06], 0, {}, 0.8),
  ],
  parts: [
    oval("body", "fur", [0, 0.18, 0], [0.215, 0.18, 0.19]),
    ...sides.flatMap(s => [
      oval("body", "bill", [s * 0.13, 0.03, 0.17], [0.085, 0.03, 0.09]),
      ...[-0.055, 0, 0.055].map(x => oval("body", "bill", [s * 0.13 + x, 0.026, 0.235], [0.026, 0.024, 0.04], { blend: 0.01 })),
      oval(s < 0 ? "armL" : "armR", "fur", [s * 0.045, -0.06, 0.035], [0.05, 0.082, 0.05], { rot: [0, 0, s * 0.5], blend: 0.03 }),
      oval(s < 0 ? "armL" : "armR", "bill", [s * 0.085, -0.125, 0.05], [0.045, 0.03, 0.045]),
    ]),
    oval("paddle", "tail", [0, 0.19, -0.03], [0.105, 0.2, 0.036]),
    oval("head", "fur", [0, 0.18, 0], [0.25, 0.195, 0.21], { blend: 0.05 }),
    oval("head", "bill", [0, 0.1, 0.2], [0.185, 0.05, 0.145]),
    oval("head", "bill", [0, 0.145, 0.16], [0.1, 0.07, 0.09], { blend: 0.05 }),
    ...sides.map(s => oval("head", "nostril", [s * 0.045, 0.15, 0.27], [0.013, 0.01, 0.014])),
  ],
  paints: [
    { bone: "body", on: ["fur"], kind: "ellipse", at: [0, 0.16, 0.04], radii: [0.14, 0.14], color: "#f4d3a4", soft: 0.15 },
    ...[-0.075, 0, 0.075].flatMap(x => [0.08, 0.17, 0.26, 0.33].map(y => ({
      bone: "paddle", on: ["tail"], kind: "sphere" as const, at: [x, y, 0] as [number, number, number], radius: 0.026, color: "#b0745a", soft: 0.2 }))),
    ...cheeks(["fur"], 0.21, 0.14, 0.13, 0.045),
  ],
  eyes: eyes(0.135, 0.235, 0.15, "fur"), face: mouth(["bill"], 0.092, 0.345, 0.075), anchors: anchors(0.4, [0, 0.09, 0.37]),
  acting: { idle: { paddle: { rz: [0, 0.1, 0.9] } }, speaking: { paddle: { rz: [0, 0.1, 2] } }, celebrating: { paddle: { rz: [0, 0.35, 5] } }, sad: { head: { rx: 0.12 } } },
} satisfies CharacterSpec;
export default platypus;
