// What Aule's mascots share. They are one family with the cuy: a big head on a small body, large dark eyes
// set low and wide, pink cheeks, and a matt coat, since a gloss breaks into blotches once drawn in pixels.
// Character geometry uses the same units as the cuy: +y up, +z towards the camera.
import type { CharacterSpec, MaterialSpec, PaintSpec, PartSpec } from "wobnimo";

export type Point = [number, number, number];
export const sides = [-1, 1] as const;

export function oval(bone: string, material: string, at: Point, radii: Point, more: { rot?: Point; blend?: number } = {}): PartSpec {
  return { shape: "ellipsoid", bone, material, at, radii, ...more };
}

export function taper(bone: string, material: string, from: Point, to: Point, r1: number, r2: number, blend = 0): PartSpec {
  return { shape: "roundCone", bone, material, from, to, r1, r2, blend };
}

/** A coat like the cuy's: matt, with a soft light under it. */
export function coat(color: string, light: string): MaterialSpec {
  return { color, f0: 0.015, spec: 0.06, shininess: 6, rim: 0.3, sheen: 0.2, gloss: 0, sss: 0.15, sssColor: light };
}

/** What is wet or hard on a face: a nose, a claw, a bill. */
export function shiny(color: string): MaterialSpec {
  return { color, f0: 0.05, spec: 0.7, shininess: 90, rim: 0.25, gloss: 0.45 };
}

/** The body, turned `turn` so that a tail or a snout is seen, and the head on it, which looks around. */
export function frameOf(turn: number, neck: Point): CharacterSpec["bones"] {
  return [
    { name: "body", pivot: [0, 0, 0], rest: { ry: turn }, drive: { rx: [["pitch", -0.1]], ry: [["yaw", 0.25]], rz: [["roll", 0.3]] } },
    { name: "head", parent: "body", pivot: neck, drive: { rx: [["pitch", -0.35]], ry: [["yaw", 0.4]], rz: [["roll", 0.4]] } },
  ];
}

/** A pair of springy or waving limbs: `L` and `R` of `name`, mirrored. */
export function pair(name: string, parent: string, [x, y, z]: Point, tilt: number, more: Partial<CharacterSpec["bones"][number]> = {}, flap = 0): CharacterSpec["bones"] {
  return sides.map(s => ({
    name: name + (s < 0 ? "L" : "R"), parent, pivot: [s * x, y, z] as Point, rest: { rz: -s * tilt },
    ...(flap ? { drive: { rz: [["flap", s * flap]] } } : {}), ...more,
  }));
}

export const spring = (axis: Point, length = 0.12, maxAngle = 0.4) => ({ jiggle: { axis, length, freq: 3, damping: 0.2, maxAngle } });

export function eyes(x: number, y: number, z: number, lid: string, radius = 0.062, iris = "#2a1a14"): CharacterSpec["eyes"] {
  return { kind: "ball", bone: "head", at: [[-x, y, z], [x, y, z]], radius, iris, irisSize: 0.94, pupilSize: 0.62, lid };
}

export function cheeks(on: string[], x: number, y: number, z: number, radius = 0.05): PaintSpec[] {
  return sides.map(s => ({ bone: "head", on, kind: "sphere", at: [s * x, y, z], radius, color: "#ff8f8f", soft: 0.5, opacity: 0.75 }));
}

export function mouth(on: string[], y: number, z: number, width = 0.06): CharacterSpec["face"] {
  return { kind: "mouth", bone: "head", on, at: [0, y, z], width, color: "#3a1512", tongue: "#ff8fa3" };
}

/** `top` and `lip` are in the head's space. */
export function anchors(top: number, lip: Point) {
  return {
    top: { bone: "head", at: [0.14, top, 0.05] }, mouth: { bone: "head", at: lip },
    ear: { bone: "head", at: [-0.26, 0.2, 0] }, feet: { bone: "root", at: [0, 0.02, 0.15] },
  } satisfies CharacterSpec["anchors"];
}
