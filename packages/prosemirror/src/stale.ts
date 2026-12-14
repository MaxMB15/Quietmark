// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// Lines left to draw after a long change. A change can make everything
// after it read differently, as a fence opened near the top of a long note
// does, and drawing all of that at once would have the view rewrite every
// line below in one keystroke. Instead the lines near the change draw at
// once, the rest keep showing what they showed before, and the plugin
// draws them a piece at a time: what's on screen first, then the rest while
// the typing rests.
//
// What they show meanwhile is part of an old block's drawing, kept with the
// lines it was made for. A change on those lines takes them out of it, and
// a change before them moves it along with them.

import type { Node } from "prosemirror-model";
import { PluginKey } from "prosemirror-state";
import type { Decoration, DecorationSet } from "prosemirror-view";
import type { Block } from "./draw.js";

/** Whole lines of the document: where the first opens and where the last closes. */
export interface Span {
  from: number;
  to: number;
}

/** Part of an old drawing, shown on lines not drawn again yet. */
export interface Piece extends Span {
  /** Where the block the drawing was made for starts now. */
  base: number;
  outer: readonly Decoration[];
  inner: DecorationSet;
}

/**
 * The lines left to draw, and what they show until then. Both lists are in
 * order and nothing in either overlaps; every piece lies in a span, and a
 * span's lines no piece covers show no drawing at all, as they didn't before.
 */
export interface Stale {
  spans: readonly Span[];
  pieces: readonly Piece[];
}

export const NONE: Stale = { spans: [], pieces: [] };

/**
 * How many positions a change can make read differently before the rest
 * waits, and how many a piece drawn later takes. Tests lower them.
 */
export const pacing = { threshold: 8192, step: 2048 };

/** Asks the plugin, through a transaction's meta, to draw a span now. */
export const freshenKey = new PluginKey("quietmarkFreshen");

/** `list` with `from` to `to` cut out of it: the same list if nothing was in there. */
function without<T extends Span>(list: readonly T[], from: number, to: number): readonly T[] {
  if (to <= from) return list;
  let out: T[] | null = null;
  for (const [index, item] of list.entries()) {
    if (item.to <= from || item.from >= to) {
      out?.push(item);
      continue;
    }
    out ??= list.slice(0, index);
    if (item.from < from) out.push({ ...item, to: from });
    if (item.to > to) out.push({ ...item, from: to });
  }
  return out ?? list;
}

function moved<T extends Span>(item: T, by: number): T {
  const out = { ...item, from: item.from + by, to: item.to + by };
  if ("base" in out) out.base = (out.base as number) + by;
  return out;
}

/**
 * Where stale lines are after a change that rewrote the old lines from
 * `from` to `to` and grew the document by `delta`: the rewritten ones are
 * gone, and the ones after them moved along.
 */
function mapList<T extends Span>(list: readonly T[], from: number, to: number, delta: number): readonly T[] {
  const cut = without(list, from, to);
  const after = cut.findIndex((item) => item.from >= to);
  if (delta === 0 || after === -1) return cut;
  return [...cut.slice(0, after), ...cut.slice(after).map((item) => moved(item, delta))];
}

/** `stale` after a change that rewrote the old lines from `from` to `to`, growing the document by `delta`. */
export function mapStale(stale: Stale, from: number, to: number, delta: number): Stale {
  if (stale.spans.length === 0) return NONE;
  const spans = mapList(stale.spans, from, to, delta);
  if (spans.length === 0) return NONE;
  const pieces = mapList(stale.pieces, from, to, delta);
  return spans === stale.spans && pieces === stale.pieces ? stale : { spans, pieces };
}

/** `stale` with `span` drawn: the same object if none of it was stale. */
export function freshen(stale: Stale, span: Span): Stale {
  const spans = without(stale.spans, span.from, span.to);
  if (spans === stale.spans) return stale;
  if (spans.length === 0) return NONE;
  return { spans, pieces: without(stale.pieces, span.from, span.to) };
}

/** Spans in order, with those that overlap or meet made one. */
export function joined(spans: readonly Span[]): Span[] {
  const sorted = spans.filter((span) => span.to > span.from).sort((a, b) => a.from - b.from);
  const out: Span[] = [];
  for (const span of sorted) {
    const last = out.at(-1);
    if (last && span.from <= last.to) last.to = Math.max(last.to, span.to);
    else out.push({ ...span });
  }
  return out;
}

/** `spans` with every span of `cuts` taken out. */
export function minus(spans: readonly Span[], cuts: readonly Span[]): readonly Span[] {
  let out = spans;
  for (const cut of cuts) out = without(out, cut.from, cut.to);
  return out;
}

/** `stale` with more spans, and pieces for lines no piece covered. */
export function addStale(stale: Stale, spans: readonly Span[], pieces: readonly Piece[]): Stale {
  if (spans.length === 0) return stale;
  return {
    spans: joined([...stale.spans, ...spans]),
    pieces: [...stale.pieces, ...pieces].sort((a, b) => a.from - b.from),
  };
}

/** Whether `pos` is on a stale line. */
export function staleAt(stale: Stale, pos: number): boolean {
  return spanAt(stale.spans, pos) !== undefined;
}

/** Whether any of `span` is stale. */
export function overlaps(stale: Stale, span: Span): boolean {
  return stale.spans.some((each) => each.from < span.to && each.to > span.from);
}

/** The span or block holding `pos`, by halving. */
function spanAt<T extends Span>(list: readonly T[], pos: number): T | undefined {
  let low = 0;
  let high = list.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const item = list[middle];
    if (!item) return undefined;
    if (pos < item.from) high = middle - 1;
    else if (pos >= item.to) low = middle + 1;
    else return item;
  }
  return undefined;
}

/**
 * The old blocks' drawings on `part` of the new document, which is all
 * before the rewritten lines, which open at `rewrote`, or all after them,
 * which moved by `delta` from where `old` has them.
 */
export function oldPieces(old: readonly Block[], part: Span, rewrote: number, delta: number): Piece[] {
  const shift = part.from >= rewrote ? delta : 0;
  const from = part.from - shift;
  const to = part.to - shift;
  let low = 0;
  let high = old.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((old[middle]?.to ?? 0) <= from) low = middle + 1;
    else high = middle;
  }
  const out: Piece[] = [];
  for (let index = low; index < old.length; index++) {
    const block = old[index];
    if (!block || block.from >= to) break;
    out.push({
      from: Math.max(block.from, from) + shift,
      to: Math.min(block.to, to) + shift,
      base: block.from + shift,
      outer: block.outer,
      inner: block.inner,
    });
  }
  return out;
}

/** Where line `line` of `block` opens. */
function lineStart(block: Block, line: number): number {
  return line < block.starts.length ? block.from + (block.starts[line] ?? 0) + line : block.to;
}

/** The lines a drawing on `line` of `block` stands for, which are drawn together or not at all. */
function drawnWith(block: Block, line: number): { first: number; last: number } | undefined {
  for (const marker of block.look.look.markers) {
    const glyph = marker.glyph;
    if (glyph?.kind === "block" && glyph.block.first <= line && line <= glyph.block.last) return glyph.block;
  }
  return undefined;
}

/**
 * `span` grown to whole lines, to whole blocks where a block is no longer
 * than a step, and never splitting the lines a drawing stands for, so each
 * of those draws from one drawing.
 */
export function snap(doc: Node, blocks: readonly Block[], span: Span): Span {
  const size = doc.content.size;
  if (doc.childCount === 0) return { from: 0, to: size };
  const $first = doc.resolve(Math.max(0, Math.min(span.from, size)));
  const firstLine = Math.min($first.index(0), doc.childCount - 1);
  let from = $first.posAtIndex(firstLine, 0);
  const end = Math.max(from + 1, Math.min(span.to, size));
  const $last = doc.resolve(end - 1);
  const lastLine = Math.min($last.index(0), doc.childCount - 1);
  let to = $last.posAtIndex(lastLine, 0) + doc.child(lastLine).nodeSize;

  const start = spanAt(blocks, from);
  if (start) {
    if (start.to - start.from <= pacing.step) from = start.from;
    else {
      const drawing = drawnWith(start, firstLine - start.look.line);
      if (drawing) from = lineStart(start, drawing.first);
    }
  }
  const close = spanAt(blocks, to - 1);
  if (close) {
    if (close.to - close.from <= pacing.step) to = close.to;
    else {
      const drawing = drawnWith(close, lastLine - close.look.line);
      if (drawing) to = lineStart(close, drawing.last + 1);
    }
  }
  return { from, to };
}

/** About a step's worth of lines around `pos`. */
export function near(doc: Node, blocks: readonly Block[], pos: number): Span {
  const half = pacing.step >> 1;
  return snap(doc, blocks, { from: pos - half, to: pos + half });
}

/**
 * The next piece to draw while the typing rests: a step of the stale span
 * nearest `head`, from its end nearest `head`. It always holds a stale line.
 */
export function nextPiece(doc: Node, blocks: readonly Block[], stale: Stale, head: number): Span {
  let best: Span | undefined;
  let distance = Infinity;
  for (const span of stale.spans) {
    const away = head < span.from ? span.from - head : head >= span.to ? head - span.to + 1 : 0;
    if (away < distance) {
      best = span;
      distance = away;
    }
  }
  if (!best || distance === 0) return near(doc, blocks, head);
  const { step } = pacing;
  return head < best.from
    ? snap(doc, blocks, { from: best.from, to: best.from + step })
    : snap(doc, blocks, { from: best.to - step, to: best.to });
}
