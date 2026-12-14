// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    // The core's source, so the tests run without building it first; only
    // its WebAssembly has to be built.
    alias: {
      "@quietmark/core": fileURLToPath(new URL("../core/src/index.ts", import.meta.url)),
    },
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./test/setup.ts"],
    // A busy machine runs fewer forks; CI and a quiet one can raise it.
    maxWorkers: Number(process.env.VITEST_MAX_WORKERS ?? 2),
  },
});
