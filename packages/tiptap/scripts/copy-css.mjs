// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// The editor's stylesheet is the ProseMirror plugin's. It ships here too,
// so a TipTap app imports everything from this package.

import { copyFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";

const source = createRequire(import.meta.url).resolve("@quietmark/prosemirror/style.css");
mkdirSync(new URL("../dist/", import.meta.url), { recursive: true });
copyFileSync(source, new URL("../dist/style.css", import.meta.url));
