// Low copper body with webbed feet, broad slate duck bill and a flat paddle tail.
import type { CharacterSpec } from "wobnimo";
import { anchors, beadEyes, body, eye, mouth, oval, sides, taper } from "./model.ts";

export const platypus = {
  id: "platypus", name: "Platypus", tagline: "A copper platypus with webbed feet, a slate bill and a flat paddle tail",
  accent: "#b37847", frame: { target: 0.25, radius: 0.72 }, bound: { y: 0.25, radius: 0.9 },
  materials: { fur: { color: "#bf8249" }, cream: { color: "#f2cb97" }, bill: { color: "#766976" }, tail: { color: "#85563f" }, eye },
  bones: [body(0.76), { name: "paddle", parent: "body", pivot: [0, 0.13, -0.24], rest: { ry: 0.35, rz: -0.18 } }],
  parts: [
    oval("body", "fur", [0, 0.205, -0.05], [0.205, 0.156, 0.30]),
    oval("body", "cream", [0, 0.19, 0.14], [0.16, 0.135, 0.15]),
    oval("body", "fur", [0, 0.33, 0.18], [0.184, 0.158, 0.174]),
    oval("body", "bill", [0, 0.297, 0.365], [0.164, 0.047, 0.137]),
    oval("paddle", "tail", [0, 0.012, -0.195], [0.142, 0.054, 0.262], [-0.14, 0, 0]),
    ...sides.flatMap(s => [
      oval("body", "eye", [s * 0.07, 0.34, 0.39], [0.012, 0.008, 0.016]),
      ...[-0.19, 0.12].flatMap(z => [
        taper("body", "fur", [s * 0.14, 0.16, z], [s * 0.205, 0.059, z + 0.027], 0.055, 0.042),
        oval("body", "bill", [s * 0.22, 0.046, z + 0.067], [0.062, 0.028, 0.074]),
        ...[-0.05, 0, 0.05].map(x => taper("body", "bill", [s * 0.215, 0.049, z + 0.068], [s * 0.225 + x, 0.031, z + 0.152], 0.029, 0.007)),
      ]),
    ]),
  ],
  eyes: beadEyes(0.135, 0.384, 0.278, 0.039), face: mouth(0.293, 0.49, 0.103, "bill"),
  anchors: anchors([0, 0.48, 0.19], [0, 0.29, 0.49]),
  acting: { idle: { paddle: { ry: [0, 0.12, 1.0] } }, celebrating: { paddle: { ry: [0, 0.31, 4.8] } } },
} satisfies CharacterSpec;
export default platypus;
