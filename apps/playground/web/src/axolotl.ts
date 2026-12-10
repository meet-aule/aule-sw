// Three branching coral gills on each side, a broad head and a finned swimming tail.
import type { CharacterSpec, PartSpec } from "wobnimo";

function gills(side: number): PartSpec[] {
  const bone = side < 0 ? "gillsL" : "gillsR";
  return [-0.54, 0.12, 0.80].flatMap(angle => {
    const point = (distance: number, fringe = 0): [number, number, number] => [
      side * (Math.cos(angle) * distance - Math.sin(angle) * fringe),
      Math.sin(angle) * distance + Math.cos(angle) * fringe,
      0,
    ];
    const branches: PartSpec[] = [
      { bone, shape: "roundCone", from: point(0), to: point(0.24), r1: 0.035, r2: 0.014, material: "gill" },
    ];
    for (const distance of [0.095, 0.16]) {
      for (const fringe of [-0.05, 0.05]) {
        branches.push({ bone, shape: "roundCone", from: point(distance), to: point(distance + 0.05, fringe),
          r1: 0.022, r2: 0.012, material: "fringe" });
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
  frame: { target: 0.26, radius: 0.64 },
  bound: { y: 0.27, radius: 0.75 },
  motion: { hop: 0.12, squash: 1.25, talkSquash: 0.55 },
  materials: {
    eye: { color: "#352635", gloss: 0.8, spec: 1.25 },
    skin: { color: "#ffc4c7", gloss: 0.3, spec: 0.45, sss: 0.14 },
    gill: { color: "#c64266", gloss: 0.28 },
    fringe: { color: "#ed7498", gloss: 0.2 },
  },
  bones: [
    { name: "body", pivot: [0, 0, 0], drive: { rx: [["pitch", -0.5]], ry: [["yaw", 0.6]], rz: [["roll", 0.4]] } },
    { name: "gillsL", parent: "body", pivot: [-0.24, 0.34, 0.12] },
    { name: "gillsR", parent: "body", pivot: [0.24, 0.34, 0.12] },
    { name: "tail", parent: "body", pivot: [0, 0.13, -0.22] },
  ],
  parts: [
    { bone: "body", shape: "ellipsoid", at: [0, 0.15, -0.06], radii: [0.185, 0.135, 0.31], material: "skin" },
    { bone: "body", shape: "ellipsoid", at: [0, 0.30, 0.17], radii: [0.28, 0.17, 0.20], blend: 0.04, material: "skin" },
    ...[-1, 1].flatMap<PartSpec>(side => [
      { bone: "body", shape: "ellipsoid", at: [side * 0.17, 0.052, 0.16], radii: [0.065, 0.052, 0.11], material: "skin" },
      { bone: "body", shape: "ellipsoid", at: [side * 0.14, 0.045, -0.21], radii: [0.065, 0.045, 0.1], material: "skin" },
      ...gills(side),
    ]),
    { bone: "tail", shape: "roundCone", from: [0, 0, 0], to: [0.20, 0.065, -0.22], r1: 0.10, r2: 0.045, material: "skin" },
    { bone: "tail", shape: "ellipsoid", at: [0.19, 0.09, -0.20], rot: [0, -0.73, 0], radii: [0.036, 0.078, 0.18], material: "fringe" },
  ],
  eyes: { kind: "bead", bone: "body", at: [[-0.135, 0.335, 0.337], [0.135, 0.335, 0.337]], radii: [0.033, 0.039, 0.029], material: "eye" },
  face: { kind: "mouth", bone: "body", on: ["skin"], at: [0, 0.279, 0.368], width: 0.083, color: "#733e4e", tongue: "#f68a9b" },
  anchors: {
    top: { bone: "body", at: [0, 0.47, 0.18] },
    mouth: { bone: "body", at: [0, 0.279, 0.37] },
    ear: { bone: "gillsL", at: [-0.1, 0.05, 0] },
    feet: { bone: "root", at: [0, 0.01, 0.16] },
  },
  acting: {
    idle: { tail: { ry: [0, 0.12, 1.4, 0] } },
    listening: { gillsL: { rz: -0.13 }, gillsR: { rz: 0.13 } },
    speaking: { gillsL: { rz: [0, 0.08, 3.3, 0] }, gillsR: { rz: [0, -0.08, 3.3, 0] } },
    celebrating: { tail: { ry: [0.05, 0.38, 6, 0] } },
    sleeping: { gillsL: { rz: 0.18 }, gillsR: { rz: -0.18 } },
  },
} satisfies CharacterSpec;

export default axolotl;
