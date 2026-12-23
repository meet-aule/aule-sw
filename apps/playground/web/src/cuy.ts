// Aule's face: a cuy with round glasses, as on Aule's first icon, for the wobnimo
// mascot the page already runs. A character is plain data: the engine makes
// it breathe, blink, talk and act out what the tutor is doing. Checked and
// drawn with `npx wobnimo check` and `npx wobnimo preview`.
//
// Units: the floor is y = 0, +y is up, +x is to the right as you look at the
// cuy, +z points at the camera. Angles are radians.

import type { CharacterSpec } from "wobnimo";
import { anchors, cheeks, coat, eyes, frameOf, mouth, oval, pair, shiny, sides, spring, taper, type Point } from "./characters/model.ts";

const white = "#fff6e8";
export const cuy = {
  id: "cuy",
  name: "Cuy",
  tagline: "A ginger cuy with a tousled tuft, a white blaze and round glasses",
  accent: "#9a5b2e",
  frame: { target: 0.35, radius: 0.47 },
  bound: { y: 0.37, radius: 0.62 },
  // Soft: it squashes when it lands and bounces as it talks.
  motion: { hop: 0.14, squash: 1.5, snap: 1, talkSquash: 0.7 },

  materials: {
    fur: coat("#d9802f", "#f5c79a"),
    light: coat(white, "#ffffff"),
    pink: coat("#f0959c", "#ffd3d8"),
    nose: shiny("#d9737a"),
    // Brown, not black, and thin: the eyes are what is dark on this face.
    rims: { color: "#4a2a1e", f0: 0.03, spec: 0.1, shininess: 20, rim: 0.1, gloss: 0.1 },
  },

  // A round head on a small sitting body; the ears and the tuft spring.
  bones: [
    ...frameOf(0.1, [0, 0.17, 0.03]),
    ...pair("ear", "head", [0.25, 0.3, -0.02], 0.95, spring([0, 1, 0], 0.1, 0.5)),
    { name: "tuft", parent: "head", pivot: [0, 0.425, 0.03], ...spring([0, 1, 0], 0.12, 0.4) },
    ...pair("arm", "body", [0.12, 0.2, 0.13], 0, {}, 0.8),
  ],

  parts: [
    oval("body", "fur", [0, 0.16, -0.02], [0.285, 0.165, 0.225]),
    oval("head", "fur", [0, 0.225, 0], [0.3, 0.22, 0.24], { blend: 0.1 }),
    oval("head", "fur", [0, 0.14, 0.06], [0.285, 0.15, 0.195], { blend: 0.08 }),
    // The muzzle, two soft pads under the nose.
    ...sides.map(s => oval("head", "light", [s * 0.045, 0.108, 0.22], [0.072, 0.055, 0.055], { blend: 0.02 })),
    oval("head", "nose", [0, 0.152, 0.268], [0.03, 0.021, 0.018]),
    ...sides.flatMap(s => [
      oval("body", "pink", [s * 0.13, 0.036, 0.17], [0.072, 0.037, 0.085]),
      oval(s < 0 ? "armL" : "armR", "light", [s * 0.0, -0.07, 0.085], [0.05, 0.045, 0.05]),
      // Petal ears that hang out to the sides.
      oval(s < 0 ? "earL" : "earR", "fur", [0, 0.045, 0], [0.078, 0.09, 0.035]),
      oval(s < 0 ? "earL" : "earR", "pink", [0, 0.045, 0.022], [0.052, 0.062, 0.024]),
    ]),
    // The tuft: three locks of the white blaze, each its own way.
    taper("tuft", "light", [0, -0.02, 0], [-0.075, 0.075, 0.03], 0.042, 0.016),
    taper("tuft", "light", [0, -0.02, 0], [0.01, 0.115, 0.01], 0.045, 0.016),
    taper("tuft", "light", [0, -0.02, 0], [0.09, 0.06, 0.03], 0.042, 0.016),
    // The glasses: a ring before each eye, wider than it, and the bridge between them.
    ...sides.map(s => ({ bone: "head", shape: "frame" as const, at: [s * 0.132, 0.25, 0.252] as Point, rot: [0, s * 0.18, 0] as Point,
      half: [0.092, 0.092] as [number, number], corner: 0.092, width: 0.009, depth: 0.01, material: "rims" })),
    { bone: "head", shape: "capsule", from: [-0.04, 0.26, 0.262], to: [0.04, 0.26, 0.262], radius: 0.01, material: "rims" },
  ],

  paints: [
    // The white blaze, up from the muzzle to the tuft, and white round the eyes, where the lenses are.
    { bone: "head", on: ["fur"], kind: "ellipse", at: [0, 0.1, 0.05], radii: [0.19, 0.1], color: white, soft: 0.12 },
    { bone: "head", on: ["fur"], kind: "ellipse", at: [0, 0.36, 0], radii: [0.05, 0.18], color: white, soft: 0.12 },
    { bone: "body", on: ["fur"], kind: "ellipse", at: [0, 0.12, 0.02], radii: [0.13, 0.1], color: white, soft: 0.15 },
    ...sides.map(s => ({ bone: "head", on: ["fur"], kind: "ellipse" as const, at: [s * 0.132, 0.25, 0.03] as Point, radii: [0.086, 0.086] as [number, number], color: white, soft: 0.08 })),
    ...cheeks(["fur"], 0.232, 0.125, 0.17, 0.058),
  ],

  eyes: eyes(0.13, 0.248, 0.172, "fur", 0.072),
  face: mouth(["light", "fur"], 0.094, 0.278, 0.07),
  anchors: { ...anchors(0.46, [0, 0.08, 0.3]), ear: { bone: "earL", at: [0, 0.06, 0] } },

  // The ears say most of it: up to listen, down when sad or asleep.
  acting: {
    thinking: { body: { rz: 0.08 }, earL: { rz: [0, 0.08, 1.2, 0] } },
    listening: { earL: { rz: -0.7 }, earR: { rz: 0.7 } },
    speaking: { earL: { rz: [0, 0.1, 2.2, 0] }, earR: { rz: [0, 0.1, 2.2, 1.5] } },
    sleeping: { earL: { rz: 0.35, rx: 0.3 }, earR: { rz: -0.35, rx: 0.3 }, body: { rx: 0.08 } },
    sad: { earL: { rz: 0.45, rx: 0.4 }, earR: { rz: -0.45, rx: 0.4 } },
    surprised: { earL: { rz: -0.85 }, earR: { rz: 0.85 } },
    celebrating: { earL: { rz: [-0.2, 0.3, 5, 0] }, earR: { rz: [0.2, 0.3, 5, 3.14] } },
    error: { earL: { rz: [0.2, 0.15, 10, 0] }, earR: { rz: [-0.2, 0.15, 10, 1] } },
    happy: { earL: { rz: [-0.3, 0.25, 4, 0] }, earR: { rz: [0.3, 0.25, 4, 2] } },
  },
} satisfies CharacterSpec;

export default cuy;
