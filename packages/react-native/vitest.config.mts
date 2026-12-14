// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    // Expo's native views stand in as host components named after them.
    alias: {
      expo: fileURLToPath(new URL("./test/expo.ts", import.meta.url)),
    },
  },
  test: {
    setupFiles: ["./test/setup.ts"],
    // A busy machine runs fewer forks; CI and a quiet one can raise it.
    maxWorkers: Number(process.env.VITEST_MAX_WORKERS ?? 2),
  },
});
