// Seven painted sail rays rise above a blue back; the long narrow snout has a rounded tip.
import type { CharacterSpec } from "wobnimo";
import { anchors, beadEyes, body, eye, oval, sides, taper } from "./model.ts";

const hips = [0.13, 0.10] as const;
export const spinosaurus = {
  id: "spinosaurus", name: "Spinosaurus", tagline: "A blue long-snouted dinosaur with a tall amber sail",
  accent: "#4384ba", frame: { target: 0.39, radius: 0.78 }, bound: { y: 0.37, radius: 1.0 },
  materials: { blue: { color: "#589ac8" }, stripe: { color: "#96526a" }, sail: { color: "#f3a046" }, cream: { color: "#f3d49a" }, eye },
  bones: [body(0.58), { name: "jaw", parent: "body", pivot: [0, 0.476, 0.324], drive: { rx: [["talk", 0.27]] } }, { name: "tail", parent: "body", pivot: [0, 0.30, -0.24] }],
  parts: [
    oval("body", "blue", [0, 0.30, -0.04], [0.17, 0.15, 0.35]),
    oval("body", "cream", [0, 0.26, 0.105], [0.138, 0.108, 0.22]),
    oval("body", "sail", [0, 0.44, -0.07], [0.042, 0.295, 0.30], [-0.1, 0, 0]),
    ...[-0.27, -0.19, -0.10, 0, 0.093, 0.167].flatMap(z => {
      const y = 0.44 + 0.295 * Math.sqrt(1 - ((z + 0.07) / 0.30) ** 2);
      return sides.map(s => taper("body", "stripe", [s * 0.041, 0.43, -0.07 + (z + 0.07) * 0.53], [s * 0.012, y, z], 0.014, 0.011));
    }),
    taper("body", "blue", [0, 0.36, 0.19], [0, 0.49, 0.31], 0.12, 0.104),
    oval("body", "blue", [0, 0.51, 0.33], [0.12, 0.11, 0.14]),
    oval("jaw", "cream", [0, -0.013, 0.136], [0.086, 0.04, 0.175]),
    oval("body", "blue", [0, 0.513, 0.47], [0.084, 0.045, 0.177]),
    oval("body", "blue", [0, 0.525, 0.59], [0.074, 0.047, 0.06]),
    taper("tail", "blue", [0, 0, 0], [-0.06, 0, -0.27], 0.117, 0.057),
    taper("tail", "blue", [-0.06, 0, -0.27], [-0.13, 0.09, -0.45], 0.057, 0.008),
    ...sides.flatMap(s => [-0.17, 0.19].flatMap((z, leg) => [
      taper("body", "blue", [s * hips[leg], 0.25, z], [s * 0.15, 0.071, z + 0.015], leg === 0 ? 0.078 : 0.05, 0.043),
      oval("body", "blue", [s * 0.15, 0.044, z + 0.059], [0.058, 0.043, 0.09]),
    ])),
  ],
  eyes: beadEyes(0.084, 0.575, 0.392, 0.031),
  anchors: anchors([0, 0.74, -0.07], [0, 0.48, 0.64]),
  acting: { listening: { tail: { ry: -0.16 } }, speaking: { tail: { ry: [0, 0.15, 1.4] } } },
} satisfies CharacterSpec;
export default spinosaurus;
