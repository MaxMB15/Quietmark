// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// The decorations of every block, handed to the view the way it asks for
// them. A plain set over a long text holds every line's decorations at its
// top, and the view goes through all of them for each line it draws, so a
// keystroke would cost the square of the text's length. This set finds a
// line's block by halving and hands the view that block's own set.

import type { Node } from "prosemirror-model";
import { type Decoration, DecorationSet } from "prosemirror-view";
import type { Block } from "./draw.js";

function shifted(decoration: Decoration, shift: number): Decoration {
  if (shift === 0) return decoration;
  // `copy` keeps the decoration's kind and spec, so the view sees the same
  // widget at its new place and keeps its DOM.
  return (decoration as unknown as { copy(from: number, to: number): Decoration }).copy(
    decoration.from + shift,
    decoration.to + shift,
  );
}

// A block's line decorations where the block is now. Kept, so a block the
// text didn't move hands the view the same ones again.
const placed = new WeakMap<readonly Decoration[], { at: number; outer: readonly Decoration[] }>();

function placeOuter(block: Block): readonly Decoration[] {
  const kept = placed.get(block.outer);
  if (kept?.at === block.from) return kept.outer;
  const outer = block.outer.map((each) => shifted(each, block.from));
  placed.set(block.outer, { at: block.from, outer });
  return outer;
}

// The view reads a set through `localsInner`, `forChild`, `eq` and `find`,
// which the class declares but its types keep private.
const DecorationSource = DecorationSet as unknown as new (
  local: Decoration[],
  children: unknown[],
) => DecorationSet;

/** Every block's decorations as one set. */
export class BlockDecorations extends DecorationSource {
  #outer: Decoration[] | null = null;
  readonly blocks: readonly Block[];

  constructor(blocks: readonly Block[]) {
    super([], []);
    this.blocks = blocks;
  }

  /** The decorations on the document's lines and between them. */
  localsInner(_node: Node): readonly Decoration[] {
    if (this.#outer) return this.#outer;
    const outer: Decoration[] = [];
    for (const block of this.blocks) {
      if (block.outer.length > 0) for (const each of placeOuter(block)) outer.push(each);
    }
    this.#outer = outer;
    return outer;
  }

  override forChild(offset: number, child: Node): DecorationSet {
    const { blocks } = this;
    let low = 0;
    let high = blocks.length - 1;
    while (low <= high) {
      const middle = (low + high) >> 1;
      const block = blocks[middle];
      if (!block) break;
      if (offset < block.from) high = middle - 1;
      else if (offset >= block.to) low = middle + 1;
      else return block.inner.forChild(offset - block.from, child) as DecorationSet;
    }
    return DecorationSet.empty;
  }

  eq(other: unknown): boolean {
    return other === this;
  }

  // The plugin draws from its blocks after every change, so a view never
  // maps this set.
  override map(): DecorationSet {
    return DecorationSet.empty;
  }

  override find(
    start?: number,
    end?: number,
    predicate?: (spec: { [key: string]: unknown }) => boolean,
  ): Decoration[] {
    const found: Decoration[] = [];
    for (const block of this.blocks) {
      if (start !== undefined && block.to < start) continue;
      if (end !== undefined && block.from > end) break;
      for (const each of placeOuter(block)) {
        if (start !== undefined && each.to < start) continue;
        if (end !== undefined && each.from > end) continue;
        if (predicate && !predicate(each.spec as { [key: string]: unknown })) continue;
        found.push(each);
      }
      const inner = block.inner.find(
        start === undefined ? undefined : start - block.from,
        end === undefined ? undefined : end - block.from,
        predicate,
      );
      for (const each of inner) found.push(shifted(each, block.from));
    }
    return found;
  }
}
