// Only the archived public module extracted by scripts/prepare-test-content.sh.
import { pathToFileURL } from "node:url";

import type { TeachingSource } from "../../web/src/teaching-resources.ts";

const { default: guides }: { default: TeachingSource[] } = await import(pathToFileURL(process.argv[2]).href);
process.stdout.write(JSON.stringify(guides, null, 2) + "\n");
