// Gives the board the contracts' invented maps (contracts/content/examples), as the server gives a page the real ones.
import { fileURLToPath } from "node:url";

import { readBoardMaps } from "../../src/board-maps.ts";
import { setMaps } from "../../web/src/visuals/maps.ts";

export const MAPS = readBoardMaps(fileURLToPath(new URL("../../../../contracts/content/examples", import.meta.url)))!;
setMaps(MAPS);
