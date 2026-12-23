// The contracts' invented maps (contracts/content/examples), as the server gives a page the real ones.
// A test that draws hands them to the board itself (setMaps): the browser tests load their own copy of it.
import { fileURLToPath } from "node:url";

import { readBoardMaps } from "../../src/board-maps.ts";

export const MAPS = readBoardMaps(fileURLToPath(new URL("../../../../contracts/content/examples", import.meta.url)))!;
