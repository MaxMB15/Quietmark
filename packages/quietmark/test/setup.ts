// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// Node has no fetch for file URLs, so tests hand the module over as bytes.

import { readFileSync } from "node:fs";
import { initSync } from "../src/index.js";

initSync(readFileSync(new URL("../src/wasm/quietmark_bg.wasm", import.meta.url)));
