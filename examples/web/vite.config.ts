// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// The page says which version it runs: the plugin's, read when the page is
// built. The base stays `/` here; the GitHub Pages build passes its own
// (see the build:pages script).

import { readFileSync } from "node:fs";
import { defineConfig, type Plugin } from "vite";

const manifest = new URL("../../packages/quietmark-prosemirror/package.json", import.meta.url);

const version = (): Plugin => ({
  name: "quietmark-version",
  transformIndexHtml(html) {
    const { version } = JSON.parse(readFileSync(manifest, "utf8")) as { version: string };
    return html.replaceAll("%QUIETMARK_VERSION%", version);
  },
});

export default defineConfig({
  plugins: [version()],
});
