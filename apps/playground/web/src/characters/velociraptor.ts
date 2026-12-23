// A small amber runner in feathers: a blue crest that stands up when it listens, winged arms and a fan of a tail.
import type { CharacterSpec } from "wobnimo";
import { anchors, cheeks, coat, eyes, frameOf, mouth, oval, pair, sides, spring, taper } from "./model.ts";

export const velociraptor = {
  id: "velociraptor", name: "Velociraptor", tagline: "An amber feathered runner with a tall blue crest",
  accent: "#367fc3", frame: { target: 0.42, radius: 0.53 }, bound: { y: 0.42, radius: 0.7 },
  motion: { hop: 0.17, squash: 1.2, snap: 1.2, talkSquash: 0.6 },
  materials: { plumage: coat("#e89a35", "#ffdc9c"), crest: coat("#2f86cc", "#a0d0f2"), navy: coat("#2f4688", "#8c9fd0"), claw: coat("#4b3f4a", "#8a7a88"), nostril: { color: "#8a4c1c" } },
  bones: [
    ...frameOf(0.42, [0, 0.31, 0.05]),
    { name: "crest", parent: "head", pivot: [0, 0.34, -0.02], ...spring([0, 1, 0], 0.18, 0.3) },
    { name: "tail", parent: "body", pivot: [0, 0.18, -0.12], ...spring([-0.8, 0.3, -0.5], 0.25) },
    ...pair("wing", "body", [0.14, 0.27, 0.05], 0, {}, 0.9),
  ],
  parts: [
    oval("body", "plumage", [0, 0.2, -0.01], [0.165, 0.165, 0.17]),
    ...sides.flatMap(s => [
      oval("body", "plumage", [s * 0.11, 0.12, 0], [0.08, 0.09, 0.1], { blend: 0.04 }),
      oval("body", "plumage", [s * 0.12, 0.035, 0.07], [0.068, 0.036, 0.1], { blend: 0.02 }),
      taper("body", "claw", [s * 0.085, 0.045, 0.15], [s * 0.085, 0.085, 0.185], 0.02, 0.008),
      oval("body", "claw", [s * 0.145, 0.025, 0.165], [0.02, 0.018, 0.022]),
    ]),
    taper("tail", "plumage", [0, 0, 0], [-0.24, 0.05, -0.12], 0.095, 0.05, 0.05),
    taper("tail", "navy", [-0.22, 0.05, -0.12], [-0.42, 0.13, -0.14], 0.042, 0.03),
    taper("tail", "crest", [-0.22, 0.06, -0.12], [-0.37, 0.23, -0.14], 0.042, 0.03),
    taper("tail", "crest", [-0.22, 0.04, -0.12], [-0.41, 0.02, -0.14], 0.04, 0.028),
    oval("head", "plumage", [0, 0.18, 0], [0.235, 0.195, 0.205], { blend: 0.05 }),
    oval("head", "plumage", [0, 0.115, 0.165], [0.145, 0.095, 0.155], { blend: 0.08 }),
    taper("crest", "crest", [-0.03, -0.02, 0.03], [-0.13, 0.12, -0.02], 0.045, 0.024),
    taper("crest", "navy", [0, -0.01, 0.02], [0, 0.19, -0.02], 0.052, 0.026),
    taper("crest", "crest", [0.03, -0.02, 0.03], [0.13, 0.12, -0.02], 0.045, 0.024),
    ...sides.flatMap(s => {
      const wing = s < 0 ? "wingL" : "wingR";
      return [
        taper(wing, "plumage", [0, 0, 0], [s * 0.08, -0.05, 0.06], 0.045, 0.034),
        taper(wing, "crest", [s * 0.05, -0.03, 0.03], [s * 0.18, -0.06, -0.02], 0.038, 0.018),
        taper(wing, "navy", [s * 0.045, -0.05, 0.03], [s * 0.15, -0.13, -0.02], 0.036, 0.018),
        oval("head", "nostril", [s * 0.038, 0.165, 0.302], [0.012, 0.01, 0.011]),
      ];
    }),
  ],
  paints: [
    { bone: "body", on: ["plumage"], kind: "ellipse", at: [0, 0.18, 0.04], radii: [0.11, 0.13], color: "#fff0c9", soft: 0.15 },
    { bone: "head", on: ["plumage"], kind: "ellipse", at: [0, 0.05, 0.08], radii: [0.15, 0.06], color: "#fff0c9", soft: 0.2 },
    ...cheeks(["plumage"], 0.19, 0.12, 0.15, 0.045),
  ],
  eyes: eyes(0.13, 0.215, 0.165, "plumage", 0.06), face: mouth(["plumage"], 0.085, 0.315, 0.06), anchors: anchors(0.42, [0, 0.08, 0.35]),
  acting: { idle: { tail: { ry: [0, 0.12, 1.4] } }, listening: { crest: { rx: 0.25 } }, speaking: { crest: { rx: [0, 0.12, 2.6] } }, celebrating: { tail: { ry: [0, 0.4, 5] } }, sad: { crest: { rx: -0.7 }, head: { rx: 0.12 } }, sleeping: { crest: { rx: -0.6 } } },
} satisfies CharacterSpec;
export default velociraptor;
