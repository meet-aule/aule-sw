// A map with places on it. The maps, the places and their positions are content:
// the server gives them to the page from the content package (/board-maps.json,
// contracts/content/maps.v1.schema.json), and without them the page tells the
// tutor it draws no maps. The tutor names places, never where they are: a place
// the page does not know is an error.
// Each place has a dot and, beside it, a number in a ring; its name is in a list
// next to the map, so that names never cover each other and a child can answer
// by voice («el 2»). With `route`, an arrow goes from each place to the next.
// Peru can also be drawn by departments, or one department by provinces; those
// the tutor names are shaded and numbered as places are, and with none named
// every one has its number, as in a school atlas.
import type { Visual } from "../board-types.ts";
import { wordsIn } from "../i18n.ts";
import { fitted, GREY, H, INK, rounded, SPACE, STROKE, text, textWidth, TYPE, W } from "./design.ts";
import { marker, MARKER_RADIUS } from "./label-image.ts";
import { boardMaps, type Maps } from "./maps.ts";
import { named } from "./reveal.ts";
import type { Frame } from "./types.ts";

const LEGEND = 300;
const GAP = 28;
const NOTE = TYPE.floor;
const DOT = 6;
// Land, apart from the white of the sea.
const LAND = "#eee";
// The departments or provinces the tutor names, apart from the rest on the device's greys too.
const SHADED = "#c4c4c4";
// Air round a department drawn alone, as a share of its size.
const MARGIN = 0.04;
// A plain number on each of many departments or provinces, and its ring where it does not fit inside.
const NUMBER = TYPE.floor;
const SMALL_RING = 15;
// The list of more names than this takes two columns.
const COLUMN = 13;
const TWO_COLUMNS = 440;
// A route, over the borders and under an arrow's head of 20 (the head grows with the line).
const ROUTE = 2.5;
// Around several places, South America is drawn closer: this many degrees of
// air round them, and never fewer than this from south to north.
const AIR = 3;
const LEAST_SPAN = 16;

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

type Divisions = NonNullable<Maps["divisions"]>;
type Division = Pick<Divisions["departments"][number], "es" | "at" | "room" | "path">;

function division<T extends Division>(among: T[], name: string): T {
  const one = among.find(({ es }) => plain(es) === plain(name));
  if (!one) throw new Error("map: a department or province the map does not know");
  return one;
}

/** The departments, or the area's provinces, over a line round them all; those named are shaded. */
function dividedLand(among: Division[], named: Division[], round = among.map(({ path }) => path).join("")) {
  const line = `stroke-linejoin="round" vector-effect="non-scaling-stroke"`;
  // Half of the wide line is under the land: what is left goes round it, with no line of its own to match.
  return `<path d="${round}" fill="${LAND}" stroke="${INK}" stroke-width="${2 * STROKE.regular}" ${line}/>` +
    among.map((one) => `<path d="${one.path}" fill="${named.includes(one) ? SHADED : LAND}" stroke="${GREY}" stroke-width="${STROKE.hair}" ${line}/>`).join("");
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
function ringsOf(dots: Point[], route: boolean, box: { left: number; top: number; right: number; bottom: number }, radius = MARKER_RADIUS, taken: Point[] = []) {
  const rings: Point[] = [];
  for (const dot of dots) {
    let best: Point | null = null, cost = Infinity;
    for (let distance = radius + DOT + 6; distance <= 260; distance += 14) {
      for (let k = 0; k < 24; k += 1) {
        // From the left, where Peru has the sea.
        const turn = Math.PI + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * (Math.PI / 12);
        const ring = { x: dot.x + distance * Math.cos(turn), y: dot.y + distance * Math.sin(turn) };
        const edge = radius + 3;
        if (ring.x < box.left + edge || ring.x > box.right - edge || ring.y < box.top + edge || ring.y > box.bottom - edge) continue;
        if (rings.some((other) => apart(ring, other) < 2 * radius + 6) || dots.some((other) => apart(ring, other) < radius + DOT + 3) || taken.some((other) => apart(ring, other) < 2 * radius)) continue;
        const crossed = route ? dots.slice(1).filter((to, i) => fromStretch(ring, dots[i], to) < radius + 4).length : 0;
        const tangled = rings.filter((other, i) => fromStretch(other, dot, ring) < radius + 2 || fromStretch(ring, dots[i], other) < radius + 2).length;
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
  const maps = boardMaps();
  const chosen = maps?.maps[v.map], outline = chosen && maps?.outlines[chosen.outline];
  if (!maps || !outline) throw new Error("map: not among the maps this page has");
  const divided = Boolean(v.divided || v.divisions || v.area !== undefined);
  if (divided && (v.map !== "peru" || !maps.divisions)) throw new Error("map: this page has no departments for it");
  const area = v.area === undefined ? undefined : division(maps.divisions!.departments, v.area);
  const among: Division[] = !divided ? [] : area ? area.provinces : maps.divisions!.departments;
  const shaded = (v.divisions ?? []).map((name) => division(among, name));
  const places = v.divisions
    ? shaded.map(({ es, at: [longitude, latitude] }) => ({ name: es, longitude, latitude }))
    : (v.places ?? []).map((name) => found(maps.places, name, language));
  // With none named, all of them, each with its number.
  const numbered = v.divisions || places.length ? [] : among;
  const listed = v.hideNames ? [] : numbered.length ? numbered.map(({ es }) => ({ name: es })) : places;
  const columns = listed.length > COLUMN ? 2 : 1, legend = columns > 1 ? TWO_COLUMNS : LEGEND;
  const world = v.map === "world";
  // The names go beside a tall map, and under the world's.
  const rows = Math.ceil(listed.length / 2);
  const under = NOTE * 1.5 + (world ? rows * TYPE.floor * 1.6 : 0);
  const room = { width: W - 2 * SPACE.edge - (listed.length && !world ? legend + GAP : 0), height: H - top - SPACE.edge - under };
  const [w, s, e, n] = area?.frame ?? chosen.frame, air = area ? MARGIN * Math.max(e - w, n - s) : 0;
  const bounds = frameOf(v.map, [w - air, s - air, e + air, n + air], places, room.width / room.height);
  // A degree of longitude is shorter the farther it is from the equator.
  const narrow = world ? 1 : Math.cos((((bounds.south + bounds.north) / 2) * Math.PI) / 180);
  const scale = Math.min(room.width / ((bounds.east - bounds.west) * narrow), room.height / (bounds.north - bounds.south));
  const width = (bounds.east - bounds.west) * narrow * scale, height = (bounds.north - bounds.south) * scale;
  const left = SPACE.edge + (room.width - width) / 2;
  const at = ({ longitude, latitude }: Omit<Place, "name">): Point => ({
    x: left + (longitude - bounds.west) * narrow * scale, y: top + (bounds.north - latitude) * scale,
  });
  const line = `stroke-linejoin="round" vector-effect="non-scaling-stroke"`;
  const layer = (grid: number, drawn: string) =>
    `<svg x="${rounded(left)}" y="${rounded(top)}" width="${rounded(width)}" height="${rounded(height)}" ` +
    `viewBox="${[bounds.west, -bounds.north, bounds.east - bounds.west, bounds.north - bounds.south].map((n) => rounded(n / grid)).join(" ")}" preserveAspectRatio="none">${drawn}</svg>`;
  const { grid, path, highlight } = outline;
  let out = "";
  // A department is drawn alone: white round it is not the sea, and there is no box to say it is.
  if (!area) {
    out += layer(grid, `<path d="${path}" fill="${LAND}" stroke="${GREY}" stroke-width="${STROKE.hair}" ${line}/>` +
      (!highlight || divided ? "" : `<path d="${highlight}" fill="none" stroke="${INK}" stroke-width="${STROKE.regular}" ${line}/>`));
  }
  if (divided) out += layer(area ? maps.divisions!.close : maps.divisions!.grid, dividedLand(among, shaded, area?.outline));
  if (!area) out += `<rect x="${rounded(left)}" y="${rounded(top)}" width="${rounded(width)}" height="${rounded(height)}" fill="none" stroke="${INK}" stroke-width="${STROKE.thin}"/>`;

  const dots = places.map(at);
  const box = { left, top, right: left + width, bottom: top + height };
  const rings = ringsOf(dots, Boolean(v.route), box);
  // Beside a list of departments, their neighbours' names would be one more kind of name.
  if (!world && !v.hideNames && !area) out += countries(divided ? maps.countries.filter(([es]) => es !== chosen.es) : maps.countries, at, dots, rings, Boolean(v.route), box, language);
  if (numbered.length) out += numbers(numbered, at, scale, box);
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
    const start = left + width + GAP, rows = Math.ceil(lines.length / columns), column = (W - SPACE.edge - start) / columns;
    const space = column - (columns > 1 ? 12 : 0);
    const step = Math.min(TYPE.label * 1.5, height / rows);
    const size = Math.min(TYPE.label, step / 1.25, ...lines.map((words) => fitted(words, TYPE.label, space, TYPE.floor)));
    const first = top + (height - step * rows) / 2;
    lines.forEach((words, i) => {
      out += text(rounded1(start + Math.floor(i / rows) * column), rounded1(first + ((i % rows) + 0.5) * step + 0.35 * size), words, { size, anchor: "start", weight: 600, room: space });
    });
  }
  // The outlines are today's: a map for history says so. The departments' credit their source, as its licence asks.
  const note = wordsIn(language, divided ? "session.board_map_divisions" : "session.board_map_borders");
  out += text(W - SPACE.edge, H - SPACE.edge + 4, note, { size: NOTE, anchor: "end", room: W - 2 * SPACE.edge });

  const said = places.map((place, i) => v.hideNames ? String(i + 1) : wordsIn(language, "session.board_marker", { number: i + 1, label: place.name }));
  const title = area?.es ?? (language === "en" ? chosen.en : chosen.es);
  const description = [title, ...(numbered.length ? [numbered.map(({ es }, i) => `${i + 1}, ${es}`).join("; ")] : []), ...(said.length ? [wordsIn(language, "session.board_markers", { markers: said.join("; ") })] : []), note];
  return { body: out, description: named(v, language, description) };
}

/** Each one's number on it, or beside it, in a ring and with a line to it, where it is too small. */
function numbers(among: Division[], at: (p: Omit<Place, "name">) => Point, scale: number, box: { left: number; top: number; right: number; bottom: number }) {
  const spots = among.map(({ at: [longitude, latitude], room }, i) => ({ number: String(i + 1), ...at({ longitude, latitude }), room: room * scale }));
  const fits = ({ number, room }: typeof spots[number]) => room > 0.8 * Math.hypot(textWidth(number, NUMBER) / 2, 0.35 * NUMBER);
  const inside = spots.filter(fits), small = spots.filter((spot) => !fits(spot));
  const rings = ringsOf(small, false, box, SMALL_RING, inside);
  return inside.map(({ x, y, number }) => text(rounded1(x), rounded1(y + 0.35 * NUMBER), number, { size: NUMBER, weight: 600 })).join("") +
    small.map((dot, i) => `<line x1="${rounded(dot.x)}" y1="${rounded(dot.y)}" x2="${rounded(rings[i].x)}" y2="${rounded(rings[i].y)}" stroke="${INK}" stroke-width="${STROKE.hair}"/>` +
      `<circle cx="${rounded(dot.x)}" cy="${rounded(dot.y)}" r="3" fill="${INK}"/>`).join("") +
    small.map(({ number }, i) => `<circle cx="${rounded(rings[i].x)}" cy="${rounded(rings[i].y)}" r="${SMALL_RING}" fill="#fff" stroke="${INK}" stroke-width="${STROKE.hair}"/>` +
      text(rounded1(rings[i].x), rounded1(rings[i].y + 0.35 * NUMBER), number, { size: NUMBER, weight: 600 })).join("");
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
