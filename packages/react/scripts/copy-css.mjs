// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// The editor's stylesheet is the ProseMirror plugin's, with the few rules
// the component adds after it, so a React app imports one file.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";

const plugin = readFileSync(createRequire(import.meta.url).resolve("@quietmark/prosemirror/style.css"), "utf8");
const own = readFileSync(new URL("../src/style.css", import.meta.url), "utf8");
mkdirSync(new URL("../dist/", import.meta.url), { recursive: true });
writeFileSync(new URL("../dist/style.css", import.meta.url), `${plugin.trimEnd()}\n\n${own}`);
