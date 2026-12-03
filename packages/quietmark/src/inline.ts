// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// The module inside the script as base64, for a webview that can't fetch a
// file beside the page, such as one loading the page from disk. It costs a
// third more bytes than the file, and nothing loads it unless imported.

import { initSync } from "./index.js";
import { wasmBase64 } from "./wasm/inline.js";

/** Loads the module from the copy inside this script. */
export function initInline(): void {
  const text = atob(wasmBase64);
  const bytes = new Uint8Array(text.length);
  for (let at = 0; at < text.length; at++) bytes[at] = text.charCodeAt(at);
  initSync(bytes);
}
