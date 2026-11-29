// Translates between authored visuals and the editable scenes in the board contract.
const MAX_SIDE = 50;

export function sceneOf(visual) {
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
  if (["fraction_bars", "fraction_circle"].includes(visual.kind) && visual.fractions.length > 0 && visual.fractions.length <= 4) {
    const rows = visual.fractions.map(f => [f.numerator, f.denominator]);
    if (rows.every(([n, d]) => Number.isInteger(n) && Number.isInteger(d) && n >= 0 && n <= d && d >= 1 && d <= 12)) {
      return { kind: visual.kind === "fraction_circle" ? "circles" : "bars", rows };
    }
  }
  return null;
}

export function visualOf(scene, existing) {
  if (scene?.kind === "diagram") return scene;
  if (scene?.kind === "perimeter") return validPerimeter(scene) ? scene : null;
  if (scene?.kind === "rectangle") return { ...existing, kind: "rectangle", width: scene.width, height: scene.height, unit: "cm" };
  if (scene?.kind !== "bars" && scene?.kind !== "circles") return null;
  return {
    ...existing,
    kind: scene.kind === "circles" ? "fraction_circle" : "fraction_bars",
    fractions: scene.rows.map(([numerator, denominator], i) => ({
      ...(existing?.fractions?.[i] ?? { labelled: false }), numerator, denominator,
    })),
  };
}

export function changedDiagramParts(scene, previousScene) {
  if (scene?.kind !== "diagram") return [];
  const previous = previousScene?.kind === "diagram" ? previousScene.items : [];
  return scene.items.filter(item =>
    JSON.stringify(item) !== JSON.stringify(previous.find(old => old.part === item.part))).map(item => item.part);
}

export function validPerimeter({ startWidth, startHeight, width, height, unit }) {
  return [startWidth, startHeight, width, height].every(n => Number.isInteger(n) && n >= 1 && n <= MAX_SIDE) &&
    ["cm", "m"].includes(unit) && startWidth + startHeight === width + height;
}

// Both sides must stay within the one-to-fifty-unit range of the board contract.
export function perimeterWidths({ startWidth, startHeight }) {
  const sum = startWidth + startHeight;
  return { min: Math.max(1, sum - MAX_SIDE), max: Math.min(MAX_SIDE, sum - 1) };
}

export function resizePerimeter(scene, width) {
  if (scene?.kind !== "perimeter" || !Number.isInteger(width)) return scene;
  const { min, max } = perimeterWidths(scene);
  if (width < min || width > max || width === scene.width) return scene;
  return { ...scene, width, height: scene.startWidth + scene.startHeight - width };
}
