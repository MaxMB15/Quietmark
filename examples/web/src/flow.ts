// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// Draws a `flow` fence, which the page registers as a block it draws
// itself: steps joined by `->` become boxes with arrows between them. It
// stands in for a diagram library, to show `renderBlock`.

import type { DrawnBlock } from "@quietmark/core";

export function drawFlow(block: DrawnBlock): HTMLElement | null {
  if (block.kind !== "fence" || block.info !== "flow") return null;
  const lines = block.source.split("\n");
  const figure = document.createElement("figure");
  figure.className = "flow";
  for (const line of lines) {
    const row = document.createElement("div");
    row.className = "flow-row";
    const steps = line.split("->").map((step) => step.trim()).filter(Boolean);
    steps.forEach((step, index) => {
      if (index > 0) {
        const arrow = document.createElement("span");
        arrow.className = "flow-arrow";
        arrow.textContent = "→";
        row.append(arrow);
      }
      const box = document.createElement("span");
      box.className = "flow-step";
      box.textContent = step;
      row.append(box);
    });
    figure.append(row);
  }
  return figure;
}
