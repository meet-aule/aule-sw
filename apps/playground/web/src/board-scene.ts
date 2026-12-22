// Translates between authored visuals and the editable scenes in the board contract.
import type { BoardScene, Visual } from "./board-types.ts";

const MAX_SIDE = 50;

export function sceneOf(visual: Visual): BoardScene | null {
  if (visual.kind === "perimeter") {
    if (!validPerimeter(visual)) throw new Error("Invalid equal-perimeter comparison");
    const { kind, startWidth, startHeight, width, height, unit } = visual;
    return { kind, startWidth, startHeight, width, height, unit };
  }
  if (visual.kind === "diagram") return visual;
  if (visual.kind === "rectangle" && visual.unit === "cm" &&
      [visual.width, visual.height].every(n => Number.isInteger(n) && n > 0 && n <= MAX_SIDE)) {
    return { kind: "rectangle", width: visual.width, height: visual.height };
  }
  if ((visual.kind === "fraction_bars" || visual.kind === "fraction_circle") && visual.fractions.length > 0 && visual.fractions.length <= 4) {
    const rows = visual.fractions.map((f): [number, number] => [f.numerator, f.denominator]);
    if (rows.every(([n, d]) => Number.isInteger(n) && Number.isInteger(d) && n >= 0 && n <= d && d >= 1 && d <= 12)) {
      return { kind: visual.kind === "fraction_circle" ? "circles" : "bars", rows };
    }
  }
  return null;
}

// A bar or circle the scene adds has its fraction written only when the tutor says so (`labelled`):
// without a word on it, the fraction may be what the student is asked.
export function visualOf(scene: BoardScene | null | undefined, existing: Visual | null, labelled = false): Visual | null {
  if (scene?.kind === "diagram") return scene;
  if (scene?.kind === "perimeter") return validPerimeter(scene) ? scene : null;
  if (scene?.kind === "rectangle") return { ...existing, kind: "rectangle", width: scene.width, height: scene.height, unit: "cm" };
  if (scene?.kind !== "bars" && scene?.kind !== "circles") return null;
  const fractions = existing && "fractions" in existing ? existing.fractions : undefined;
  const authored: { title?: string } | null = existing;
  return {
    ...authored,
    kind: scene.kind === "circles" ? "fraction_circle" : "fraction_bars",
    fractions: scene.rows.map(([numerator, denominator], i) => ({
      ...(fractions?.[i] ?? { labelled }), numerator, denominator,
    })),
  };
}

export function changedDiagramParts(scene: BoardScene | null, previousScene?: BoardScene | null) {
  if (scene?.kind !== "diagram") return [];
  const previous = previousScene?.kind === "diagram" ? previousScene.items : [];
  return scene.items.filter(item =>
    JSON.stringify(item) !== JSON.stringify(previous.find(old => old.part === item.part))).map(item => item.part);
}

export function validPerimeter({ startWidth, startHeight, width, height, unit }: Visual<"perimeter">) {
  return [startWidth, startHeight, width, height].every(n => Number.isInteger(n) && n >= 1 && n <= MAX_SIDE) &&
    ["cm", "m"].includes(unit) && startWidth + startHeight === width + height;
}

// Both sides must stay within the one-to-fifty-unit range of the board contract.
export function perimeterWidths({ startWidth, startHeight }: Pick<Visual<"perimeter">, "startWidth" | "startHeight">) {
  const sum = startWidth + startHeight;
  return { min: Math.max(1, sum - MAX_SIDE), max: Math.min(MAX_SIDE, sum - 1) };
}

export function resizePerimeter(scene: BoardScene | null, width: number) {
  if (scene?.kind !== "perimeter" || !Number.isInteger(width)) return scene;
  const { min, max } = perimeterWidths(scene);
  if (width < min || width > max || width === scene.width) return scene;
  return { ...scene, width, height: scene.startWidth + scene.startHeight - width };
}
