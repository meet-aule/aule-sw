// The board's maps, from the content package (contracts/content/maps.v1.schema.json).
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import type { Maps } from "../web/src/visuals/maps.ts";

/** What the page draws maps from, without the reviewed routes; null when the package has none. */
export function readBoardMaps(directory: string): Maps | null {
  const file = join(directory, "maps", "maps.json");
  if (!directory || !existsSync(file)) return null;
  const { format, maps, places, countries, outlines, divisions, physical } = JSON.parse(readFileSync(file, "utf8"));
  // The package's own check reads it whole; this is so that a page never gets half of one.
  if (format !== 1 || !Array.isArray(places) || !Array.isArray(countries) || !maps || !outlines ||
      !Object.values(maps as Maps["maps"]).every((map) => map && map.frame.length === 4 && outlines[map.outline]?.path)) {
    throw new Error("Invalid maps in " + file);
  }
  return { maps, places, countries, outlines, ...(divisions ? { divisions } : {}), ...(physical ? { physical } : {}) };
}
