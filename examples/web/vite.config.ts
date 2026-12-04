// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// The page says which version it runs: the plugin's, read when the page is
// built. Its links to the docs point at that version's tag, and on a
// prerelease its install lines ask npm for the `next` tag, since `latest`
// would install an older version than the page runs. llms.txt, the summary
// for coding agents, is filled in the same way. The base stays `/` here;
// the GitHub Pages build passes its own (see the build:pages script).

import { readFileSync } from "node:fs";
import { defineConfig, type Plugin } from "vite";

const manifest = new URL("../../packages/quietmark-prosemirror/package.json", import.meta.url);
const llms = new URL("./llms.txt", import.meta.url);

function fill(text: string): string {
  const { version } = JSON.parse(readFileSync(manifest, "utf8")) as { version: string };
  return text
    .replaceAll("%QUIETMARK_VERSION%", version)
    .replaceAll("%QUIETMARK_NPM_TAG%", version.includes("-") ? "@next" : "");
}

const version = (): Plugin => ({
  name: "quietmark-version",
  transformIndexHtml: fill,
  configureServer(server) {
    server.middlewares.use((request, response, next) => {
      if (request.url?.split("?")[0]?.endsWith("/llms.txt") !== true) return next();
      response.setHeader("Content-Type", "text/plain; charset=utf-8");
      response.end(fill(readFileSync(llms, "utf8")));
    });
  },
  generateBundle() {
    this.emitFile({ type: "asset", fileName: "llms.txt", source: fill(readFileSync(llms, "utf8")) });
  },
});

export default defineConfig({
  plugins: [version()],
});
