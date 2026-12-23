// The board's maps (web/src/visuals/map.ts).
import assert from "node:assert/strict";
import { test } from "node:test";

import type { Visual } from "../web/src/board-types.ts";
import { readBoardMaps } from "../src/board-maps.ts";
import { renderVisual } from "../web/src/visuals.ts";
import { setMaps } from "../web/src/visuals/maps.ts";
import { MAPS } from "./support/maps.ts";

setMaps(MAPS);

type Map = Visual<"map">;
const rings = (svg: string) => [...svg.matchAll(/<g data-marker="\d+"><circle cx="([^"]+)" cy="([^"]+)" r="([^"]+)"/g)].map((m) => ({ x: +m[1], y: +m[2], r: +m[3] }));
const dots = (svg: string) => [...svg.matchAll(/<circle cx="([^"]+)" cy="([^"]+)" r="6"/g)].map((m) => ({ x: +m[1], y: +m[2] }));
const route: Map = { kind: "map", map: "south_america", places: ["Isla Once", "Villa Cinco", "Cabo Cuatro", "Puerto Uno"], route: true };

test("the page gets the maps without the reviewed routes, and none when the package has none", () => {
  assert.deepEqual(Object.keys(MAPS).sort(), ["countries", "divisions", "maps", "outlines", "physical", "places"]);
  assert.equal(readBoardMaps(""), null);
  assert.equal(readBoardMaps("/nowhere"), null);
  setMaps(null);
  assert.throws(() => renderVisual(route), /not among the maps/);
  setMaps(MAPS);
});

test("a map puts each place where it is, north up and east to the right", () => {
  const [north, port, south, east] = dots(renderVisual({ kind: "map", map: "peru", places: ["Valle Nueve", "Puerto Uno", "Punta Diez", "Río Ocho"] }));
  assert.ok(north.y < port.y && port.y < south.y);
  assert.ok(east.x > port.x && south.x > port.x);
});

test("a route joins its places in order, and only when asked for", () => {
  const arrows = (svg: string) => svg.split('stroke-width="2.5"').length - 1;
  const spread: Map = { ...route, places: ["Isla Once", "Villa Cinco", "Faro Doce"] };
  assert.equal(arrows(renderVisual(spread)), 2);
  assert.equal(arrows(renderVisual({ ...route, route: undefined })), 0);
});

test("stops too near each other are also drawn closer, each with one number and every stretch with its arrow", () => {
  const svg = renderVisual(route), heads = svg.split('marker-end="url(#arrow)"').length - 1;
  assert.deepEqual([...svg.matchAll(/data-marker="(\d+)"/g)].map((m) => m[1]).sort(), ["0", "1", "2", "3"]);
  // The one between the two groups of stops is on both maps.
  assert.equal(heads, 4);
  const [far, first, second, third] = [...svg.matchAll(/data-marker="(\d+)"><circle cx="([^"]+)"/g)].sort((a, b) => +a[1] - +b[1]).map((m) => +m[2]);
  assert.ok(Math.min(first, second, third) > far);
  // The whole route near together, or no route, is one map.
  const one = (visual: Map) => renderVisual(visual).split('fill="#eee"').length - 1;
  assert.equal(one(route), 2);
  assert.equal(one({ ...route, places: ["Villa Cinco", "Cabo Cuatro", "Puerto Uno"] }), 1);
  assert.equal(one({ ...route, route: undefined }), 1);
});

test("places close together keep their numbers apart, and off every dot", () => {
  const near: Map = { kind: "map", map: "peru", places: ["Puerto Uno", "Puerto Dos", "Bahía Tres", "Cabo Cuatro", "Villa Cinco", "Monte Seis", "Lago Siete", "Punta Diez"], route: true };
  for (const visual of [route, near, { ...near, title: "Un título largo que ocupa dos líneas de la pizarra porque lo dice todo aquí" }]) {
    const svg = renderVisual(visual), placed = rings(svg), points = dots(svg);
    assert.equal(placed.length, visual.places!.length);
    placed.forEach((a, i) => {
      placed.slice(i + 1).forEach((b) => assert.ok(Math.hypot(a.x - b.x, a.y - b.y) > a.r + b.r));
      points.forEach((p) => assert.ok(Math.hypot(a.x - p.x, a.y - p.y) > a.r + 6));
      assert.ok(a.x > a.r && a.x < 800 - a.r && a.y > a.r && a.y < 480 - a.r);
    });
  }
});

test("a map that asks which place is which names none, on the board or to a screen reader", () => {
  const svg = renderVisual({ kind: "map", map: "peru", places: ["Monte Seis", "Punta Diez"], hideNames: true });
  assert.doesNotMatch(svg, /Monte Seis|Punta Diez/);
  assert.match(svg, />1</);
  assert.match(renderVisual({ kind: "map", map: "peru", places: ["Monte Seis", "Punta Diez"] }), />1\. Monte Seis</);
});

test("a map says its borders are today's, and names places in the session's language", () => {
  const visual: Map = { kind: "map", map: "world", places: ["City Thirteen", "Torre Catorce"] };
  assert.match(renderVisual(visual, undefined, "es"), />1\. Ciudad Trece<.*>2\. Torre Catorce<.*>Con las fronteras de hoy</s);
  assert.match(renderVisual(visual, undefined, "en"), />1\. City Thirteen<.*>2\. Tower Fourteen<.*>With today(?:'|&#39;)s borders</s);
});

test("a place the page does not know, or outside the map, is not drawn anywhere", () => {
  assert.throws(() => renderVisual({ kind: "map", map: "peru", places: ["Atlántida"] }), /does not know/);
  assert.throws(() => renderVisual({ kind: "map", map: "peru", places: ["Ciudad Trece"] }), /outside/);
});

test("Peru by departments numbers and lists them all, and credits the boundaries", () => {
  const svg = renderVisual({ kind: "map", map: "peru", divided: true });
  assert.match(svg, />1<.*>2<.*>1\. Región Norte<.*>2\. Región Sur</s);
  assert.match(svg, />Límites: IGN y OCHA, 2020</);
  assert.doesNotMatch(renderVisual({ kind: "map", map: "peru" }), /Región|IGN/);
});

test("the departments the tutor names are shaded, numbered and listed in its order", () => {
  const shaded = (svg: string) => svg.split('fill="#c4c4c4"').length - 1;
  const two: Map = { kind: "map", map: "peru", divisions: ["region sur", "Región Norte"] };
  const svg = renderVisual(two);
  assert.equal(shaded(svg), 2);
  assert.match(svg, />1\. Región Sur<.*>2\. Región Norte</s);
  const [south, north] = dots(svg);
  assert.ok(north.y < south.y);
  const asked = renderVisual({ ...two, hideNames: true });
  assert.equal(shaded(asked), 2);
  assert.doesNotMatch(asked, /Región/);
});

test("a department is drawn close, with its provinces", () => {
  const svg = renderVisual({ kind: "map", map: "peru", area: "Región Norte" });
  assert.match(svg, />1\. Provincia Alta<.*>2\. Provincia Baja</s);
  // One too small for its number has it beside, in a ring.
  assert.match(renderVisual({ kind: "map", map: "peru", area: "Región Sur" }), /r="15"[^>]*\/><text[^>]*>1</);
  assert.doesNotMatch(svg, /Provincia Sola|>Región/);
  assert.match(renderVisual({ kind: "map", map: "peru", area: "Región Norte", divisions: ["Provincia Baja"] }), />1\. Provincia Baja</);
});

test("a department or province the page does not know, or without the package's divisions, is not drawn", () => {
  assert.throws(() => renderVisual({ kind: "map", map: "peru", area: "Atlántida" }), /does not know/);
  assert.throws(() => renderVisual({ kind: "map", map: "peru", area: "Región Sur", divisions: ["Provincia Alta"] }), /does not know/);
  setMaps({ ...MAPS, divisions: undefined });
  assert.throws(() => renderVisual({ kind: "map", map: "peru", divided: true }), /no departments/);
  setMaps(MAPS);
});

test("Peru's relief says what altitude each shade is, and its rivers go under the numbers of those named", () => {
  const relief: Map = { kind: "map", map: "peru", relief: true };
  const plainRelief = renderVisual(relief);
  assert.match(plainRelief, />Altitud \(m\):<.*>0 a 500<.*>500 a 2000<.*>más de 2000</s);
  assert.equal(rings(plainRelief).length, 0);
  const named = renderVisual({ ...relief, rivers: ["Río Corto", "rio largo"] });
  assert.match(named, />1\. Río Corto<.*>2\. Río Largo</s);
  // Only those two have the wide line.
  assert.equal([...named.matchAll(/stroke-linecap="round" vector-effect="non-scaling-stroke" stroke-width="3"/g)].length, 2);
  // Rivers alone leave the land flat, and a quiz names none.
  const quiz = renderVisual({ kind: "map", map: "peru", rivers: ["Río Largo"], hideNames: true });
  assert.doesNotMatch(quiz, /#929292|#d4d4d4|Río Largo|Altitud/);
  assert.throws(() => renderVisual({ ...relief, rivers: ["Nilo"] }), /a river the map does not know/);
  assert.equal(rings(renderVisual({ ...relief, places: ["Puerto Uno"] })).length, 1);
});
