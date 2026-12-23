// A sky-blue swimmer with a long soft snout and, above it all, an amber sail with plum rays.
import type { CharacterSpec } from "wobnimo";
import { anchors, cheeks, coat, eyes, frameOf, mouth, oval, sides, spring, taper } from "./model.ts";

export const spinosaurus = {
  id: "spinosaurus", name: "Spinosaurus", tagline: "A blue long-snouted dinosaur with a tall amber sail",
  accent: "#4384ba", frame: { target: 0.41, radius: 0.52 }, bound: { y: 0.4, radius: 0.72 },
  motion: { hop: 0.12, squash: 1.3, talkSquash: 0.6 },
  materials: { blue: coat("#4d9ad2", "#b5dcf5"), sail: coat("#f2993a", "#ffd9a0"), ray: coat("#a34768", "#dd9ab0"), claw: coat("#fff0d5", "#ffffff"), nostril: { color: "#28537a" } },
  bones: [
    ...frameOf(0.5, [0, 0.27, 0.1]),
    { name: "sail", parent: "body", pivot: [0, 0.3, -0.12], rest: { ry: 0.42 }, ...spring([0, 1, 0], 0.3, 0.18) },
    { name: "tail", parent: "body", pivot: [0, 0.14, -0.14], ...spring([-0.8, 0.2, -0.5], 0.25) },
  ],
  parts: [
    oval("body", "blue", [0, 0.18, -0.04], [0.19, 0.175, 0.21]),
    ...sides.flatMap(s => [
      ...([[0.13, 0.12], [0.16, -0.12]] as const).map(([x, z]) => oval("body", "blue", [s * x, 0.055, z], [0.072, 0.06, 0.088], { blend: 0.03 })),
      ...[-0.03, 0.03].map(x => oval("body", "claw", [s * 0.13 + x, 0.028, 0.2], [0.02, 0.019, 0.02])),
    ]),
    oval("sail", "sail", [0, 0.13, -0.08], [0.035, 0.36, 0.3]),
    ...[-0.95, -0.55, -0.15, 0.25, 0.65].flatMap(a => sides.map(s =>
      taper("sail", "ray", [s * 0.03, 0.05, -0.08], [s * 0.012, 0.13 + Math.cos(a) * 0.335, -0.08 - Math.sin(a) * 0.29], 0.013, 0.016))),
    taper("tail", "blue", [0, 0, 0], [-0.24, -0.02, -0.12], 0.11, 0.065, 0.06),
    taper("tail", "blue", [-0.24, -0.02, -0.12], [-0.38, 0.11, -0.14], 0.065, 0.022, 0.03),
    oval("head", "blue", [0, 0.18, 0.02], [0.225, 0.185, 0.195], { blend: 0.05 }),
    oval("head", "blue", [0, 0.105, 0.2], [0.125, 0.085, 0.19], { blend: 0.07 }),
    oval("head", "blue", [0, 0.115, 0.34], [0.108, 0.078, 0.075], { blend: 0.04 }),
    ...sides.map(s => oval("head", "nostril", [s * 0.042, 0.178, 0.385], [0.014, 0.011, 0.012])),
  ],
  paints: [
    { bone: "body", on: ["blue"], kind: "ellipse", at: [0, 0.14, 0.03], radii: [0.12, 0.13], color: "#ffe9bd", soft: 0.15 },
    { bone: "head", on: ["blue"], kind: "ellipse", at: [0, 0.045, 0.1], radii: [0.13, 0.05], color: "#ffe9bd", soft: 0.2 },
    ...cheeks(["blue"], 0.185, 0.125, 0.14, 0.045),
  ],
  eyes: eyes(0.13, 0.22, 0.155, "blue", 0.058), face: mouth(["blue"], 0.085, 0.405, 0.06), anchors: anchors(0.4, [0, 0.08, 0.44]),
  acting: { idle: { tail: { ry: [0, 0.1, 0.9] } }, listening: { sail: { rz: 0.06 } }, speaking: { sail: { rz: [0, 0.04, 2.4] } }, celebrating: { tail: { ry: [0, 0.35, 5] } }, sad: { head: { rx: 0.12 }, sail: { rx: -0.25 } } },
} satisfies CharacterSpec;
export default spinosaurus;
