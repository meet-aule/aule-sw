// A round panda with drooping eye patches, sitting down with a sprig of bamboo in its paw.
import type { CharacterSpec } from "wobnimo";
import { anchors, cheeks, coat, eyes, frameOf, mouth, oval, pair, shiny, sides, taper } from "./model.ts";

export const bao = {
  id: "bao", name: "Panda", tagline: "A round panda with drooping eye patches and a sprig of bamboo",
  accent: "#6f9a48", frame: { target: 0.39, radius: 0.47 }, bound: { y: 0.4, radius: 0.64 },
  motion: { hop: 0.1, squash: 1.5, snap: 0.9, talkSquash: 0.65 },
  materials: { fur: coat("#f3ece0", "#ffffff"), ink: coat("#38323f", "#6d6478"), nose: shiny("#2c2430"), stem: coat("#7fae45", "#c8e59a"), leaf: coat("#4f9440", "#a5d58c") },
  bones: [
    ...frameOf(0.12, [0, 0.28, 0.03]),
    ...pair("ear", "head", [0.2, 0.32, -0.02], 0),
    ...pair("arm", "body", [0.17, 0.25, 0.06], 0, {}, 0.8),
  ],
  parts: [
    oval("body", "fur", [0, 0.18, 0], [0.225, 0.185, 0.19]),
    oval("body", "ink", [0, 0.29, -0.01], [0.2, 0.07, 0.165], { blend: 0.02 }),
    ...sides.flatMap(s => [
      oval("body", "ink", [s * 0.155, 0.065, 0.14], [0.085, 0.066, 0.1]),
      taper(s < 0 ? "armL" : "armR", "ink", [0, 0, 0], [s * 0.055, -0.1, 0.09], 0.062, 0.056),
      oval(s < 0 ? "earL" : "earR", "ink", [s * 0.02, 0.03, 0], [0.078, 0.075, 0.045]),
    ]),
    taper("armR", "stem", [0.04, -0.17, 0.15], [0.12, 0.16, 0.15], 0.018, 0.015),
    oval("armR", "leaf", [0.175, 0.15, 0.15], [0.072, 0.028, 0.02], { rot: [0, 0, 0.5] }),
    oval("armR", "leaf", [0.075, 0.185, 0.15], [0.06, 0.025, 0.02], { rot: [0, 0, 2.3] }),
    oval("head", "fur", [0, 0.175, 0], [0.28, 0.215, 0.22], { blend: 0.02 }),
    oval("head", "fur", [0, 0.095, 0.17], [0.1, 0.065, 0.07], { blend: 0.04 }),
    oval("head", "nose", [0, 0.132, 0.24], [0.03, 0.02, 0.018]),
  ],
  paints: [
    ...sides.flatMap(s => ([[0.128, 0.19, 0.08], [0.152, 0.15, 0.066]] as const).map(([x, y, r]) => (
      { bone: "head", on: ["fur"], kind: "ellipse" as const, at: [s * x, y, 0.02] as [number, number, number], radii: [r, r] as [number, number], color: "#38323f", soft: 0.08 }))),
    ...sides.map(s => ({ bone: "body", on: ["ink"], kind: "sphere" as const, at: [s * 0.16, 0.065, 0.245] as [number, number, number], radius: 0.04, color: "#e8929a", soft: 0.2 })),
    ...cheeks(["fur"], 0.225, 0.075, 0.13, 0.05),
  ],
  eyes: eyes(0.122, 0.19, 0.165, "ink", 0.054), face: mouth(["fur"], 0.075, 0.24, 0.055), anchors: anchors(0.42, [0, 0.07, 0.27]),
  acting: { thinking: { head: { rz: 0.08 } }, celebrating: { armR: { rz: [0.3, 0.3, 4] } }, sad: { head: { rx: 0.14 } } },
} satisfies CharacterSpec;
export default bao;
