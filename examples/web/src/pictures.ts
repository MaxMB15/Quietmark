// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// Which pictures the page loads. A note can point anywhere: at a picture on
// the web, or at a file in the folder it came from. Loading either would
// send a request somewhere, and the page promises it sends nothing. So it
// loads only its own picture and pictures held in the note itself, and
// draws a placeholder for the rest.

import type { DrawnBlock } from "@quietmark/core";

const OWN = new URL("./mark.svg", document.baseURI).href;
const HELD_IN_NOTE = /^(data:image\/|blob:)/i;

/** Whether the page loads the picture at `url`. */
export function pictureLoads(url: string): boolean {
  const trimmed = url.trim();
  if (HELD_IN_NOTE.test(trimmed)) return true;
  try {
    return new URL(trimmed, document.baseURI).href === OWN;
  } catch {
    return false;
  }
}

export const NOT_LOADED = "Not loaded here. The page doesn't fetch pictures a note points to.";

/** A picture on a line of its own that the page won't load, as a placeholder. */
export function drawPicture(block: DrawnBlock): HTMLElement | null {
  if (block.kind !== "image" || pictureLoads(block.url)) return null;
  const dom = document.createElement("div");
  dom.className = "picture-held";
  const alt = document.createElement("span");
  alt.className = "picture-held-alt";
  alt.textContent = block.alt || "A picture";
  const why = document.createElement("span");
  why.className = "picture-held-why";
  why.textContent = NOT_LOADED;
  dom.append(alt, why);
  return dom;
}
