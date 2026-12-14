// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// The decorations of every block, handed to the view the way it asks for
// them. A plain set over a long text holds every line's decorations at its
// top, and the view goes through all of them for each line it draws, so a
// keystroke would cost the square of the text's length. This set finds a
// line's block by halving and hands the view that block's own set.
//
// Lines left to draw after a long change show a piece of the drawing they
// had, so the view finds them as they were and leaves them be.

import type { Node } from "prosemirror-model";
import { type Decoration, DecorationSet } from "prosemirror-view";
import type { Block } from "./draw.js";
import { NONE, type Stale } from "./stale.js";

function shifted(decoration: Decoration, shift: number): Decoration {
  if (shift === 0) return decoration;
  // `copy` keeps the decoration's kind and spec, so the view sees the same
  // widget at its new place and keeps its DOM.
  return (decoration as unknown as { copy(from: number, to: number): Decoration }).copy(
    decoration.from + shift,
    decoration.to + shift,
  );
}

// A drawing's line decorations placed at `at`. Kept, so a drawing the text
// didn't move hands the view the same ones again.
const placed = new WeakMap<readonly Decoration[], { at: number; outer: readonly Decoration[] }>();

function placeOuter(outer: readonly Decoration[], at: number): readonly Decoration[] {
  const kept = placed.get(outer);
  if (kept?.at === at) return kept.outer;
  const out = outer.map((each) => shifted(each, at));
  placed.set(outer, { at, outer: out });
  return out;
}

// The view reads a set through `localsInner`, `forChild`, `eq` and `find`,
// which the class declares but its types keep private.
const DecorationSource = DecorationSet as unknown as new (
  local: Decoration[],
  children: unknown[],
) => DecorationSet;

/**
 * Lines drawn from one drawing: a block's own, or on stale lines, part of
 * an old block's. `base` is where the drawing's block starts.
 */
interface Segment {
  from: number;
  to: number;
  base: number;
  drawing: Pick<Block, "outer" | "inner">;
  /** Whether it holds all the drawing's lines. */
  whole: boolean;
}

/** The segments drawn: each block's lines but its stale ones, and the pieces on those. */
function segmentsOf(blocks: readonly Block[], stale: Stale): Segment[] {
  const { spans } = stale;
  const out: Segment[] = [];
  let next = 0;
  for (const block of blocks) {
    const { from: start, to } = block;
    while ((spans[next]?.to ?? Infinity) <= start) next++;
    let from = start;
    for (let index = next; from < to; index++) {
      const span = spans[index];
      if (!span || span.from >= to) {
        out.push({ from, to, base: start, drawing: block, whole: from === start });
        break;
      }
      if (span.from > from) out.push({ from, to: span.from, base: start, drawing: block, whole: false });
      from = Math.max(from, span.to);
    }
  }
  if (stale.pieces.length === 0) return out;
  for (const piece of stale.pieces) {
    out.push({ from: piece.from, to: piece.to, base: piece.base, drawing: piece, whole: false });
  }
  return out.sort((a, b) => a.from - b.from);
}

/** The line a line decoration belongs to: a widget, to the line it follows. */
const lineOf = (decoration: Decoration): number =>
  decoration.from === decoration.to ? decoration.from - 1 : decoration.from;

/**
 * Every block's decorations as one set. Stale lines show the pieces of old
 * drawings kept for them, and a block's drawing isn't asked for while all
 * its lines are stale.
 */
export class BlockDecorations extends DecorationSource {
  #outer: Decoration[] | null = null;
  readonly #segments: readonly Segment[];
  readonly blocks: readonly Block[];
  readonly stale: Stale;

  constructor(blocks: readonly Block[], stale: Stale = NONE) {
    super([], []);
    this.blocks = blocks;
    this.stale = stale;
    this.#segments = segmentsOf(blocks, stale);
  }

  /** The decorations on the document's lines and between them. */
  localsInner(_node: Node): readonly Decoration[] {
    if (this.#outer) return this.#outer;
    const outer: Decoration[] = [];
    for (const segment of this.#segments) {
      const { drawing, from, to } = segment;
      if (drawing.outer.length === 0) continue;
      for (const each of placeOuter(drawing.outer, segment.base)) {
        if (segment.whole) outer.push(each);
        else {
          const line = lineOf(each);
          if (line >= from && line < to) outer.push(each);
        }
      }
    }
    this.#outer = outer;
    return outer;
  }

  override forChild(offset: number, child: Node): DecorationSet {
    const segment = this.#segmentAt(offset);
    if (!segment) return DecorationSet.empty;
    return segment.drawing.inner.forChild(offset - segment.base, child) as DecorationSet;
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
    const wanted = (each: Decoration) =>
      (start === undefined || each.to >= start) &&
      (end === undefined || each.from <= end) &&
      (!predicate || predicate(each.spec as { [key: string]: unknown }));
    for (const segment of this.#segments) {
      const { drawing, from, to, base } = segment;
      if (start !== undefined && to < start) continue;
      if (end !== undefined && from > end) break;
      for (const each of placeOuter(drawing.outer, base)) {
        const line = lineOf(each);
        if (line >= from && line < to && wanted(each)) found.push(each);
      }
      const inner = drawing.inner.find(Math.max(start ?? from, from) - base, Math.min(end ?? to, to) - base, predicate);
      for (const each of inner) {
        const moved = shifted(each, base);
        if (moved.from >= from && moved.to <= to) found.push(moved);
      }
    }
    return found;
  }

  /** The segment holding a line that opens at `offset`, by halving. */
  #segmentAt(offset: number): Segment | undefined {
    const segments = this.#segments;
    let low = 0;
    let high = segments.length - 1;
    while (low <= high) {
      const middle = (low + high) >> 1;
      const segment = segments[middle];
      if (!segment) break;
      if (offset < segment.from) high = middle - 1;
      else if (offset >= segment.to) low = middle + 1;
      else return segment;
    }
    return undefined;
  }
}
