// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// Draws one block of the text. A block's look counts from the block's
// start, so its decorations are made over the block's own lines and only
// moved when the text before it changes. Drawing a block again is the only
// work a keystroke costs, and it happens only for the blocks a change or a
// selection touched.

import {
  type BlockLook,
  type Directive,
  type Link,
  type Mark,
  type Marker,
  type Range,
  shows,
  type SpanStyle,
  touches,
} from "@quietmark/core";
import type { Node } from "prosemirror-model";
import { Decoration, DecorationSet } from "prosemirror-view";
import {
  Claims,
  type DirectiveData,
  type DirectiveRegistry,
  type DirectiveSlot,
  type DirectiveSpec,
  type DirectiveSpecs,
  directiveBlockWidget,
  directiveData,
  directiveTextWidget,
  ownClaims,
  specFor,
} from "./directives.js";
import { textBetween } from "./schema.js";
import { tablePads } from "./table.js";
import { blockWidget, type DrawHooks, glyphWidget, padWidget, type TaskToggle } from "./widgets.js";

/** A span of code to color, counted from the start of the code. */
export interface Token {
  from: number;
  to: number;
  class: string;
}

/** Colors a fence's code: its language as written, and its text. */
export type Highlight = (code: string, lang: string) => readonly Token[];

/** How a mark of one kind looks. */
export interface MarkStyle {
  /** Its background color, as CSS. */
  background?: string | undefined;
  /** Its text color, as CSS. */
  foreground?: string | undefined;
  /** Its corners' radius: pixels, or any CSS length. */
  radius?: number | string | undefined;
}

/** The look of each kind of mark, by kind. */
export type MarkStyles = Readonly<Record<string, MarkStyle>>;

/** What drawing needs besides the block. */
export interface DrawContext extends DrawHooks {
  highlight?: Highlight | undefined;
  toggle: TaskToggle;
  /** The directives the app draws, by name. */
  directives: DirectiveSpecs;
  /** The widgets those directives drew. */
  registry: DirectiveRegistry;
  markStyles?: MarkStyles | undefined;
}

/** What a block's drawing takes besides its look and the selection. */
export interface Drawing {
  /** Directives the blocks before it held, to take back where they still are. */
  claims?: Claims | undefined;
  /** Every mark in the text, in text order. */
  marks?: readonly Mark[] | undefined;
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
  /** Which of its markers show, one `0` or `1` each, then which of its links are being edited. */
  key: string;
  /** Decorations on its lines and between them, counted from `from`. */
  outer: readonly Decoration[];
  /** Decorations inside its lines, over its own lines. */
  inner: DecorationSet;
  /** The directives an app draws that it holds, drawn or showing source. */
  directives: readonly DirectiveSlot[];
}

/** The selection a block sees, counted from its start, or one that touches nothing. */
export function within(block: BlockLook, selection: Range | null): Range {
  if (!selection) return { from: -2, to: -2 };
  return { from: selection.from - block.range.from, to: selection.to - block.range.from };
}

/**
 * Whether a link is being edited with the selection at `at`, counted from
 * its block's start. A link's brackets and address reveal over the whole
 * link, so this is the test that shows them, and a bare address, with no
 * markers to show, is being edited under the same test.
 */
export function beingEdited(link: Link, at: Range): boolean {
  return touches(link.range, at);
}

/** Which of a block's links are being edited, after its markers in a key. */
function editingKey(look: BlockLook["look"], at: Range): string {
  let key = "";
  for (const link of look.links) key += beingEdited(link, at) ? "1" : "0";
  return key;
}

/** Which of a block's markers show, and which links are being edited, with the selection at `selection`. */
export function showingKey(look: BlockLook, selection: Range | null): string {
  const at = within(look, selection);
  let key = "";
  for (const marker of look.look.markers) key += shows(marker, at) ? "1" : "0";
  return `${key}:${editingKey(look.look, at)}`;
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

type Attrs = Readonly<Record<string, string>>;

// What a screen reader is told. A hidden marker stays in the page, since
// the text is the document, so it says it isn't there to be read.
const HIDDEN: Attrs = { "aria-hidden": "true" };
const LINK: Attrs = { role: "link" };
const SEPARATOR: Attrs = { role: "separator" };

// Code colors are worked out once per fence's code, and kept while its
// block's look is the same object.
const tokenCache = new WeakMap<object, readonly Token[]>();

/** Draws a block for the selection at `selection`. */
export function drawBlock(
  doc: Node,
  look: BlockLook,
  selection: Range | null,
  context: DrawContext,
  drawing: Drawing = {},
): Block {
  const { from, to, starts } = place(doc, look);
  return { look, from, to, starts, ...decorate(doc, look, from, to, starts, selection, context, drawing) };
}

type Drawn = Pick<Block, "key" | "outer" | "inner">;

/** A drawing made once, when first asked for. */
interface Later {
  made?: Drawn;
  make: () => Drawn;
}

/**
 * A block placed now and drawn the first time its drawing is asked for.
 * The drawing counts from the block's start and the block's lines move
 * only as a whole, so it's the same wherever the block has moved to by
 * then. A block is drawn later only while the selection doesn't touch
 * it, which draws it as no selection would.
 *
 * Its directives are taken back when it's placed, so each keeps who it is
 * and the ones that left go at once, and the drawing gives each the same
 * place when it's made.
 */
export class LaterBlock implements Block {
  readonly look: BlockLook;
  readonly from: number;
  readonly to: number;
  readonly starts: readonly number[];
  readonly directives: readonly DirectiveSlot[];
  readonly #drawing: Later;

  constructor(
    look: BlockLook,
    from: number,
    to: number,
    starts: readonly number[],
    directives: readonly DirectiveSlot[],
    drawing: Later,
  ) {
    this.look = look;
    this.from = from;
    this.to = to;
    this.starts = starts;
    this.directives = directives;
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
    return new LaterBlock(look, from, to, this.starts, this.directives, this.#drawing);
  }

  #drawn(): Drawn {
    const drawing = this.#drawing;
    drawing.made ??= drawing.make();
    return drawing.made;
  }
}

/** Places a block, and leaves drawing it for when the drawing is asked for. */
export function drawLater(
  doc: Node,
  look: BlockLook,
  selection: Range | null,
  context: DrawContext,
  drawing: Drawing = {},
): Block {
  const { from, to, starts } = place(doc, look);
  const directives = claimDirectives(doc, look, from, to, starts, context, drawing.claims ?? new Claims());
  const { marks } = drawing;
  return new LaterBlock(look, from, to, starts, directives, {
    make: () => {
      const claims = ownClaims(from, directives);
      return decorate(doc, look, from, to, starts, selection, context, { claims, marks });
    },
  });
}

/** Draws a block again where it already is, for another selection. */
export function redrawBlock(
  doc: Node,
  block: Block,
  selection: Range | null,
  context: DrawContext,
  marks: readonly Mark[] = [],
): Block {
  const { look, from, to, starts } = block;
  const claims = ownClaims(from, block.directives);
  return { look, from, to, starts, ...decorate(doc, look, from, to, starts, selection, context, { claims, marks }) };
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
  given: Drawing,
): { key: string; outer: Decoration[]; inner: DecorationSet; directives: DirectiveSlot[] } {
  const { look } = block;
  const own = ownOf(doc, from, to);
  let ownText: string | undefined;
  const text = () => (ownText ??= textBetween(own, 0, own.content.size));
  const posOf = (offset: number) => posIn(starts, offset);
  const lineStart = (line: number) => (starts[line] ?? 0) + line;
  const at = within(block, selection);
  const inner: Decoration[] = [];
  const inline = (range: Range, className: string, attrs: Attrs = {}) => {
    if (range.to <= range.from) return;
    inner.push(Decoration.inline(posOf(range.from), posOf(range.to), { class: className, ...attrs }));
  };

  const lineAttrs = new Map<number, Attrs>();
  const lineClasses = new Map<number, string[]>();
  const addLine = (line: number, className: string) => {
    const list = lineClasses.get(line);
    if (list) list.push(className);
    else lineClasses.set(line, [className]);
  };

  // A link being edited takes a click as text, and says so with a class.
  const editing = look.links.filter((link) => beingEdited(link, at)).map((link) => link.range);
  for (const span of look.spans) {
    const name = SPAN_CLASS[span.style];
    if (span.style === "link" && editing.some((range) => range.from <= span.range.from && span.range.to <= range.to)) {
      inline(span.range, `${name} qm-link-editing`);
    } else {
      const className = span.tag ? `${name} qm-tag-${span.tag.toLowerCase()}` : name;
      inline(span.range, className, span.style === "link" ? LINK : undefined);
    }
  }

  // Each directive the app draws keeps who it is, whether it draws now or
  // shows its source, so its widget comes back as the same one.
  const directives: DirectiveSlot[] = [];
  const claim = claimer(from, starts, text, context, given.claims ?? new Claims(), directives);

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
      const { block: drawing } = glyph;
      const claimed = drawing.kind === "directive" ? claim(drawing.directive) : undefined;
      if (show) return;
      for (let line = drawing.first; line <= drawing.last; line++) drawn.add(line);
      const last = drawing.last;
      const after = lineStart(last) + (own.maybeChild(last)?.nodeSize ?? 2);
      const back = marker.range.to - drawing.caret;
      outer.push(
        claimed
          ? directiveBlockWidget(claimed.slot, claimed.data, claimed.spec, after, back, context.registry)
          : blockWidget(drawing, after, back, context),
      );
      return;
    }
    const claimed = glyph?.kind === "directive" ? claim(glyph.directive) : undefined;
    if (glyph?.kind === "formula" && show) inline(marker.range, "qm-math");
    else if (show) inline(marker.range, "qm-marker");
    else inline(marker.range, "qm-marker qm-hidden", HIDDEN);
    if (show) return;
    if (marker.fold !== undefined) folded.add(marker.fold);
    if (!glyph) return;
    if (glyph.kind === "rule") {
      const line = lineOf(starts, marker.range.from);
      addLine(line, "qm-rule-drawn");
      lineAttrs.set(line, SEPARATOR);
    } else if (claimed && glyph.kind === "directive") {
      const forward = glyph.directive.caret - marker.range.from;
      const at = posOf(marker.range.from);
      inner.push(directiveTextWidget(claimed.slot, claimed.data, claimed.spec, at, forward, context.registry));
    } else {
      const widget = glyphWidget(glyph, posOf(marker.range.from), context, context.toggle);
      if (widget) inner.push(widget);
    }
  });

  const { marks } = given;
  if (marks && marks.length > 0) {
    const { from: start, to: end } = block.range;
    for (let index = firstEndingAfter(marks, start); index < marks.length; index++) {
      const mark = marks[index];
      if (!mark || mark.range.from >= end) break;
      const markFrom = Math.max(mark.range.from, start) - start;
      const markTo = Math.min(mark.range.to, end) - start;
      if (markTo > markFrom) {
        inner.push(Decoration.inline(posOf(markFrom), posOf(markTo), markAttrs(mark, context.markStyles)));
      }
    }
  }

  if (context.highlight && look.code.length > 0) {
    for (const fence of look.code) {
      let tokens = tokenCache.get(fence);
      if (!tokens) {
        tokens = context.highlight(text().slice(fence.range.from, fence.range.to), fence.lang);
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
    for (const table of look.tables) {
      const delimiter = look.markers.findIndex(
        (marker) => marker.range.from === table.delimiter.from && marker.fold !== undefined,
      );
      const padDelimiter = delimiter === -1 || shown[delimiter] === true;
      for (const pad of tablePads(text(), table, look.markers, shown, padDelimiter)) {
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
    if (line.heading !== undefined) {
      addLine(line.line, `qm-heading qm-h${line.heading}`);
      lineAttrs.set(line.line, { role: "heading", "aria-level": String(line.heading) });
    }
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
    const attrs = { class: classes.join(" "), ...(drawn.has(line) ? undefined : lineAttrs.get(line)) };
    outer.push(Decoration.node(start, start + own.child(line).nodeSize, attrs));
  }
  outer.sort((a, b) => a.from - b.from || a.to - b.to);
  key += `:${editingKey(look, at)}`;
  return { key, outer, inner: DecorationSet.create(own, inner), directives };
}

/** A block's lines on their own, so a position in it is its offset plus its line. */
function ownOf(doc: Node, from: number, to: number): Node {
  return doc.type.create(null, doc.content.cut(from, to));
}

/** Where an offset in a block is in the block's own lines. */
function posIn(starts: readonly number[], offset: number): number {
  return offset + lineOf(starts, offset) + 1;
}

/** A directive the app draws: who it is, what it reads, and what draws it. */
interface Claimed {
  slot: DirectiveSlot;
  data: DirectiveData;
  spec: DirectiveSpec;
}

/**
 * Takes a directive of the block placed at `from` back from `claims`, or
 * gives it a new place if it wasn't there, and notes it in `slots`. `text`
 * is the block's own text.
 */
function claimer(
  from: number,
  starts: readonly number[],
  text: () => string,
  context: DrawContext,
  claims: Claims,
  slots: DirectiveSlot[],
): (directive: Directive) => Claimed | undefined {
  return (directive) => {
    const spec = specFor(context.directives, directive);
    if (!spec) return undefined;
    const pos = posIn(starts, directive.range.from);
    const data = directiveData(directive, text());
    const slot = claims.take(directive.name, directive.form, from + pos, pos, JSON.stringify(data));
    slots.push(slot);
    return { slot, data, spec };
  };
}

/** The directives the app draws in a block, in the order drawing it takes them. */
function claimDirectives(
  doc: Node,
  block: BlockLook,
  from: number,
  to: number,
  starts: readonly number[],
  context: DrawContext,
  claims: Claims,
): DirectiveSlot[] {
  const slots: DirectiveSlot[] = [];
  if (context.directives.size === 0) return slots;
  let text: string | undefined;
  const own = () => {
    const node = ownOf(doc, from, to);
    return textBetween(node, 0, node.content.size);
  };
  const claim = claimer(from, starts, () => (text ??= own()), context, claims, slots);
  for (const { glyph } of block.look.markers) {
    if (glyph?.kind === "block" && glyph.block.kind === "directive") claim(glyph.block.directive);
    else if (glyph?.kind === "directive") claim(glyph.directive);
  }
  return slots;
}

/** The index of the first mark that ends after `offset`, by halving. */
function firstEndingAfter(marks: readonly Mark[], offset: number): number {
  let low = 0;
  let high = marks.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((marks[middle]?.range.to ?? 0) <= offset) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** A mark's class, data and style, from the look its kind is given. */
function markAttrs(mark: Mark, styles: MarkStyles | undefined): Record<string, string> {
  const attrs: Record<string, string> = {
    class: `qm-mark qm-mark-${mark.kind.replace(/[^\w-]/g, "_")}`,
    "data-mark": mark.id,
    "data-mark-kind": mark.kind,
  };
  const style = styles?.[mark.kind];
  if (style) {
    const rules: string[] = [];
    if (style.background) rules.push(`background-color: ${style.background}`);
    if (style.foreground) rules.push(`color: ${style.foreground}`);
    if (style.radius !== undefined) {
      rules.push(`border-radius: ${typeof style.radius === "number" ? `${style.radius}px` : style.radius}`);
    }
    if (rules.length > 0) attrs.style = rules.join("; ");
  }
  return attrs;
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
