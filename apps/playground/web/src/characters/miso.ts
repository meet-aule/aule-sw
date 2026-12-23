// A ginger tabby with green eyes, a white muzzle and socks, and a tail that curls round to the front.
import type { CharacterSpec } from "wobnimo";
import { anchors, cheeks, coat, eyes, frameOf, mouth, oval, pair, shiny, sides, spring, taper } from "./model.ts";

const stripe = "#b5561f", white = "#fff6e8";
export const miso = {
  id: "miso", name: "Cat", tagline: "A ginger tabby with green eyes, white socks and a curling tail",
  accent: "#d98a3a", frame: { target: 0.4, radius: 0.48 }, bound: { y: 0.4, radius: 0.64 },
  motion: { hop: 0.15, squash: 1.3, talkSquash: 0.55 },
  materials: { fur: coat("#eda24a", "#ffdca8"), inner: coat("#f0959c", "#ffd3d8"), nose: shiny("#d9737a"), sock: coat(white, "#ffffff") },
  bones: [
    ...frameOf(0.16, [0, 0.29, 0.03]),
    ...pair("ear", "head", [0.165, 0.32, -0.01], 0.32, spring([0, 1, 0], 0.12, 0.35)),
    { name: "tail", parent: "body", pivot: [0.13, 0.09, -0.12], ...spring([0.8, 0.5, 0], 0.25) },
  ],
  parts: [
    oval("body", "fur", [0, 0.17, 0], [0.185, 0.185, 0.17]),
    ...sides.flatMap(s => [
      oval("body", "fur", [s * 0.145, 0.08, 0.02], [0.08, 0.08, 0.12], { blend: 0.04 }),
      oval("body", "sock", [s * 0.075, 0.04, 0.165], [0.062, 0.042, 0.07]),
      taper(s < 0 ? "earL" : "earR", "fur", [0, -0.02, 0], [s * 0.015, 0.115, -0.01], 0.085, 0.022, 0.02),
      taper(s < 0 ? "earL" : "earR", "inner", [0, 0.0, 0.045], [s * 0.012, 0.075, 0.022], 0.045, 0.012),
    ]),
    taper("tail", "fur", [0, 0, 0], [0.2, 0.01, 0.0], 0.055, 0.052, 0.03),
    taper("tail", "fur", [0.2, 0.01, 0.0], [0.27, 0.15, 0.0], 0.052, 0.05, 0.03),
    oval("tail", "sock", [0.255, 0.21, 0.0], [0.05, 0.062, 0.048]),
    oval("head", "fur", [0, 0.17, 0], [0.275, 0.205, 0.215], { blend: 0.05 }),
    ...sides.map(s => oval("head", "sock", [s * 0.045, 0.085, 0.185], [0.066, 0.05, 0.05], { blend: 0.02 })),
    oval("head", "nose", [0, 0.123, 0.232], [0.024, 0.017, 0.016]),
  ],
  paints: [
    { bone: "body", on: ["fur"], kind: "ellipse", at: [0, 0.19, 0.05], radii: [0.1, 0.13], color: white, soft: 0.15 },
    ...[-0.075, 0, 0.075].map(x => ({ bone: "head", on: ["fur"], kind: "ellipse" as const, at: [x, 0.35 - Math.abs(x) * 0.3, -0.05] as [number, number, number], radii: [0.017, x ? 0.055 : 0.075] as [number, number], color: stripe, soft: 0.1 })),
    ...sides.flatMap(s => [0.1, 0.17].map(y => ({ bone: "head", on: ["fur"], kind: "ellipse" as const, at: [s * 0.265, y, -0.1] as [number, number, number], radii: [0.055, 0.014] as [number, number], color: stripe, soft: 0.1 }))),
    ...cheeks(["fur"], 0.185, 0.095, 0.165, 0.045),
  ],
  eyes: { ...eyes(0.13, 0.19, 0.155, "fur", 0.066, "#5fa83c"), pupilSize: 0.66 } as CharacterSpec["eyes"],
  face: mouth(["sock", "fur"], 0.073, 0.24, 0.055), anchors: anchors(0.42, [0, 0.07, 0.27]),
  acting: {
    idle: { tail: { rz: [0, 0.12, 0.7] } }, listening: { earL: { rz: -0.15 }, earR: { rz: 0.15 } }, speaking: { earL: { rz: [0, 0.07, 2.2] }, earR: { rz: [0, 0.07, 2.2, 1.5] } },
    sad: { earL: { rz: 0.5 }, earR: { rz: -0.5 }, head: { rx: 0.12 } }, sleeping: { earL: { rz: 0.3 }, earR: { rz: -0.3 } }, celebrating: { tail: { rz: [0, 0.35, 4] } },
  },
} satisfies CharacterSpec;
export default miso;
