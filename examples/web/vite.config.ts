// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// The page says which version it runs: the plugin's, read when the page is
// built. Its links to the docs point at that version's tag, and on a
// prerelease its install lines ask npm for the `next` tag, since `latest`
// would install an older version than the page runs. The base stays `/`
// here; the GitHub Pages build passes its own (see the build:pages script).

import { readFileSync } from "node:fs";
import { defineConfig, type Plugin } from "vite";

const manifest = new URL("../../packages/quietmark-prosemirror/package.json", import.meta.url);

const version = (): Plugin => ({
  name: "quietmark-version",
  transformIndexHtml(html) {
    const { version } = JSON.parse(readFileSync(manifest, "utf8")) as { version: string };
    return html
      .replaceAll("%QUIETMARK_VERSION%", version)
      .replaceAll("%QUIETMARK_NPM_TAG%", version.includes("-") ? "@next" : "");
  },
});

export default defineConfig({
  plugins: [version()],
});
