// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// tsc leaves the generated glue alone, so this copies it beside the
// compiled TypeScript, keeping the relative imports the same.

import { cpSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
cpSync(join(here, "../src/wasm"), join(here, "../dist/wasm"), { recursive: true });
