// The device's e-ink panel is 800x480 (Good Display GDEY075T7); drawing at
// that aspect so a layout here translates one-to-one to the device. W and H are
// the single source: fitted(), positions and the viewBox all follow them.
export const W = 800;
export const H = 480;
export const INK = "#111";
// The 7.5" panel shows four greys, so a second group of things can be a real
// grey — clearer than an outline, and it still tells apart from the black ones.
export const GREY = "#8a8a8a";
export const FONT = "system-ui, -apple-system, 'Segoe UI', sans-serif";

export const escape = (value: unknown) =>
  String(value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);

// A character of this font is a little over half as wide as it is tall. That
// estimate is enough to shrink a long text until it fits the room it has;
// nothing is ever cut off.
export const GLYPH = 0.58;
export const fitted = (value: unknown, size: number, room: number) =>
  Math.round(Math.max(8, Math.min(size, room / (Math.max(String(value).length, 1) * GLYPH))) * 10) / 10;

export const text = (x: number, y: number, value: string | number, { size = 18, anchor = "middle", weight = 400, room = W - 40 } = {}) =>
  `<text x="${x}" y="${y}" font-size="${fitted(value, size, room)}" font-weight="${weight}" text-anchor="${anchor}">${escape(value)}</text>`;

export const line = (x1: number, y1: number, x2: number, y2: number, width = 2) =>
  `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${INK}" stroke-width="${width}"/>`;

export const rect = (x: number, y: number, w: number, h: number, fill = "none") =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}" stroke="${INK}" stroke-width="2"/>`;

// Translate numeric labels only. Pixel coordinates and literal code keep their spelling.
export function numericLabel(value: string | number, language?: string) {
  const raw = String(value);
  if (language === "en") return raw;
  const match = raw.match(/^([+−-]?\d+)\.(\d+)(\s*(?:%|[A-Za-z²³]+))?$/);
  return match ? match[1] + "," + match[2] + (match[3] ?? "") : raw;
}
