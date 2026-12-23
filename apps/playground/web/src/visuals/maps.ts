// The maps this page has, apart from how they are drawn (map.ts).
import type { Visual } from "../board-types.ts";

type Division = { es: string; at: [number, number]; room: number; path: string };

/** What the page needs of the content's maps: all but the reviewed routes, which are the tutor's. */
export type Maps = {
  maps: Partial<Record<Visual<"map">["map"], { es: string; en: string; frame: [number, number, number, number]; outline: string }>>;
  places: { es: string; en: string; at: [number, number] }[];
  countries: [string, string, number, number, number][];
  outlines: Record<string, { grid: number; path: string; highlight?: string }>;
  divisions?: { grid: number; close: number; departments: (Division & { frame: [number, number, number, number]; outline: string; provinces: Division[] })[] };
  physical?: { grid: number; relief: { from: number; path: string }[]; lakes: string; rivers: { es: string; at: [number, number]; path: string }[] };
};

let maps: Maps | null = null;
export const setMaps = (loaded: Maps | null) => { maps = loaded; };
export const boardMaps = () => maps;

/** Asks the server for the maps, once. Without them the lesson goes on, and the tutor is told so. */
export async function loadMaps() {
  if (maps) return;
  try {
    const response = await fetch("board-maps.json");
    if (response.ok) setMaps(await response.json() as Maps | null);
  } catch { /* Asked again in the next session. */ }
}
