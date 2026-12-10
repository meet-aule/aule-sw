// Character geometry uses the same units as the cuy: +y up, +z towards the camera.
import type { CharacterSpec, PartSpec } from "wobnimo";

type Point = [number, number, number];
export const sides = [-1, 1] as const;

export function oval(bone: string, material: string, at: Point, radii: Point, rot?: Point): PartSpec {
  return { shape: "ellipsoid", bone, material, at, radii, rot };
}

export function taper(bone: string, material: string, from: Point, to: Point, r1: number, r2: number): PartSpec {
  return { shape: "roundCone", bone, material, from, to, r1, r2 };
}

export function body(turn: number): CharacterSpec["bones"][number] {
  return { name: "body", pivot: [0, 0, 0], rest: { ry: turn }, drive: { rx: [["pitch", -0.3]], ry: [["yaw", 0.45]], rz: [["roll", 0.3]] } };
}

export function beadEyes(x: number, y: number, z: number, radius = 0.04): CharacterSpec["eyes"] {
  return { kind: "bead", bone: "body", at: [[-x, y, z], [x, y, z]], radii: [radius, radius * 1.13, radius], material: "eye" };
}

export const eye = { color: "#29202a", gloss: 0.9, spec: 1.15 };

export function mouth(y: number, z: number, width: number, material: string): CharacterSpec["face"] {
  return { kind: "mouth", bone: "body", on: [material], at: [0, y, z], width, color: "#66353d", tongue: "#f48a89" };
}

export function anchors(top: Point, lip: Point): CharacterSpec["anchors"] {
  return {
    top: { bone: "body", at: top }, mouth: { bone: "body", at: lip },
    ear: { bone: "body", at: [-0.12, top[1] - 0.08, top[2]] }, feet: { bone: "root", at: [0, 0.02, 0] },
  };
}
