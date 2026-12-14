// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// Loads the core and gives jsdom the layout calls the editor makes. jsdom
// lays nothing out, so every box is empty; the tests read the document and
// its decorations, never where things land on screen.

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { initSync } from "@quietmark/core";

// A path, not a URL: under jsdom the page's URL class isn't the one Node's
// file calls accept.
const here = dirname(fileURLToPath(import.meta.url));
initSync(readFileSync(join(here, "../../core/src/wasm/quietmark_bg.wasm")));

const empty = () => ({ x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}) });
const rects = () => Object.assign([], { item: () => null }) as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => empty() as DOMRect;
Range.prototype.getClientRects = rects;
Element.prototype.getClientRects = rects;
Element.prototype.scrollIntoView = () => {};
document.elementFromPoint = () => null;
