// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// Draws one block of the text. A block's look counts from the block's
// start, so its decorations are made over the block's own lines and only
// moved when the text before it changes. Drawing a block again is the only
// work a keystroke costs, and it happens only for the blocks a change or a
// selection touched.

import { type BlockLook, type Marker, type Range, shows, type SpanStyle, touches } from "quietmark";
import type { Node } from "prosemirror-model";
import { Decoration, DecorationSet } from "prosemirror-view";
import { textBetween } from "./schema.js";
import { tablePads } from "./table.js";
import { blockWidget, type DrawHooks, glyphWidget, padWidget, type TaskToggle } from "./widgets.js";

/** A span of code to colour, counted from the start of the code. */
export interface Token {
  from: number;
  to: number;
  class: string;
}

/** Colours a fence's code: its language as written, and its text. */
export type Highlight = (code: string, lang: string) => readonly Token[];

/** What drawing needs besides the block. */
export interface DrawContext extends DrawHooks {
  highlight?: Highlight | undefined;
  toggle: TaskToggle;
}

/** A block where it is in the document, and its drawing. */
export interface Block {
  /** The core's block, with its range and first line where it is now. */
  look: BlockLook;
  /** Where its first line opens in the document. */
  from: number;
  /** Where its last line closes. */
  to: number;
  /** Where each of its lines starts, counted from the block's start. */
  starts: readonly number[];
  /** Which of its markers show, one `0` or `1` each. */
  key: string;
  /** Decorations on its lines and between them, counted from `from`. */
  outer: readonly Decoration[];
  /** Decorations inside its lines, over its own lines. */
  inner: DecorationSet;
}

/** The selection a block sees, counted from its start, or one that touches nothing. */
export function within(block: BlockLook, selection: Range | null): Range {
  if (!selection) return { from: -2, to: -2 };
  return { from: selection.from - block.range.from, to: selection.to - block.range.from };
}

/** Which of a block's markers show with the selection at `selection`. */
export function showingKey(look: BlockLook, selection: Range | null): string {
  const at = within(look, selection);
  let key = "";
  for (const marker of look.look.markers) key += shows(marker, at) ? "1" : "0";
  return key;
}

/**
 * Where a block's lines are in `doc`. A block starts at the start of a
 * line, so its first line opens at its offset plus its line's index; its
 * last line is the one its range ends on.
 */
function place(doc: Node, look: BlockLook): { from: number; to: number; starts: number[] } {
  const { range, line } = look;
  const starts = [0];
  const last = doc.childCount - 1;
  let offset = range.from;
  let index = Math.min(line, last);
  for (;;) {
    const size = doc.child(index).content.size;
    if (offset + size >= range.to || index === last) {
      return { from: range.from + line, to: offset + index + size + 2, starts };
    }
    offset += size + 1;
    starts.push(offset - range.from);
    index++;
  }
}

/** The line of the block an offset in it falls on. */
function lineOf(starts: readonly number[], offset: number): number {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if ((starts[middle] ?? 0) <= offset) low = middle;
    else high = middle - 1;
  }
  return low;
}

const SPAN_CLASS: Record<SpanStyle, string> = {
  strong: "qm-strong",
  emphasis: "qm-em",
  strike: "qm-strike",
  code: "qm-code",
  link: "qm-link",
  done: "qm-done",
  comment: "qm-comment",
  tag: "qm-tag",
};

// Code colours are worked out once per fence's code, and kept while its
// block's look is the same object.
const tokenCache = new WeakMap<object, readonly Token[]>();

/** Draws a block for the selection at `selection`. */
export function drawBlock(doc: Node, look: BlockLook, selection: Range | null, context: DrawContext): Block {
  const { from, to, starts } = place(doc, look);
  return { look, from, to, starts, ...decorate(doc, look, from, to, starts, selection, context) };
}

type Drawing = Pick<Block, "key" | "outer" | "inner">;

/** A drawing made once, when first asked for. */
interface Later {
  made?: Drawing;
  make: () => Drawing;
}

/**
 * A block placed now and drawn the first time its drawing is asked for.
 * The drawing counts from the block's start and the block's lines move
 * only as a whole, so it's the same wherever the block has moved to by
 * then. A block is drawn later only while the selection doesn't touch
 * it, which draws it as no selection would.
 */
export class LaterBlock implements Block {
  readonly look: BlockLook;
  readonly from: number;
  readonly to: number;
  readonly starts: readonly number[];
  readonly #drawing: Later;

  constructor(look: BlockLook, from: number, to: number, starts: readonly number[], drawing: Later) {
    this.look = look;
    this.from = from;
    this.to = to;
    this.starts = starts;
    this.#drawing = drawing;
  }

  get drawn(): boolean {
    return this.#drawing.made !== undefined;
  }

  get key(): string {
    return this.#drawn().key;
  }

  get outer(): readonly Decoration[] {
    return this.#drawn().outer;
  }

  get inner(): DecorationSet {
    return this.#drawn().inner;
  }

  /** This block moved along, sharing its drawing. */
  moved(look: BlockLook, from: number, to: number): LaterBlock {
    return new LaterBlock(look, from, to, this.starts, this.#drawing);
  }

  #drawn(): Drawing {
    const drawing = this.#drawing;
    drawing.made ??= drawing.make();
    return drawing.made;
  }
}

/** Places a block, and leaves drawing it for when the drawing is asked for. */
export function drawLater(doc: Node, look: BlockLook, selection: Range | null, context: DrawContext): Block {
  const { from, to, starts } = place(doc, look);
  return new LaterBlock(look, from, to, starts, {
    make: () => decorate(doc, look, from, to, starts, selection, context),
  });
}

/** Draws a block again where it already is, for another selection. */
export function redrawBlock(doc: Node, block: Block, selection: Range | null, context: DrawContext): Block {
  const { look, from, to, starts } = block;
  return { look, from, to, starts, ...decorate(doc, look, from, to, starts, selection, context) };
}

/** A block moved along by a change before it. Its drawing goes with it. */
export function shiftBlock(block: Block, chars: number, lines: number): Block {
  if (chars === 0 && lines === 0) return block;
  const { look } = block;
  const moved: BlockLook = {
    range: { from: look.range.from + chars, to: look.range.to + chars },
    line: look.line + lines,
    look: look.look,
  };
  const from = block.from + chars + lines;
  const to = block.to + chars + lines;
  if (block instanceof LaterBlock) return block.moved(moved, from, to);
  return { ...block, look: moved, from, to };
}

function decorate(
  doc: Node,
  block: BlockLook,
  from: number,
  to: number,
  starts: readonly number[],
  selection: Range | null,
  context: DrawContext,
): { key: string; outer: Decoration[]; inner: DecorationSet } {
  const { look } = block;
  // The block on its own, so a position in it is its offset plus its line.
  const own = doc.type.create(null, doc.content.cut(from, to));
  const posOf = (offset: number) => offset + lineOf(starts, offset) + 1;
  const lineStart = (line: number) => (starts[line] ?? 0) + line;
  const at = within(block, selection);
  const inner: Decoration[] = [];
  const inline = (range: Range, className: string) => {
    if (range.to > range.from) inner.push(Decoration.inline(posOf(range.from), posOf(range.to), { class: className }));
  };

  const lineClasses = new Map<number, string[]>();
  const addLine = (line: number, className: string) => {
    const list = lineClasses.get(line);
    if (list) list.push(className);
    else lineClasses.set(line, [className]);
  };

  for (const span of look.spans) {
    const name = SPAN_CLASS[span.style];
    inline(span.range, span.tag ? `${name} qm-tag-${span.tag.toLowerCase()}` : name);
  }

  const drawn = new Set<number>();
  const folded = new Set<number>();
  const shown: boolean[] = [];
  const outer: Decoration[] = [];
  let key = "";
  look.markers.forEach((marker: Marker, index) => {
    const show = shows(marker, at);
    shown.push(show);
    key += show ? "1" : "0";
    const { glyph } = marker;
    if (glyph?.kind === "block") {
      if (show) return;
      const { block: drawing } = glyph;
      for (let line = drawing.first; line <= drawing.last; line++) drawn.add(line);
      const last = drawing.last;
      const after = lineStart(last) + (own.maybeChild(last)?.nodeSize ?? 2);
      outer.push(blockWidget(drawing, after, marker.range.to - drawing.caret, context));
      return;
    }
    if (glyph?.kind === "formula" && show) inline(marker.range, "qm-math");
    else inline(marker.range, show ? "qm-marker" : "qm-marker qm-hidden");
    if (show) return;
    if (marker.fold !== undefined) folded.add(marker.fold);
    if (!glyph) return;
    if (glyph.kind === "rule") addLine(lineOf(starts, marker.range.from), "qm-rule-drawn");
    else {
      const widget = glyphWidget(glyph, posOf(marker.range.from), context, context.toggle);
      if (widget) inner.push(widget);
    }
  });

  if (context.highlight && look.code.length > 0) {
    const text = textBetween(own, 0, own.content.size);
    for (const fence of look.code) {
      let tokens = tokenCache.get(fence);
      if (!tokens) {
        tokens = context.highlight(text.slice(fence.range.from, fence.range.to), fence.lang);
        tokenCache.set(fence, tokens);
      }
      for (const token of tokens) {
        const start = fence.range.from + token.from;
        const end = Math.min(fence.range.from + token.to, fence.range.to);
        if (end > start) inner.push(Decoration.inline(posOf(start), posOf(end), { class: token.class }));
      }
    }
  }

  if (look.tables.length > 0) {
    const text = textBetween(own, 0, own.content.size);
    for (const table of look.tables) {
      const delimiter = look.markers.findIndex(
        (marker) => marker.range.from === table.delimiter.from && marker.fold !== undefined,
      );
      const padDelimiter = delimiter === -1 || shown[delimiter] === true;
      for (const pad of tablePads(text, table, look.markers, shown, padDelimiter)) {
        inner.push(padWidget(posOf(pad.at), pad.width));
      }
      const [head, ...body] = table.rows;
      if (head) addLine(lineOf(starts, head.range.from), "qm-table-head");
      addLine(lineOf(starts, table.delimiter.from), "qm-table-delimiter");
      const last = body.at(-1) ?? head;
      if (last) addLine(lineOf(starts, last.range.from), "qm-table-last");
    }
  }

  for (const line of look.lines) {
    if (line.heading !== undefined) addLine(line.line, `qm-heading qm-h${line.heading}`);
    if (line.quote > 0) addLine(line.line, `qm-quote qm-quote-${Math.min(line.quote, 6)}`);
    if (line.code) {
      addLine(line.line, "qm-code-line");
      if (line.code.first) addLine(line.line, "qm-code-first");
      if (line.code.last) addLine(line.line, "qm-code-last");
      if (line.code.fence) addLine(line.line, "qm-fence");
    }
    if (line.rule) addLine(line.line, "qm-rule");
    if (line.taskDone) addLine(line.line, "qm-task-done");
    if (line.callout) addLine(line.line, `qm-callout qm-callout-${line.callout}`);
    if (line.table) addLine(line.line, "qm-table");
  }

  for (let line = 0; line < own.childCount; line++) {
    let classes: string[] | undefined;
    if (drawn.has(line)) classes = ["qm-preview-source"];
    else {
      classes = lineClasses.get(line);
      if (folded.has(line)) classes = [...(classes ?? []), "qm-folded"];
    }
    if (!classes) continue;
    const start = lineStart(line);
    outer.push(Decoration.node(start, start + own.child(line).nodeSize, { class: classes.join(" ") }));
  }
  outer.sort((a, b) => a.from - b.from || a.to - b.to);
  return { key, outer, inner: DecorationSet.create(own, inner) };
}

/** The indexes of the blocks a selection touches, by text offset. */
export function blocksTouching(blocks: readonly Block[], selection: Range): number[] {
  let low = 0;
  let high = blocks.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((blocks[middle]?.look.range.to ?? 0) < selection.from) low = middle + 1;
    else high = middle;
  }
  const out: number[] = [];
  for (let index = low; index < blocks.length; index++) {
    const block = blocks[index];
    if (!block || !touches(block.look.range, selection)) break;
    out.push(index);
  }
  return out;
}
