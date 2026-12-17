// Draw the original 120 × 90 paths at sprite resolution. The cards use
// the same flat palette and nearest-neighbour enlargement as Aule's face.
import { useLayoutEffect, useRef } from "preact/hooks";
import type { INTERESTS } from "../contracts/student.ts";

type Sketch = { body: string; ink: string; solid?: string; trail?: string };

// Give each card a different drawing while there is no remembered preference.
const sketches: Sketch[] = [
  // Saturn
  {
    body: "M88 41C86 18 54 12 39 32c-17 22 5 51 30 43 13-4 23-19 19-34Z",
    ink: "M43 61C19 73 8 70 19 59c4-5 9-8 16-13m52-12c27-12 34-6 12 10-17 13-43 25-62 31-28 8-31 0-24-9M28 68c20-6 64-27 76-38M43 43c1-6 7-12 12-13m-8 19 2-3m14 20 10-5M23 17l2 7 7 1-6 3-1 7-3-6-7-1 7-3zM93 63l2 6 5 1-5 2-1 6-2-5-5-2 5-2zM71 10l1 2m39 42 1 1M16 45l1-1",
  },
  // Paper plane
  {
    body: "M36 30Q73 23 114 11L91 65 70 49 55 62l2-23Z",
    ink: "M38 30q13 3 19 9l55-27-47 33-10 16m10-16 25 19m2-9 10-25M25 25l-9-4m10 10-14 1m16 5-6 4",
    trail: "M5 78c15-2 17-22 33-17s-2 22-8 12 10-21 21-22",
  },
  // A daisy
  {
    ink: "M56 83c-1-10 0-24 5-34M52 79C40 79 29 70 28 60c10 1 22 7 24 19Zm6-8c9-16 16-19 30-19-4 13-17 19-30 19ZM38 67l16 13m8-11 15-10M58 30c-5 5 2 13 9 10s6-13-2-13q-4 0-7 3Zm44-9 2 7 6 1-6 2-1 6-2-6-6-2 6-1Zm-8 46 5 3m-9 1 3 5M25 40l-6 2m9 5-4 5",
    body: "M55 29C40 5 56 2 63 23 68 0 85 8 72 27c20-17 28-1 6 6 24 2 18 18-4 8 17 19-1 24-8 4-5 19-20 16-11-3-22 15-27-3-5-6-21-7-11-21 5-7Z",
  },
  // Kite
  {
    body: "M47 25 92 10l13 37-44 19Z",
    ink: "M91 11Q73 39 61 66M47 25l58 22M58 63 45 29m16 37C39 95 20 45 7 77M23 64l-6-8-3 7 9 1 7 5 1-7-8 2Zm23 10-2-9-6 6 8 3 4 7 5-8-9 1ZM36 34l-16 6m23 1-9 5m66 16-14 8m13-2-5 4",
  },
  // Sailboat
  {
    body: "M23 62q25 3 77-4L85 74l-47 2Z M61 14 31 56l29-2Z",
    ink: "M61 8c0 14 2 39 0 53m1-51 16 5-15 4m4 4q10 10 21 28l-21 2Zm-34 43 47-3M14 77q11 8 21 0 11 9 23 0 11 7 21-1 9 6 20-2m-56 11q6 4 13 0m14 1 10-1M9 31q9-2 13 5 0-8 8-10m63-4q7-1 9 4 1-6 8-6",
  },
  // Mountain trail
  {
    body: "m9 74 36-53 19 28 17-22 30 43Q67 76 9 74Z",
    ink: "m31 42 9-1 4 8 5-10 9 1m14 1 8-3 6 6 2-6M46 72l17-23m-33 9-6 9m15-8-5 9m32-6 7-8M56 17C53 5 79 3 76 21q-4 11-15 6m3-23V2M49 9l-6-3m40 9 7-2M12 24q8 0 10 5 1-7 8-10M18 79l42-1m8 1 19-1",
  },
  // Crescent moon
  {
    body: "M79 13c-21 7-22 39 8 45q6 1 12-2c-19 38-76 18-65-21C39 17 61 6 79 13Z",
    ink: "m89 20 2 10 9 3-9 2-4 9-1-10-8-4 9-1ZM23 42l2 6 7 2-6 2-3 6-2-6-6-3 6-1ZM35 16l-3-6m-3 11-7-4m80 26h3m-49 20 2 2q4 3 9 3",
  },
  // Pear
  {
    body: "M54 24c-12 3-10 16-18 25C19 70 42 82 58 80c21 3 44-10 25-31-11-11-9-29-29-25Z",
    ink: "M57 28Q58 10 68 6m-9 15Q39 3 29 10q12 16 30 11Zm6-5q10-11 23-5-10 12-23 5ZM41 55q-5 6-2 10m6 5 2 1M94 34l8-6m-5 13 11-2M28 35l-9-4m8 11-5 2",
  },
  // A snail carrying its spiral
  {
    body: "M31 64C5 25 64 4 71 41q3 14-7 21-13 9-33 2Z",
    ink: "M30 63q-6 5-15 6 5 6 28 6l36-1c10 0 16-7 18-18 15-11-1-25-13-15-7 5-4 10-9 16q-5 6-14 7M44 46c1 7 12 4 10-3-4-14-23-5-16 10 5 10 24 7 25-6M86 38l-3-12m15 13 6-11M83 25c-6 2-6-8 0-6q5 3 0 6Zm22 3c-5 0-4-8 1-6q5 4-1 6ZM99 49l-6 1m-6-4h1M8 59l9-3m-5-7 4 1",
  },
  // Hot air balloon
  {
    body: "M51 64C42 52 15 33 39 14c17-14 53-6 48 19-3 14-15 22-21 31Z",
    ink: "M57 8Q31 24 55 63m6-55q22 15 1 55M34 42q23 7 48-2M29 30q30 6 57-2M52 65l2 7m10-8-1 8m-12 0 15-1-2 10-11 1ZM101 38l8-2M99 45l5 1M12 64h24m-21-1c-1-8 9-10 12-5q7-1 6 5",
  },
];

const favorites = {
  fútbol: {
    body: "M60 10c50 0 45 71-1 70C11 79 12 10 60 10Z",
    ink: "m52 31 16-1 6 16-12 10-15-9Zm0 0-9-12 11-9m14 20 11-12-9-7m4 35 17 2 4-12M62 56l-2 16 14 5m-14-5-14 5m1-30-18 3-4-11m4 11 4 14m58-16-3 14M43 19l-13 7m49-8 10 7M19 27l-9-6m8 14L6 33m94 19 9-5m-8 12 13-2",
    solid: "m52 31 16-1 6 16-12 10-15-9ZM43 19l11-9q6-1 16 1l9 7-15-3ZM46 77l14-5 14 5q-11 5-28 0Z",
  },
  vóley: {
    body: "M58 10c47-1 49 67 4 70C15 82 10 12 58 10Z",
    ink: "M60 45Q62 23 42 15M60 45q19 10 31-12M60 45Q41 49 44 76M55 11q18 10 17 34m-4-34q12 9 14 29M35 69Q30 43 59 34M28 56q2-21 26-31m37 20Q79 68 47 52m38 13q-24 11-41-3M15 33l-8-5m11 13-11 2m93 8 10 4m-10 5 5 6",
  },
  baile: {
    body: "M31 16q17 5 25 0c-1 21-3 60-22 59-15 0-6-29-3-59ZM85 16l-21 3q3 50 18 55c19 6 14-15 3-58Z",
    ink: "M36 17q-8 39 3 37 10-4 12-36M34 24l15 18M49 22 33 42m35-23q6 37 16 35 6-5-3-37m-10 8 14 15M81 23 73 41M27 65l14 7m-14 0 17-7m33 6 16-8m-15 0 13 10M23 37l-9-9m6 17-10-1m83-15 8-8m-5 14 11-2",
  },
  música: {
    body: "M42 25 86 12v13L43 38Zm0 33c-18-6-26 16-12 17 15 1 16-12 12-17Zm44-12c-20-4-23 17-10 17q14-2 10-17Z",
    ink: "m42 24 2 40m42-51 1 40M53 27l26-8M22 18l2 8 7 2-7 1-3 7-1-7-7-3 7-1zm71 46 2 6 6 1-5 2-2 6-2-6-6-1 6-2ZM14 49l-6-3m6 10-8 1m92-27 10-8m-8 16 12-2",
  },
  dibujo: {
    body: "M23 74 31 54 85 10Q90 6 98 17l3 6q-23 22-56 47Z",
    ink: "m31 54 9 1 1 8 7 1-3 6m-3-14 41-34m-36 41 42-35M75 18q10 4 16 14m-12-18q11 4 16 14M22 74Q7 86 35 80t39-1m-40-8-7-6-4 8zM51 22l-6-9m-2 15-8-3m38 34 13-5m-9 10 7 1",
  },
  videojuegos: {
    solid: "M37 36h6v6h6v6h-6v5h-6v-6h-6v-6h6ZM78 47a4 4 0 1 1-8 0 4 4 0 0 1 8 0M88 39a4 4 0 1 1-8 0 4 4 0 0 1 8 0",
    body: "M37 26c-14-1-21 28-21 41 0 14 11 11 19 1l10-12h32l10 13c10 12 21 6 16-9-2-18-11-40-23-35q-19 8-43 1Z",
    ink: "M57 47h5m-2-18q-2-13 10-13t9-10M16 33l-8-7m8 16-10-2m94-14 6-6m-3 13 11-3",
  },
  animales: {
    body: "M26 45 23 12q13 4 23 15 15-5 26-1L91 9q3 21 1 32c18 48-83 51-66 4Z",
    ink: "m30 32-2-12 10 10m42-1 7-10-1 14M39 46q3-7 8-1m23-2q4-6 8 1M54 51l9-1-4 5zM59 55q-3 10-10 5m10-5q3 11 11 4m-38-4L9 51m23 10-19 4m74-12 22-5m-22 12 25 4M54 26l2 8m6-8 1 6",
  },
  dinosaurios: {
    solid: "M85 22h6v6h-6ZM29 50l-1-9 10 6 1-12 10 7 5-12 6 12-12 4-10 3Z",
    body: "M11 42q10 17 30 4c15-13 24 6 26-17 2-19 23-21 34-12 13 11 1 17-12 16 1 13-3 24-12 29l1 13-13 1-1-9-13 1-3 8-13-1 2-12Q16 64 11 42Z",
    ink: "m29 50-1-9 10 6 1-12 10 7 5-12 6 12 4-4-3-12 6 3M89 25l1 1m9 4q-3 0-5-3M41 55l2-1m8-4 3 1m3 6 1-1M20 78l70 1m8-36 8 6m-12 2 4 6",
  },
  "el espacio": sketches[0],
  cocina: {
    body: "M20 40q39 4 81-2-5 23-29 31l-2 7H46l-1-6Q22 62 20 40Z",
    ink: "M23 48q36 4 75-3M45 70h25m-39 9 54 1M68 40l18-27q6-9 12-2t-6 11L75 40M36 32c12-9-5-9 1-19m12 17c13-10-6-9 2-23m10 22c10-7-2-8 4-14M13 32l-5-6m102 4-7 4",
  },
  cuentos: {
    body: "m13 23 5 48q23-6 43 5 22-10 43-6l4-49-8 4-2-7Q74 12 60 28 45 14 22 18v8Z",
    ink: "M60 28l1 47m-39-49 3 37q18-2 36 12 13-14 35-12l4-39M31 32q12-1 21 6m-20 3q10-1 19 5m-18 5 10 2m26-15q8-9 21-8m-21 16q11-7 19-6M70 54l9-4M60 14V5m-9 10-6-6m23 5 7-7",
  },
  inventos: {
    body: "M48 62C44 48 32 50 33 31 35 3 82 1 85 30c2 17-13 22-14 32Zm1 6 21-2-2 9-17 2Z",
    ink: "M55 62 49 36q10 12 19-1l-5 26M54 80q6 6 11-1M43 28q2-6 9-8M21 28 8 25m13 15L6 43m18 8-10 8M30 14l-8-8m69 11 11-8m-7 21 14-4M94 44l11 3m-18 8 9 9",
  },
} satisfies Record<(typeof INTERESTS)[number], Sketch>;

function draw(canvas: HTMLCanvasElement, sketch: Sketch) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const style = getComputedStyle(canvas);
  const body = new Path2D(sketch.body);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.save();
  ctx.scale(canvas.width / 120, canvas.height / 90);
  ctx.lineCap = ctx.lineJoin = "round";

  // A light upper edge and a shadow along the bottom, inside the silhouette.
  ctx.fillStyle = style.getPropertyValue("--wash");
  ctx.fill(body);
  ctx.save();
  ctx.clip(body);
  ctx.lineWidth = 8;
  ctx.translate(-3, -3);
  ctx.strokeStyle = style.color;
  ctx.globalAlpha = 0.34;
  ctx.stroke(body);
  ctx.translate(6, 6);
  ctx.strokeStyle = "white";
  ctx.globalAlpha = 0.5;
  ctx.stroke(body);
  ctx.restore();

  ctx.lineWidth = 3.6;
  ctx.strokeStyle = ctx.fillStyle = style.color;
  ctx.stroke(body);
  ctx.stroke(new Path2D(sketch.ink));
  if (sketch.solid) ctx.fill(new Path2D(sketch.solid));
  if (sketch.trail) {
    ctx.setLineDash([5, 6]);
    ctx.stroke(new Path2D(sketch.trail));
  }
  ctx.restore();
}

export function StudentSketch({ index, interest }: { index: number; interest?: (typeof INTERESTS)[number] }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const sketch = (interest && favorites[interest]) || sketches[index % sketches.length];
  useLayoutEffect(() => {
    if (ref.current) draw(ref.current, sketch);
  }, [sketch, index]);
  return <canvas ref={ref} className="student-sketch" width="40" height="30" aria-hidden="true" />;
}
