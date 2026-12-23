// Peru's marvellous spatuletail: a round emerald bird with a violet crown, and two long tail plumes that end in
// violet rackets.
import type { CharacterSpec } from "wobnimo";
import { anchors, cheeks, coat, eyes, frameOf, oval, pair, shiny, sides, spring, taper } from "./model.ts";

export const hummingbird = {
  id: "hummingbird", name: "Hummingbird", tagline: "An emerald spatuletail with a violet crown and two racket plumes",
  accent: "#41a75d", frame: { target: 0.42, radius: 0.54 }, bound: { y: 0.42, radius: 0.78 },
  motion: { float: 0.07, hop: 0.12, squash: 1.1, snap: 1.3, snapLook: 0.5, talkSquash: 0.6 },
  materials: { green: coat("#2f9e58", "#9fe0b0"), wing: coat("#63c47f", "#c5f0ce"), violet: coat("#6a4fc4", "#b9a8ee"), stem: coat("#28523f", "#7ba890"), bill: shiny("#3a3240") },
  bones: [
    ...frameOf(0.5, [0, 0.32, 0.03]),
    { name: "lowerBill", parent: "head", pivot: [0, 0.121, 0.19], drive: { rx: [["talk", 0.35]] } },
    ...pair("wing", "body", [0.15, 0.32, -0.04], 0, {}, 0.5),
    ...pair("plume", "body", [0.05, 0.14, -0.1], 0, spring([0, -1, 0], 0.25, 0.5)),
  ],
  parts: [
    oval("body", "green", [0, 0.24, 0], [0.18, 0.18, 0.165]),
    ...sides.flatMap(s => {
      const wing = s < 0 ? "wingL" : "wingR", plume = s < 0 ? "plumeL" : "plumeR";
      return [
        oval(wing, "wing", [s * 0.17, 0.12, -0.04], [0.21, 0.075, 0.03], { rot: [0, 0, s * 0.72] }),
        oval(wing, "green", [s * 0.17, 0.035, -0.03], [0.18, 0.062, 0.03], { rot: [0, 0, s * 0.28] }),
        taper(plume, "stem", [0, 0, 0], [s * 0.2, -0.09, -0.04], 0.022, 0.013),
        taper(plume, "stem", [s * 0.2, -0.09, -0.04], [s * 0.3, -0.02, -0.04], 0.013, 0.013),
        oval(plume, "violet", [s * 0.335, 0.025, -0.04], [0.062, 0.062, 0.03]),
        oval("body", "bill", [s * 0.055, 0.062, 0.06], [0.026, 0.022, 0.034]),
      ];
    }),
    oval("head", "green", [0, 0.17, 0], [0.235, 0.205, 0.205], { blend: 0.05 }),
    taper("head", "bill", [0, 0.13, 0.17], [0, 0.135, 0.54], 0.03, 0.009),
    taper("lowerBill", "bill", [0, 0, 0], [0, 0.01, 0.25], 0.02, 0.007),
  ],
  paints: [
    { bone: "body", on: ["green"], kind: "ellipse", at: [0, 0.21, 0.03], radii: [0.125, 0.135], color: "#fff6dd", soft: 0.15 },
    { bone: "head", on: ["green"], kind: "sphere", at: [0, 0.4, 0.05], radius: 0.16, color: "#6a4fc4", soft: 0.15 },
    { bone: "head", on: ["green"], kind: "ellipse", at: [0, 0.035, 0.05], radii: [0.12, 0.07], color: "#3fd0c0", soft: 0.2 },
    ...cheeks(["green"], 0.185, 0.115, 0.13, 0.045),
  ],
  eyes: eyes(0.128, 0.19, 0.15, "green", 0.062), anchors: anchors(0.4, [0, 0.14, 0.42]),
  acting: {
    idle: { wingL: { rz: [0, 0.22, 5] }, wingR: { rz: [0, -0.22, 5] } },
    speaking: { wingL: { rz: [0, 0.26, 6] }, wingR: { rz: [0, -0.26, 6] } },
    celebrating: { wingL: { rz: [0, 0.4, 7] }, wingR: { rz: [0, -0.4, 7] } },
    sleeping: { wingL: { rz: 0.7 }, wingR: { rz: -0.7 } }, sad: { head: { rx: 0.12 } },
  },
} satisfies CharacterSpec;
export default hummingbird;
