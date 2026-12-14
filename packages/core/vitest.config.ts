// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    // A busy machine runs fewer forks; CI and a quiet one can raise it.
    maxWorkers: Number(process.env.VITEST_MAX_WORKERS ?? 2),
    // The test against the directive reader prints what it leaves out, which
    // a passing test would hide.
    silent: false,
  },
});
