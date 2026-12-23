// A round coral head with two milk teeth, a cream belly, arms too short for anything and a row of soft spikes.
import type { CharacterSpec } from "wobnimo";
import { anchors, cheeks, coat, eyes, frameOf, mouth, oval, pair, sides, spring, taper } from "./model.ts";

export const rex = {
  id: "rex", name: "T. rex", tagline: "A coral tyrannosaur with a big round head, two milk teeth and tiny arms",
  accent: "#ce5c38", frame: { target: 0.4, radius: 0.5 }, bound: { y: 0.4, radius: 0.68 },
  motion: { hop: 0.13, squash: 1.35, talkSquash: 0.6 },
  materials: { skin: coat("#e2603a", "#ffc2a0"), spike: coat("#a8323a", "#e08a80"), claw: coat("#fff0d5", "#ffffff"), nostril: { color: "#7a2a2a" } },
  bones: [
    ...frameOf(0.42, [0, 0.33, 0.04]),
    { name: "tail", parent: "body", pivot: [0, 0.15, -0.12], ...spring([-0.8, 0.2, -0.5], 0.25) },
    ...pair("arm", "body", [0.15, 0.25, 0.12], 0, {}, 0.8),
  ],
  parts: [
    oval("body", "skin", [0, 0.19, -0.01], [0.195, 0.19, 0.18]),
    ...sides.flatMap(s => [
      oval("body", "skin", [s * 0.14, 0.1, 0.02], [0.095, 0.1, 0.12], { blend: 0.04 }),
      oval("body", "skin", [s * 0.15, 0.04, 0.1], [0.085, 0.042, 0.11], { blend: 0.02 }),
      ...[-0.045, 0.02].map(x => oval("body", "claw", [s * 0.15 + s * x, 0.03, 0.2], [0.022, 0.02, 0.022])),
    ]),
    taper("tail", "skin", [0, 0, 0], [-0.22, 0.0, -0.14], 0.12, 0.075, 0.06),
    taper("tail", "skin", [-0.22, 0.0, -0.14], [-0.37, 0.13, -0.16], 0.075, 0.028, 0.03),
    oval("head", "skin", [0, 0.19, -0.01], [0.265, 0.215, 0.225], { blend: 0.05 }),
    oval("head", "skin", [0, 0.125, 0.16], [0.205, 0.125, 0.16], { blend: 0.08 }),
    ...sides.flatMap(s => [
      taper("head", "claw", [s * 0.075, 0.075, 0.295], [s * 0.073, 0.05, 0.3], 0.019, 0.008),
      oval("head", "nostril", [s * 0.05, 0.198, 0.292], [0.014, 0.011, 0.012]),
      taper(s < 0 ? "armL" : "armR", "skin", [0, 0, 0], [s * 0.055, -0.03, 0.075], 0.04, 0.03),
    ]),
    taper("head", "spike", [0, 0.37, 0.06], [0, 0.46, 0.02], 0.05, 0.014),
    taper("head", "spike", [0, 0.36, -0.08], [0, 0.45, -0.14], 0.05, 0.014),
    taper("head", "spike", [0, 0.26, -0.18], [0, 0.32, -0.28], 0.05, 0.014),
  ],
  paints: [
    { bone: "body", on: ["skin"], kind: "ellipse", at: [0, 0.17, 0.05], radii: [0.13, 0.15], color: "#ffdca6", soft: 0.15 },
    { bone: "head", on: ["skin"], kind: "ellipse", at: [0, 0.05, 0.1], radii: [0.17, 0.065], color: "#ffdca6", soft: 0.2 },
    ...cheeks(["skin"], 0.215, 0.13, 0.17),
  ],
  eyes: eyes(0.135, 0.235, 0.17, "skin"), face: mouth(["skin"], 0.085, 0.31, 0.07), anchors: anchors(0.42, [0, 0.08, 0.34]),
  acting: { idle: { tail: { ry: [0, 0.1, 0.8] } }, speaking: { tail: { ry: [0, 0.15, 2] } }, celebrating: { tail: { ry: [0, 0.35, 5] } }, sad: { head: { rx: 0.12 } } },
} satisfies CharacterSpec;
export default rex;
