// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// Experimental: frame times for measuring. The shapes here are private
// and will change.

/** One run of `unstable_benchmark`, in milliseconds. */
export interface Unstable_BenchmarkReport {
  kind: "scroll" | "type";
  typed: number;
  /** Time between frames, against the display's frame time. */
  frames: Stats & { targetMs: number; long: number };
  /** Main-thread time each step took: one scroll position or one key. */
  work: Stats;
}

interface Stats {
  count: number;
  mean?: number;
  p50?: number;
  p95?: number;
  p99?: number;
  max?: number;
}

/** Experimental methods, for measuring. */
export interface Unstable_EditorMethods {
  /** Scrolls the text top to bottom and back, or types into it, and reports frame times. */
  unstable_benchmark(kind: "scroll" | "type", seconds: number): Promise<Unstable_BenchmarkReport>;
}
