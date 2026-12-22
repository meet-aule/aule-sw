// A map with places on it. The maps, the places and their positions are content:
// the server gives them to the page from the content package (/board-maps.json,
// contracts/content/maps.v1.schema.json), and without them the page tells the
// tutor it draws no maps. The tutor names places, never where they are: a place
// the page does not know is an error.
// Each place has a dot and, beside it, a number in a ring; its name is in a list
// next to the map, so that names never cover each other and a child can answer
// by voice («el 2»). With `route`, an arrow goes from each place to the next.
import type { Visual } from "../board-types.ts";
import { wordsIn } from "../i18n.ts";
import { fitted, GREY, H, INK, rounded, SPACE, STROKE, text, textWidth, TYPE, W } from "./design.ts";
import { marker, MARKER_RADIUS } from "./label-image.ts";
import { named } from "./reveal.ts";
import type { Frame } from "./types.ts";

const LEGEND = 300;
const GAP = 28;
const NOTE = TYPE.floor;
const DOT = 6;
// Land, apart from the white of the sea.
const LAND = "#eee";
// A route, over the borders and under an arrow's head of 20 (the head grows with the line).
const ROUTE = 2.5;
// Around several places, South America is drawn closer: this many degrees of
// air round them, and never fewer than this from south to north.
const AIR = 3;
const LEAST_SPAN = 16;

/** What the page needs of the content's maps: all but the reviewed routes, which are the tutor's. */
export type Maps = {
  maps: Partial<Record<Visual<"map">["map"], { es: string; en: string; frame: [number, number, number, number]; outline: string }>>;
  places: { es: string; en: string; at: [number, number] }[];
  countries: [string, string, number, number, number][];
  outlines: Record<string, { grid: number; path: string; highlight?: string }>;
};

let maps: Maps | null = null;
export const setMaps = (loaded: Maps | null) => { maps = loaded; };
export const hasMaps = () => maps !== null;

/** Asks the server for the maps, once. Without them the lesson goes on, and the tutor is told so. */
export async function loadMaps() {
  if (maps) return;
  try {
    const response = await fetch("/board-maps.json");
    if (response.ok) setMaps(await response.json() as Maps | null);
  } catch { /* Asked again in the next session. */ }
}

type Place = { name: string; longitude: number; latitude: number };
type Bounds = { west: number; south: number; east: number; north: number };
type Point = { x: number; y: number };

const plain = (name: string) => name.normalize("NFD").replace(/\p{M}/gu, "").trim().toLowerCase();

function found(places: Maps["places"], name: string, language?: string): Place {
  const place = places.find(({ es, en }) => plain(es) === plain(name) || plain(en) === plain(name));
  if (!place) throw new Error("map: a place the map does not know");
  const { es, en, at: [longitude, latitude] } = place;
  return { name: language === "en" ? en : es, longitude, latitude };
}

function frameOf(map: Visual<"map">["map"], frame: [number, number, number, number], places: Place[], shape: number): Bounds {
  const [west, south, east, north] = frame;
  const whole = { west, south, east, north };
  if (places.some((p) => p.longitude < west || p.longitude > east || p.latitude < south || p.latitude > north)) {
    throw new Error("map: a place outside the map");
  }
  if (map !== "south_america" || places.length < 2) return whole;
  const longitudes = places.map((p) => p.longitude), latitudes = places.map((p) => p.latitude);
  // Moved inside the whole map rather than cut by its edge.
  const span = (low: number, high: number, from: number, to: number, least: number) => {
    const size = Math.min(to - from, Math.max(LEAST_SPAN, least, high - low + 2 * AIR));
    const start = Math.min(to - size, Math.max(from, (low + high - size) / 2));
    return [start, start + size];
  };
  const [s, n] = span(Math.min(...latitudes), Math.max(...latitudes), south, north, 0);
  // As wide as the room beside the names lets it be: a coast alone says little of where it is.
  const [w, e] = span(Math.min(...longitudes), Math.max(...longitudes), west, east, (n - s) * shape);
  return { west: w, south: s, east: e, north: n };
}

const apart = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/** How far a point is from the stretch between two others. */
function fromStretch(p: Point, a: Point, b: Point) {
  const length = apart(a, b);
  if (!length) return apart(p, a);
  const along = Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / length ** 2));
  return apart(p, { x: a.x + along * (b.x - a.x), y: a.y + along * (b.y - a.y) });
}

/** Where each place's ring goes: near its dot, clear of the other rings and dots, and of the route when it can be. */
function ringsOf(dots: Point[], route: boolean, box: { left: number; top: number; right: number; bottom: number }) {
  const rings: Point[] = [];
  for (const dot of dots) {
    let best: Point | null = null, cost = Infinity;
    for (let distance = MARKER_RADIUS + DOT + 6; distance <= 260; distance += 14) {
      for (let k = 0; k < 24; k += 1) {
        // From the left, where Peru has the sea.
        const turn = Math.PI + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * (Math.PI / 12);
        const ring = { x: dot.x + distance * Math.cos(turn), y: dot.y + distance * Math.sin(turn) };
        const edge = MARKER_RADIUS + 3;
        if (ring.x < box.left + edge || ring.x > box.right - edge || ring.y < box.top + edge || ring.y > box.bottom - edge) continue;
        if (rings.some((other) => apart(ring, other) < 2 * MARKER_RADIUS + 6) || dots.some((other) => apart(ring, other) < MARKER_RADIUS + DOT + 3)) continue;
        const crossed = route ? dots.slice(1).filter((to, i) => fromStretch(ring, dots[i], to) < MARKER_RADIUS + 4).length : 0;
        const tangled = rings.filter((other, i) => fromStretch(other, dot, ring) < MARKER_RADIUS + 2 || fromStretch(ring, dots[i], other) < MARKER_RADIUS + 2).length;
        const price = distance + 60 * crossed + 200 * tangled + k * 0.5;
        if (price < cost) [best, cost] = [ring, price];
      }
    }
    if (!best) throw new Error("map: no room for a place's number");
    rings.push(best);
  }
  return rings;
}

export function map(v: Visual<"map">, { top, language }: Frame) {
  const chosen = maps?.maps[v.map], outline = chosen && maps?.outlines[chosen.outline];
  if (!maps || !outline) throw new Error("map: not among the maps this page has");
  const places = (v.places ?? []).map((name) => found(maps!.places, name, language));
  const listed = v.hideNames ? [] : places;
  const world = v.map === "world";
  // The names go beside a tall map, and under the world's.
  const rows = Math.ceil(listed.length / 2);
  const under = NOTE * 1.5 + (world ? rows * TYPE.floor * 1.6 : 0);
  const room = { width: W - 2 * SPACE.edge - (listed.length && !world ? LEGEND + GAP : 0), height: H - top - SPACE.edge - under };
  const bounds = frameOf(v.map, chosen.frame, places, room.width / room.height);
  // A degree of longitude is shorter the farther it is from the equator.
  const narrow = world ? 1 : Math.cos((((bounds.south + bounds.north) / 2) * Math.PI) / 180);
  const scale = Math.min(room.width / ((bounds.east - bounds.west) * narrow), room.height / (bounds.north - bounds.south));
  const width = (bounds.east - bounds.west) * narrow * scale, height = (bounds.north - bounds.south) * scale;
  const left = SPACE.edge + (room.width - width) / 2;
  const at = ({ longitude, latitude }: Omit<Place, "name">): Point => ({
    x: left + (longitude - bounds.west) * narrow * scale, y: top + (bounds.north - latitude) * scale,
  });
  const { grid, path, highlight } = outline;
  let out = `<svg x="${rounded(left)}" y="${rounded(top)}" width="${rounded(width)}" height="${rounded(height)}" ` +
    `viewBox="${[bounds.west, -bounds.north, bounds.east - bounds.west, bounds.north - bounds.south].map((n) => rounded(n / grid)).join(" ")}" preserveAspectRatio="none">` +
    `<path d="${path}" fill="${LAND}" stroke="${GREY}" stroke-width="${STROKE.hair}" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>` +
    (!highlight ? "" : `<path d="${highlight}" fill="none" stroke="${INK}" stroke-width="${STROKE.regular}" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`) + "</svg>" +
    `<rect x="${rounded(left)}" y="${rounded(top)}" width="${rounded(width)}" height="${rounded(height)}" fill="none" stroke="${INK}" stroke-width="${STROKE.thin}"/>`;

  const dots = places.map(at);
  const box = { left, top, right: left + width, bottom: top + height };
  const rings = ringsOf(dots, Boolean(v.route), box);
  if (!world && !v.hideNames) out += countries(maps.countries, at, dots, rings, Boolean(v.route), box, language);
  if (v.route) {
    dots.slice(1).forEach((to, i) => {
      const from = dots[i], length = apart(from, to);
      if (length <= 2 * DOT) return;
      const end = { x: to.x - ((to.x - from.x) * (DOT + 2)) / length, y: to.y - ((to.y - from.y) * (DOT + 2)) / length };
      out += `<line x1="${rounded(from.x)}" y1="${rounded(from.y)}" x2="${rounded(end.x)}" y2="${rounded(end.y)}" stroke="${INK}" stroke-width="${ROUTE}"` +
        // A stretch shorter than its arrow's head is a plain line.
        `${length > 40 ? ' marker-end="url(#arrow)"' : ""}/>`;
    });
  }
  dots.forEach((dot, i) => {
    out += `<line x1="${rounded(dot.x)}" y1="${rounded(dot.y)}" x2="${rounded(rings[i].x)}" y2="${rounded(rings[i].y)}" stroke="${INK}" stroke-width="${STROKE.hair}"/>`;
  });
  dots.forEach((dot, i) => {
    out += `<circle cx="${rounded(dot.x)}" cy="${rounded(dot.y)}" r="${DOT}" fill="${INK}"/>` +
      `<g data-marker="${i}">${marker(Number(rounded(rings[i].x)), Number(rounded(rings[i].y)), i + 1)}</g>`;
  });

  const lines = listed.map((place, i) => `${i + 1}. ${place.name}`);
  if (world) {
    const column = (W - 2 * SPACE.edge) / 2;
    const size = Math.min(TYPE.label, ...lines.map((words) => fitted(words, TYPE.floor * 1.25, column - 12, TYPE.floor)));
    lines.forEach((words, i) => {
      out += text(SPACE.edge + Math.floor(i / rows) * column, rounded1(top + height + ((i % rows) + 1) * TYPE.floor * 1.55), words, { size, anchor: "start", weight: 600, room: column - 12 });
    });
  } else if (lines.length) {
    const start = left + width + GAP, space = W - SPACE.edge - start;
    const step = Math.min(TYPE.label * 1.5, height / lines.length);
    const size = Math.min(TYPE.label, step / 1.25, ...lines.map((words) => fitted(words, TYPE.label, space, TYPE.floor)));
    const first = top + (height - step * lines.length) / 2;
    lines.forEach((words, i) => {
      out += text(start, rounded1(first + (i + 0.5) * step + 0.35 * size), words, { size, anchor: "start", weight: 600, room: space });
    });
  }
  // The outlines are today's: a map for history says so.
  const note = wordsIn(language, "session.board_map_borders");
  out += text(W - SPACE.edge, H - SPACE.edge + 4, note, { size: NOTE, anchor: "end", room: W - 2 * SPACE.edge });

  const said = places.map((place, i) => v.hideNames ? String(i + 1) : wordsIn(language, "session.board_marker", { number: i + 1, label: place.name }));
  const description = [language === "en" ? chosen.en : chosen.es, ...(said.length ? [wordsIn(language, "session.board_markers", { markers: said.join("; ") })] : []), note];
  return { body: out, description: named(v, language, description) };
}

const rounded1 = (n: number) => Math.round(n * 10) / 10;

/** The countries' names where each fits, clear of the places, their numbers, the route and each other. */
function countries(known: Maps["countries"], at: (p: Omit<Place, "name">) => Point, dots: Point[], rings: Point[], route: boolean,
  box: { left: number; top: number; right: number; bottom: number }, language?: string) {
  const size = TYPE.floor;
  const written: { left: number; right: number; y: number }[] = [];
  let out = "";
  for (const [es, en, longitude, latitude, wide] of known) {
    const name = language === "en" ? en : es;
    const { x, y } = at({ longitude, latitude });
    const half = textWidth(name, size) / 2 + 4;
    // A name wider than its country would name its neighbour too.
    if (2 * half > at({ longitude: longitude + wide, latitude }).x - x) continue;
    if (x - half < box.left || x + half > box.right || y - size < box.top || y + size > box.bottom) continue;
    // The name's middle and ends, against what is round.
    const along = [-1, -0.5, 0, 0.5, 1].map((k) => ({ x: x + k * half, y }));
    const near = (reach: number, distance: (p: Point) => number) => along.some((p) => distance(p) < reach);
    if (rings.some((ring, i) => near(MARKER_RADIUS + size / 2 + 2, (p) => apart(p, ring)) || near(size / 2 + 2, (p) => fromStretch(p, dots[i], ring)))) continue;
    if (dots.some((dot) => near(DOT + size / 2 + 2, (p) => apart(p, dot)))) continue;
    if (route && dots.slice(1).some((to, i) => near(size / 2 + 3, (p) => fromStretch(p, dots[i], to)))) continue;
    if (written.some((other) => Math.abs(other.y - y) < size * 1.2 && other.left < x + half && other.right > x - half)) continue;
    written.push({ left: x - half, right: x + half, y });
    out += text(rounded1(x), rounded1(y + 0.35 * size), name, { size });
  }
  return out;
}
