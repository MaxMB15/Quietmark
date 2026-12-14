// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const source = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  resolve: {
    // The other packages' source, so the tests run without building them
    // first; only the core's WebAssembly has to be built.
    alias: {
      "@quietmark/core": source("../core/src/index.ts"),
      "@quietmark/prosemirror": source("../prosemirror/src/index.ts"),
    },
  },
  test: {
    // A busy machine runs fewer forks; CI and a quiet one can raise it.
    maxWorkers: Number(process.env.VITEST_MAX_WORKERS ?? 2),
    projects: [
      {
        extends: true,
        test: {
          name: "dom",
          environment: "jsdom",
          include: ["test/**/*.test.tsx"],
          exclude: ["test/server.test.tsx"],
          // The plugin's setup: it loads the core and stubs jsdom's layout calls.
          setupFiles: ["../prosemirror/test/setup.ts"],
        },
      },
      {
        // A server has no page and no core: the component must render there
        // all the same.
        extends: true,
        test: {
          name: "server",
          environment: "node",
          include: ["test/server.test.tsx"],
        },
      },
    ],
  },
});
