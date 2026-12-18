// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

/** A heading's anchor as GitHub writes it, since the READMEs' links use those. */
export function anchorOf(heading: string): string {
  return heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, "")
    .replace(/\s/g, "-");
}
