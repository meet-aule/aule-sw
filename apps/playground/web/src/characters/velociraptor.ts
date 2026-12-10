// A light runner with a blue feather crest and fan, winged forearms and curved sickle toes.
import type { CharacterSpec } from "wobnimo";
import { anchors, beadEyes, body, eye, mouth, oval, sides, taper } from "./model.ts";

export const velociraptor = {
  id: "velociraptor", name: "Velociraptor", tagline: "An amber feathered runner with a swept blue crest",
  accent: "#367fc3", frame: { target: 0.33, radius: 0.74 }, bound: { y: 0.32, radius: 0.94 },
  materials: { plumage: { color: "#eea348" }, crest: { color: "#3587cb" }, blue: { color: "#354987" }, belly: { color: "#ffe1a8" }, talon: { color: "#554b55" }, eye },
  bones: [body(0.73), { name: "tail", parent: "body", pivot: [0, 0.31, -0.15] }],
  parts: [
    oval("body", "plumage", [0, 0.32, -0.02], [0.13, 0.15, 0.24]),
    taper("body", "plumage", [0, 0.36, 0.10], [0, 0.52, 0.19], 0.11, 0.092),
    oval("body", "plumage", [0, 0.54, 0.23], [0.137, 0.133, 0.16]),
    oval("body", "plumage", [0, 0.536, 0.342], [0.106, 0.061, 0.13]),
    oval("body", "belly", [0, 0.488, 0.335], [0.096, 0.042, 0.128]),
    taper("tail", "plumage", [0, 0, 0], [-0.066, 0.055, -0.34], 0.086, 0.034),
    ...[-0.09, 0, 0.09].map((x, i) =>
      taper("tail", i === 1 ? "blue" : "crest", [-0.056, 0.05, -0.28], [-0.095 + x, 0.12 + i * 0.026, -0.50], 0.052, 0.005)),
    ...[-0.072, 0, 0.072].map((x, i) =>
      taper("body", i === 1 ? "blue" : "crest", [x, 0.641, 0.19], [x * 1.35, 0.689 + i * 0.014, -0.027], 0.047, 0.004)),
    ...sides.flatMap(s => [
      taper("body", "plumage", [s * 0.10, 0.29, -0.053], [s * 0.14, 0.16, -0.014], 0.076, 0.044),
      taper("body", "plumage", [s * 0.14, 0.16, -0.014], [s * 0.14, 0.067, -0.09], 0.046, 0.031),
      oval("body", "plumage", [s * 0.14, 0.043, -0.006], [0.046, 0.034, 0.09]),
      taper("body", "talon", [s * 0.12, 0.049, 0.036], [s * 0.117, 0.105, 0.072], 0.024, 0.015),
      taper("body", "talon", [s * 0.117, 0.105, 0.072], [s * 0.116, 0.079, 0.099], 0.015, 0.003),
      taper("body", "plumage", [s * 0.10, 0.385, 0.086], [s * 0.206, 0.31, 0.138], 0.05, 0.03),
      ...[0, 0.053, 0.10].map((z, i) =>
        taper("body", i === 1 ? "blue" : "crest", [s * 0.16, 0.35, 0.10], [s * (0.251 + z / 2), 0.255, z], 0.033, 0.004)),
    ]),
  ],
  eyes: beadEyes(0.108, 0.586, 0.303, 0.038), face: mouth(0.495, 0.46, 0.047, "belly"),
  anchors: anchors([0, 0.69, 0.19], [0, 0.50, 0.45]),
  acting: { idle: { tail: { ry: [0, 0.14, 1.6] } }, celebrating: { tail: { ry: [0, 0.4, 5] } } },
} satisfies CharacterSpec;
export default velociraptor;
