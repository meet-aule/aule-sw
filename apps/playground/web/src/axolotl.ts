// Three branching coral gills on each side, a broad head and a finned swimming tail.
import type { CharacterSpec, PartSpec } from "wobnimo";
import { anchors, cheeks, coat, eyes, frameOf, mouth, oval, sides, spring, taper, type Point } from "./characters/model.ts";

function gills(side: number): PartSpec[] {
  const bone = side < 0 ? "gillsL" : "gillsR";
  return [-0.54, 0.12, 0.80].flatMap(angle => {
    const point = (distance: number, fringe = 0): [number, number, number] => [
      side * (Math.cos(angle) * distance - Math.sin(angle) * fringe),
      Math.sin(angle) * distance + Math.cos(angle) * fringe,
      0,
    ];
    const branches: PartSpec[] = [
      { bone, shape: "roundCone", from: point(0), to: point(0.23), r1: 0.045, r2: 0.022, material: "gill" },
    ];
    for (const distance of [0.095, 0.16]) {
      for (const fringe of [-0.05, 0.05]) {
        branches.push({ bone, shape: "roundCone", from: point(distance), to: point(distance + 0.05, fringe),
          r1: 0.028, r2: 0.018, material: "fringe" });
      }
    }
    return branches;
  });
}

export const axolotl = {
  id: "axolotl",
  name: "Axolotl",
  tagline: "A pink axolotl with six coral gills and a curved swimming tail",
  accent: "#d95479",
  frame: { target: 0.31, radius: 0.53 },
  bound: { y: 0.27, radius: 0.75 },
  motion: { hop: 0.12, squash: 1.25, talkSquash: 0.55 },
  materials: {
    skin: coat("#f7a8b0", "#ffe0e2"),
    gill: coat("#c93f68", "#f08aa5"),
    fringe: coat("#ee6f96", "#ffc0d2"),
  },
  bones: [
    ...frameOf(0.12, [0, 0.17, 0.06]),
    { name: "gillsL", parent: "head", pivot: [-0.25, 0.19, -0.02], ...spring([-1, 0, 0], 0.2, 0.3) },
    { name: "gillsR", parent: "head", pivot: [0.25, 0.19, -0.02], ...spring([1, 0, 0], 0.2, 0.3) },
    { name: "tail", parent: "body", pivot: [0.08, 0.11, -0.14], ...spring([0.8, 0.4, -0.3], 0.25) },
  ],
  parts: [
    oval("body", "skin", [0, 0.13, -0.02], [0.17, 0.13, 0.18]),
    ...sides.flatMap(side => [
      oval("body", "skin", [side * 0.14, 0.045, 0.15], [0.062, 0.045, 0.085], { blend: 0.02 }),
      ...gills(side),
    ]),
    taper("tail", "skin", [0, 0, 0], [0.2, 0.0, -0.04], 0.1, 0.06, 0.05),
    taper("tail", "skin", [0.2, 0.0, -0.04], [0.33, 0.1, -0.04], 0.06, 0.02, 0.03),
    oval("tail", "fringe", [0.22, 0.05, -0.05], [0.16, 0.075, 0.024], { rot: [0, 0, 0.55] }),
    oval("head", "skin", [0, 0.18, 0], [0.295, 0.2, 0.215], { blend: 0.04 }),
    oval("head", "skin", [0, 0.115, 0.07], [0.245, 0.13, 0.17], { blend: 0.08 }),
  ],
  paints: [
    { bone: "body", on: ["skin"], kind: "ellipse", at: [0, 0.1, 0.02], radii: [0.11, 0.1], color: "#fff0ea", soft: 0.2 },
    ...cheeks(["skin"], 0.21, 0.115, 0.155, 0.055),
    ...([[-0.1, 0.345], [0.02, 0.37], [0.11, 0.33]] as const).map(([x, y]) => (
      { bone: "head", on: ["skin"], kind: "ellipse" as const, at: [x, y, 0] as Point, radii: [0.017, 0.013] as [number, number], color: "#d96a86", soft: 0.1 })),
  ],
  eyes: eyes(0.15, 0.19, 0.165, "skin", 0.064, "#35202c"),
  face: mouth(["skin"], 0.105, 0.24, 0.085),
  anchors: { ...anchors(0.42, [0, 0.1, 0.27]), ear: { bone: "gillsL", at: [-0.1, 0.05, 0] } },
  acting: {
    idle: { tail: { ry: [0, 0.12, 1.4, 0] } },
    listening: { gillsL: { rz: -0.13 }, gillsR: { rz: 0.13 } },
    speaking: { gillsL: { rz: [0, 0.08, 3.3, 0] }, gillsR: { rz: [0, -0.08, 3.3, 0] } },
    celebrating: { tail: { ry: [0.05, 0.38, 6, 0] } },
    sleeping: { gillsL: { rz: 0.18 }, gillsR: { rz: -0.18 } },
  },
} satisfies CharacterSpec;

export default axolotl;
