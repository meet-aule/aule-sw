// A green hovering bird with a needle bill, white breast and raised flight feathers.
import type { CharacterSpec } from "wobnimo";
import { anchors, beadEyes, body, eye, oval, sides, taper } from "./model.ts";

export const hummingbird = {
  id: "hummingbird", name: "Hummingbird", tagline: "A hovering emerald hummingbird with a long black bill",
  accent: "#41a75d", frame: { target: 0.39, radius: 0.72 }, bound: { y: 0.39, radius: 0.9 },
  materials: { green: { color: "#31964b" }, lime: { color: "#9acf49" }, emerald: { color: "#227e62" }, breast: { color: "#ffefbd" }, bill: { color: "#383140" }, eye },
  bones: [body(0.69), { name: "lowerBill", parent: "body", pivot: [0, 0.48, 0.198], drive: { rx: [["talk", 0.31]] } }, ...sides.map(s => ({
    name: s < 0 ? "wingL" : "wingR", parent: "body", pivot: [s * 0.097, 0.38, -0.04] as [number, number, number],
  }))],
  motion: { float: 0.05, hop: 0.13, squash: 0.78, talkSquash: 0.6 },
  parts: [
    oval("body", "green", [0, 0.31, -0.037], [0.13, 0.19, 0.19], [-0.58, 0, 0]),
    oval("body", "breast", [0, 0.307, 0.06], [0.118, 0.148, 0.115], [-0.55, 0, 0]),
    oval("body", "lime", [0, 0.475, 0.085], [0.145, 0.13, 0.147]),
    taper("body", "bill", [0, 0.481, 0.198], [0, 0.49, 0.535], 0.038, 0.005),
    taper("lowerBill", "bill", [0, -0.012, 0], [0, 0.002, 0.307], 0.026, 0.004),
    ...[-0.062, 0, 0.062].map((x, i) =>
      taper("body", i === 1 ? "lime" : "green", [0, 0.224, -0.12], [x, 0.12, -0.43], 0.051, 0.006)),
    ...sides.flatMap(s => {
      const wing = s < 0 ? "wingL" : "wingR";
      return [
        taper(wing, "emerald", [0, 0, 0], [s * 0.29, 0.33, -0.14], 0.088, 0.012),
        ...[0, 0.068, 0.136].map((z, i) =>
          taper(wing, i === 1 ? "green" : "lime", [s * 0.048, 0.08, -0.014], [s * (0.35 - z * 0.5), 0.34 - z, -0.13 - z], 0.052, 0.005)),
        oval("body", "bill", [s * 0.053, 0.174, 0.029], [0.023, 0.026, 0.032]),
      ];
    }),
  ],
  eyes: beadEyes(0.115, 0.503, 0.159, 0.035),
  anchors: anchors([0, 0.61, 0.085], [0, 0.48, 0.40]),
  acting: { idle: { wingL: { rz: [0, 0.14, 2.5] }, wingR: { rz: [0, -0.14, 2.5] } },
    speaking: { wingL: { rz: [0, 0.19, 4.4] }, wingR: { rz: [0, -0.19, 4.4] } } },
} satisfies CharacterSpec;
export default hummingbird;
