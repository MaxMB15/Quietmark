// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// Expo's native views as host components named after them, which a test
// renderer keeps in its tree as they are.
export function requireNativeView(module: string, view?: string): string {
  return view ?? module;
}
