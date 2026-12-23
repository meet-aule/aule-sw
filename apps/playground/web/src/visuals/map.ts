// A map with places on it. The maps, the places and their positions are content:
// the server gives them to the page from the content package (/board-maps.json,
// contracts/content/maps.v1.schema.json), and without them the page tells the
// tutor it draws no maps. The tutor names places, never where they are: a place
// the page does not know is an error.
// Each place has a dot and, beside it, a number in a ring; its name is in a list
// next to the map, so that names never cover each other and a child can answer
// by voice («el 2»). With `route`, an arrow goes from each place to the next;
// stops too near each other for that are also drawn closer, in a second map.
// Peru can also be drawn by departments, or one department by provinces; those
// the tutor names are shaded and numbered as places are, and with none named
// every one has its number, as in a school atlas. It also has its relief, in
// shades by altitude, and its rivers, those the tutor names numbered.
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
// What is higher than each altitude of the content, over the land; an arrow or a river still reads on the last.
const HIGHER = ["#d4d4d4", "#b4b4b4", "#929292"];
const SWATCH = { width: 26, height: 16 };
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

// A stretch shorter than its arrow's head and some line is drawn plain.
const ARROW = 40;
// Stops this near those that need it go with them in the closer map.
const NEARBY = 64;
// The closer map of near stops: how much wider than them it is, and its least degrees.
const CLOSER = 1.7;
const LEAST_CLOSER = 4;
// How far an arrow bends to its left, as a share of its length: one that comes back does not cover the one that went.
const BEND = 0.12;

type Place = { name: string; longitude: number; latitude: number };
type Bounds = { west: number; south: number; east: number; north: number };
type Point = { x: number; y: number };
type Leg = { from: Point; to: Point };
type Box = { left: number; top: number; right: number; bottom: number };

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

type River = NonNullable<Maps["physical"]>["rivers"][number];

function river(among: River[], name: string): River {
  const one = among.find(({ es }) => plain(es) === plain(name));
  if (!one) throw new Error("map: a river the map does not know");
  return one;
}

/** The altitudes' shades, then the lakes and the rivers, those the tutor names with a wider line. */
function physicalLand({ relief, lakes, rivers }: NonNullable<Maps["physical"]>, shades: boolean, named: River[]) {
  const line = `stroke="${INK}" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"`;
  return (shades ? relief.map(({ path }, i) => `<path d="${path}" fill="${HIGHER[i]}" fill-rule="evenodd"/>`).join("") : "") +
    `<path d="${lakes}" fill="#fff" ${line} stroke-width="${STROKE.hair}"/>` +
    rivers.map((one) => `<path d="${one.path}" fill="none" ${line} stroke-width="${named.includes(one) ? STROKE.regular : STROKE.hair}"/>`).join("");
}

/** What each shade is, in a row under the map. */
function altitudes(relief: { from: number }[], language?: string) {
  const range = (i: number) => i < 0 ? wordsIn(language, "session.board_map_between", { from: 0, to: relief[0].from })
    : relief[i + 1] ? wordsIn(language, "session.board_map_between", { from: relief[i].from, to: relief[i + 1].from })
    : wordsIn(language, "session.board_map_above", { from: relief[i].from });
  const words = [-1, ...relief.keys()].map(range), heading = wordsIn(language, "session.board_map_altitude");
  const y = H - SPACE.edge + 4;
  let x: number = SPACE.edge, out = text(x, y, heading, { size: NOTE, anchor: "start" });
  // Whatever the row leaves free goes between its shades.
  const taken = textWidth(heading, NOTE) + words.reduce((sum, label) => sum + SWATCH.width + 6 + textWidth(label, NOTE), 0);
  const gap = Math.min(24, (W - 2 * SPACE.edge - taken) / words.length);
  x += textWidth(heading, NOTE) + gap;
  words.forEach((label, i) => {
    out += `<rect x="${rounded(x)}" y="${rounded(y - SWATCH.height)}" width="${SWATCH.width}" height="${SWATCH.height}" fill="${i ? HIGHER[i - 1] : LAND}" stroke="${INK}" stroke-width="${STROKE.hair}"/>` +
      text(rounded1(x + SWATCH.width + 6), y, label, { size: NOTE, anchor: "start" });
    x += SWATCH.width + 6 + textWidth(label, NOTE) + gap;
  });
  return { drawn: out, said: `${heading} ${words.join(", ")}` };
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

/** A map's place on the board: its box, and where a position falls in it. */
function placed(bounds: Bounds, room: { left: number; top: number; width: number; height: number }, flat: boolean) {
  // A degree of longitude is shorter the farther it is from the equator.
  const narrow = flat ? 1 : Math.cos((((bounds.south + bounds.north) / 2) * Math.PI) / 180);
  const scale = Math.min(room.width / ((bounds.east - bounds.west) * narrow), room.height / (bounds.north - bounds.south));
  const width = (bounds.east - bounds.west) * narrow * scale, height = (bounds.north - bounds.south) * scale;
  const left = room.left + (room.width - width) / 2, top = room.top;
  const at = ({ longitude, latitude }: Omit<Place, "name">): Point => ({
    x: left + (longitude - bounds.west) * narrow * scale, y: top + (bounds.north - latitude) * scale,
  });
  const box: Box = { left, top, right: left + width, bottom: top + height };
  const layer = (grid: number, drawn: string) =>
    `<svg x="${rounded(left)}" y="${rounded(top)}" width="${rounded(width)}" height="${rounded(height)}" ` +
    `viewBox="${[bounds.west, -bounds.north, bounds.east - bounds.west, bounds.north - bounds.south].map((n) => rounded(n / grid)).join(" ")}" preserveAspectRatio="none">${drawn}</svg>`;
  return { at, box, layer, scale, width, height };
}

/** The first and last of the most stops in a row no farther than this from each other; null when there are none. */
function nearStops(dots: Point[], reach: number): [number, number] | null {
  let best: [number, number] | null = null;
  for (let first = 0, i = 1; i <= dots.length; i += 1) {
    if (i < dots.length && apart(dots[i - 1], dots[i]) <= reach) continue;
    if (i - 1 > first && (!best || i - 1 - first > best[1] - best[0])) best = [first, i - 1];
    first = i;
  }
  return best;
}

/** What the closer map shows: those stops with air round them, in the shape of its room. */
function closer(places: Place[], shape: number): Bounds {
  const longitudes = places.map((p) => p.longitude), latitudes = places.map((p) => p.latitude);
  const middle = (of: number[]) => (Math.min(...of) + Math.max(...of)) / 2, size = (of: number[]) => Math.max(...of) - Math.min(...of);
  const longitude = middle(longitudes), latitude = middle(latitudes);
  const tall = Math.max(LEAST_CLOSER, CLOSER * size(latitudes), (CLOSER * size(longitudes)) / shape), wide = tall * shape;
  return { west: longitude - wide / 2, east: longitude + wide / 2, south: latitude - tall / 2, north: latitude + tall / 2 };
}

/** The middle of an arrow, which bends to the left of its way. */
function bent({ from, to }: Leg): Point {
  return { x: (from.x + to.x) / 2 + (to.y - from.y) * BEND, y: (from.y + to.y) / 2 - (to.x - from.x) * BEND };
}

/** What an arrow covers, near enough: straight to its middle, and from there. */
const covered = (legs: Leg[]) => legs.flatMap((leg) => [{ from: leg.from, to: bent(leg) }, { from: bent(leg), to: leg.to }]);

/** The route's arrows, each up to the edge of the dot it goes to. */
function arrows(legs: Leg[]) {
  return legs.map((leg) => {
    const { from, to } = leg, length = apart(from, to), middle = bent(leg);
    if (length <= 2 * DOT) return "";
    // The curve passes through the middle; its end comes from where it bends.
    const pull = { x: 2 * middle.x - (from.x + to.x) / 2, y: 2 * middle.y - (from.y + to.y) / 2 };
    const last = apart(pull, to);
    const end = { x: to.x - ((to.x - pull.x) * (DOT + 2)) / last, y: to.y - ((to.y - pull.y) * (DOT + 2)) / last };
    return `<path d="M${rounded(from.x)} ${rounded(from.y)}Q${rounded(pull.x)} ${rounded(pull.y)} ${rounded(end.x)} ${rounded(end.y)}" fill="none" stroke="${INK}" stroke-width="${ROUTE}"` +
      `${length > ARROW ? ' marker-end="url(#arrow)"' : ""}/>`;
  }).join("");
}

const boxed = ({ left, top, right, bottom }: Box) =>
  `<rect x="${rounded(left)}" y="${rounded(top)}" width="${rounded(right - left)}" height="${rounded(bottom - top)}" fill="none" stroke="${INK}" stroke-width="${STROKE.thin}"/>`;

/** Where each place's ring goes: near its dot, clear of the other rings and dots, and of the route when it can be. */
function ringsOf(dots: Point[], legs: Leg[], box: Box, radius = MARKER_RADIUS, taken: Point[] = []) {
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
        const crossed = legs.filter(({ from, to }) => fromStretch(ring, from, to) < radius + 4).length;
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

export function map(v: Visual<"map">, frame: Frame) {
  try {
    return drawing(v, frame, true);
  } catch {
    // Two maps leave less room for the numbers: with none, or for any other error, one map says it.
    return drawing(v, frame, false);
  }
}

function drawing(v: Visual<"map">, { top, language }: Frame, close: boolean) {
  const maps = boardMaps();
  const chosen = maps?.maps[v.map], outline = chosen && maps?.outlines[chosen.outline];
  if (!maps || !outline) throw new Error("map: not among the maps this page has");
  const divided = Boolean(v.divided || v.divisions || v.area !== undefined);
  if (divided && (v.map !== "peru" || !maps.divisions)) throw new Error("map: this page has no departments for it");
  const area = v.area === undefined ? undefined : division(maps.divisions!.departments, v.area);
  const among: Division[] = !divided ? [] : area ? area.provinces : maps.divisions!.departments;
  const shaded = (v.divisions ?? []).map((name) => division(among, name));
  const physical = v.relief || v.rivers ? maps.physical : undefined;
  if ((v.relief || v.rivers) && (v.map !== "peru" || !physical)) throw new Error("map: this page has no relief or rivers for it");
  const rivers = (v.rivers ?? []).map((name) => river(physical!.rivers, name));
  const places = v.divisions || v.rivers
    ? [...shaded, ...rivers].map(({ es, at: [longitude, latitude] }) => ({ name: es, longitude, latitude }))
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
  const frame: [number, number, number, number] = [w - air, s - air, e + air, n + air];
  const drawn = (width: number) => placed(frameOf(v.map, frame, places, width / room.height), { left: SPACE.edge, top, width, height: room.height }, world);
  let main = drawn(room.width);
  // Stops too near each other get a map of their own beside this one, unless they are the whole route.
  const half = (room.width - GAP) / 2, narrower = drawn(half);
  const near = close && v.route && !world && nearStops(places.map(main.at), ARROW) ? nearStops(places.map(narrower.at), NEARBY) : null;
  const together = near && near[1] - near[0] + 1 < places.length ? near : null;
  if (together) main = narrower;
  const { at, box, layer, scale, width, height } = main, { left } = box;
  const line = `stroke-linejoin="round" vector-effect="non-scaling-stroke"`;
  const { grid, path, highlight } = outline;
  let out = "";
  // A department is drawn alone: white round it is not the sea, and there is no box to say it is.
  const land = (on: typeof layer) => on(grid, `<path d="${path}" fill="${LAND}" stroke="${GREY}" stroke-width="${STROKE.hair}" ${line}/>`) +
    (physical ? on(physical.grid, physicalLand(physical, Boolean(v.relief), rivers)) : "") +
    (!highlight || divided ? "" : on(grid, `<path d="${highlight}" fill="none" stroke="${INK}" stroke-width="${STROKE.regular}" ${line}/>`));
  if (!area) out += land(layer);
  if (divided) out += layer(area ? maps.divisions!.close : maps.divisions!.grid, dividedLand(among, shaded, area?.outline));
  if (!area) out += boxed(box);

  const dots = places.map(at);
  const legsOf = (points: Point[]): Leg[] => v.route ? points.slice(1).map((to, i) => ({ from: points[i], to })) : [];
  const apartFrom = (i: number) => !together || i < together[0] || i > together[1];
  const legs = legsOf(dots).filter((_, i) => apartFrom(i) || apartFrom(i + 1));
  const alone = dots.map((_, i) => i).filter(apartFrom);
  let second = "", lens: Point[] = [];
  const rings: Point[] = [];
  if (together) {
    const [first, last] = together, stops = places.slice(first, last + 1);
    const bounds = closer(stops, half / room.height);
    const zoom = placed(bounds, { left: SPACE.edge + half + GAP, top, width: half, height: room.height }, false);
    const spots = places.map(zoom.at), all = legsOf(spots);
    ringsOf(spots.slice(first, last + 1), covered(all), zoom.box).forEach((ring, k) => { rings[first + k] = ring; });
    // What it shows, on the first map, and a line from there to it.
    const a = at({ longitude: bounds.west, latitude: bounds.north }), b = at({ longitude: bounds.east, latitude: bounds.south });
    const shown = { left: a.x, top: a.y, right: b.x, bottom: b.y };
    lens = [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }];
    out += boxed(shown) + [[shown.top, zoom.box.top], [shown.bottom, zoom.box.bottom]].map(([from, to]) =>
      `<line x1="${rounded(shown.right)}" y1="${rounded(from)}" x2="${rounded(zoom.box.left)}" y2="${rounded(to)}" stroke="${GREY}" stroke-width="${STROKE.hair}"/>`).join("");
    const { left: x, top: y } = zoom.box;
    // The stretch that comes from the first map, or goes back to it, is cut by the edge.
    second = land(zoom.layer) +
      `<svg x="${rounded(x)}" y="${rounded(y)}" width="${rounded(zoom.width)}" height="${rounded(zoom.height)}" viewBox="${[x, y, zoom.width, zoom.height].map(rounded).join(" ")}">${arrows(all)}</svg>` +
      boxed(zoom.box) + stopsOf(spots, rings, stops.map((_, k) => first + k));
  }
  // Numbers and names stay off the arrows and off the edges of what is drawn closer.
  const busy = [...covered(legs), ...lens.map((from, i) => ({ from, to: lens[(i + 1) % 4] }))];
  ringsOf(alone.map((i) => dots[i]), busy, box)
    .forEach((ring, k) => { rings[alone[k]] = ring; });
  // Beside a list of departments, their neighbours' names would be one more kind of name.
  if (!world && !v.hideNames && !area) {
    out += countries(divided || physical ? maps.countries.filter(([es]) => es !== chosen.es) : maps.countries, at, alone.map((i) => dots[i]), alone.map((i) => rings[i]),
      busy, box, language);
  }
  if (numbered.length) out += numbers(numbered, at, scale, box);
  out += arrows(legs) + dots.filter((_, i) => !apartFrom(i)).map(({ x, y }) => `<circle cx="${rounded(x)}" cy="${rounded(y)}" r="3" fill="${INK}"/>`).join("") +
    stopsOf(dots, rings, alone) + second;

  const lines = listed.map((place, i) => `${i + 1}. ${place.name}`);
  if (world) {
    const column = (W - 2 * SPACE.edge) / 2;
    const size = Math.min(TYPE.label, ...lines.map((words) => fitted(words, TYPE.floor * 1.25, column - 12, TYPE.floor)));
    lines.forEach((words, i) => {
      out += text(SPACE.edge + Math.floor(i / rows) * column, rounded1(top + height + ((i % rows) + 1) * TYPE.floor * 1.55), words, { size, anchor: "start", weight: 600, room: column - 12 });
    });
  } else if (lines.length) {
    const start = (together ? SPACE.edge + room.width : left + width) + GAP, rows = Math.ceil(lines.length / columns), column = (W - SPACE.edge - start) / columns;
    const space = column - (columns > 1 ? 12 : 0);
    const step = Math.min(TYPE.label * 1.5, height / rows);
    const size = Math.min(TYPE.label, step / 1.25, ...lines.map((words) => fitted(words, TYPE.label, space, TYPE.floor)));
    const first = top + (height - step * rows) / 2;
    lines.forEach((words, i) => {
      out += text(rounded1(start + Math.floor(i / rows) * column), rounded1(first + ((i % rows) + 0.5) * step + 0.35 * size), words, { size, anchor: "start", weight: 600, room: space });
    });
  }
  // The outlines are today's: a map for history says so. The departments' credit their source, as its licence asks.
  const shades = v.relief && physical ? altitudes(physical.relief, language) : null;
  const note = shades?.said ?? wordsIn(language, divided ? "session.board_map_divisions" : "session.board_map_borders");
  out += shades?.drawn ?? text(W - SPACE.edge, H - SPACE.edge + 4, note, { size: NOTE, anchor: "end", room: W - 2 * SPACE.edge });

  const said = places.map((place, i) => v.hideNames ? String(i + 1) : wordsIn(language, "session.board_marker", { number: i + 1, label: place.name }));
  const title = area?.es ?? (language === "en" ? chosen.en : chosen.es);
  const description = [title, ...(numbered.length ? [numbered.map(({ es }, i) => `${i + 1}, ${es}`).join("; ")] : []),
    ...(physical && !v.rivers ? [wordsIn(language, "session.board_map_rivers", { names: physical.rivers.map(({ es }) => es).join(", ") })] : []), ...(said.length ? [wordsIn(language, "session.board_markers", { markers: said.join("; ") })] : []), note];
  return { body: out, description: named(v, language, description) };
}

/** The dots of those places, each with its number in a ring beside it. */
function stopsOf(dots: Point[], rings: Point[], which: number[]) {
  return which.map((i) => `<line x1="${rounded(dots[i].x)}" y1="${rounded(dots[i].y)}" x2="${rounded(rings[i].x)}" y2="${rounded(rings[i].y)}" stroke="${INK}" stroke-width="${STROKE.hair}"/>`).join("") +
    which.map((i) => `<circle cx="${rounded(dots[i].x)}" cy="${rounded(dots[i].y)}" r="${DOT}" fill="${INK}"/>` +
      `<g data-marker="${i}">${marker(Number(rounded(rings[i].x)), Number(rounded(rings[i].y)), i + 1)}</g>`).join("");
}

/** Each one's number on it, or beside it, in a ring and with a line to it, where it is too small. */
function numbers(among: Division[], at: (p: Omit<Place, "name">) => Point, scale: number, box: Box) {
  const spots = among.map(({ at: [longitude, latitude], room }, i) => ({ number: String(i + 1), ...at({ longitude, latitude }), room: room * scale }));
  const fits = ({ number, room }: typeof spots[number]) => room > 0.8 * Math.hypot(textWidth(number, NUMBER) / 2, 0.35 * NUMBER);
  const inside = spots.filter(fits), small = spots.filter((spot) => !fits(spot));
  const rings = ringsOf(small, [], box, SMALL_RING, inside);
  return inside.map(({ x, y, number }) => text(rounded1(x), rounded1(y + 0.35 * NUMBER), number, { size: NUMBER, weight: 600 })).join("") +
    small.map((dot, i) => `<line x1="${rounded(dot.x)}" y1="${rounded(dot.y)}" x2="${rounded(rings[i].x)}" y2="${rounded(rings[i].y)}" stroke="${INK}" stroke-width="${STROKE.hair}"/>` +
      `<circle cx="${rounded(dot.x)}" cy="${rounded(dot.y)}" r="3" fill="${INK}"/>`).join("") +
    small.map(({ number }, i) => `<circle cx="${rounded(rings[i].x)}" cy="${rounded(rings[i].y)}" r="${SMALL_RING}" fill="#fff" stroke="${INK}" stroke-width="${STROKE.hair}"/>` +
      text(rounded1(rings[i].x), rounded1(rings[i].y + 0.35 * NUMBER), number, { size: NUMBER, weight: 600 })).join("");
}

const rounded1 = (n: number) => Math.round(n * 10) / 10;

/** The countries' names where each fits, clear of the places, their numbers, the route and each other. */
function countries(known: Maps["countries"], at: (p: Omit<Place, "name">) => Point, dots: Point[], rings: Point[], legs: Leg[],
  box: Box, language?: string) {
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
    if (legs.some(({ from, to }) => near(size / 2 + 3, (p) => fromStretch(p, from, to)))) continue;
    if (written.some((other) => Math.abs(other.y - y) < size * 1.2 && other.left < x + half && other.right > x - half)) continue;
    written.push({ left: x - half, right: x + half, y });
    out += text(rounded1(x), rounded1(y + 0.35 * size), name, { size });
  }
  return out;
}
