// Broad brick-red skull, cream jaw with teeth, tiny two-finger arms and heavy hindlegs.
import type { CharacterSpec } from "wobnimo";
import { anchors, beadEyes, body, eye, mouth, oval, sides, taper } from "./model.ts";

export const rex = {
  id: "rex", name: "T. rex", tagline: "A red tyrannosaur with a broad jaw and tiny arms",
  accent: "#ce5c38", frame: { target: 0.40, radius: 0.72 }, bound: { y: 0.36, radius: 0.91 },
  materials: { skin: { color: "#e46b40" }, markings: { color: "#a23d38" }, cream: { color: "#ffce88" }, tooth: { color: "#fff0d5" }, eye },
  bones: [body(0.73), { name: "tail", parent: "body", pivot: [0, 0.28, -0.17] }],
  parts: [
    oval("body", "skin", [0, 0.31, -0.02], [0.20, 0.22, 0.27]),
    oval("body", "cream", [0, 0.28, 0.12], [0.16, 0.18, 0.16]),
    taper("body", "skin", [0, 0.38, 0.07], [0, 0.60, 0.14], 0.16, 0.15),
    oval("body", "skin", [0, 0.64, 0.17], [0.205, 0.175, 0.20]),
    { shape: "roundBox", bone: "body", material: "skin", at: [0, 0.626, 0.32], half: [0.175, 0.09, 0.14], round: 0.037 },
    oval("body", "cream", [0, 0.535, 0.30], [0.17, 0.048, 0.17]),
    taper("tail", "skin", [0, 0, 0], [-0.07, -0.005, -0.27], 0.14, 0.069),
    taper("tail", "skin", [-0.07, -0.005, -0.27], [-0.15, 0.085, -0.47], 0.069, 0.011),
    ...sides.flatMap(s => [
      oval("body", "skin", [s * 0.151, 0.198, -0.06], [0.103, 0.164, 0.126]),
      oval("body", "skin", [s * 0.153, 0.054, 0.026], [0.091, 0.055, 0.116]),
      taper("body", "skin", [s * 0.156, 0.428, 0.122], [s * 0.23, 0.372, 0.179], 0.043, 0.027),
      taper("body", "cream", [s * 0.23, 0.372, 0.179], [s * 0.24, 0.388, 0.227], 0.026, 0.009),
      taper("body", "tooth", [s * 0.145, 0.582, 0.397], [s * 0.142, 0.529, 0.394], 0.022, 0.001),
      taper("body", "tooth", [s * 0.169, 0.583, 0.308], [s * 0.167, 0.545, 0.310], 0.016, 0.001),
      oval("body", "markings", [s * 0.16, 0.696, 0.057], [0.032, 0.035, 0.042]),
      oval("body", "markings", [s * 0.177, 0.35, -0.096], [0.025, 0.037, 0.043]),
    ]),
  ],
  eyes: beadEyes(0.154, 0.709, 0.426), face: mouth(0.545, 0.465, 0.06, "cream"),
  anchors: anchors([0, 0.81, 0.18], [0, 0.55, 0.46]),
  acting: { idle: { tail: { ry: [0, 0.13, 0.8] } }, speaking: { tail: { ry: [0, 0.22, 2] } } },
} satisfies CharacterSpec;
export default rex;
