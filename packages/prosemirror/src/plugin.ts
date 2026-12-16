// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// The plugin: it keeps the core in step with the document, draws each
// block, and draws again only what a change or a selection touched.
//
// A change reaches the core as one replacement, the smallest range of text
// the transaction touched, and the core says which blocks read differently.
// The others keep their drawing and move along. A selection that moves
// draws again only the blocks it left or entered, and of those only the
// ones where a marker shows or hides.
//
// A change that makes much of the text read differently, as a fence opened
// near the top of a long note does, draws the lines near it at once. The
// rest keep their old drawing until the lines on screen are drawn, right
// after the change, and the others a slice at a time once the typing rests.

import { type BlockLook, type Changed, Document, type Mark, type Range, shows, touches } from "@quietmark/core";
import type { Node } from "prosemirror-model";
import { type Command, type EditorState, Plugin, TextSelection, type Transaction } from "prosemirror-state";
import type { Mapping } from "prosemirror-transform";
import type { EditorView } from "prosemirror-view";
import { insertText, pressKey, toggleTask } from "./commands.js";
import {
  type QuietmarkMeta,
  type QuietmarkOptions,
  type QuietmarkState,
  coreOf,
  quietmarkKey,
  selectionOf,
  syncCore,
  withDirectives,
} from "./core.js";
import { BlockDecorations } from "./decorations.js";
import {
  type MarksRecord,
  MarksStep,
  type PlacedMark,
  type SteppedMarks,
  applyStepped,
  mapRecord,
  markChanges,
  steppedMarks,
} from "./history.js";
import { Claims, DirectiveRegistry, type DirectiveSpec } from "./directives.js";
import {
  type Block,
  type DrawContext,
  blocksTouching,
  drawBlock,
  drawLater,
  redrawBlock,
  beingEdited,
  shiftBlock,
  showingKey,
  within,
} from "./draw.js";
import { offsetAt, posAt, sliceOf, textBetween, textLength, textOf } from "./schema.js";
import {
  NONE,
  type Span,
  type Stale,
  addStale,
  freshen,
  freshenKey,
  joined,
  mapStale,
  minus,
  near,
  nextPiece,
  oldPieces,
  overlaps,
  pacing,
  snap,
  staleAt,
} from "./stale.js";
import { setBoxEditable, taskBoxes } from "./widgets.js";

const HELD_MS = 250;
// Stale lines wait until the typing rests this long, then draw in slices of
// at most this many milliseconds, a frame apart.
const BUSY_MS = 100;
const SLICE_MS = 6;
const FRAME_MS = 16;
const SAFE_LINK = /^(https?:|mailto:)/i;
// How long after Escape a Tab leaves the editor rather than indents.
const LEAVE_MS = 2000;
const MODIFIERS: ReadonlySet<string> = new Set(["Shift", "Control", "Alt", "Meta"]);
// How far a press on a link moves before it's a drag and not a click, in
// pixels, as for ProseMirror's own clicks.
const CLICK_SLOP = 8;

/** The range of the new document a transaction changed, or null. */
function changedRange(tr: Transaction): Range | null {
  let from = Infinity;
  let to = -Infinity;
  const { maps } = tr.mapping;
  maps.forEach((map, index) => {
    map.forEach((_oldStart, _oldEnd, start, end) => {
      const rest = tr.mapping.slice(index + 1);
      from = Math.min(from, rest.map(start, -1));
      to = Math.max(to, rest.map(end, 1));
    });
  });
  return from <= to ? { from, to } : null;
}

/**
 * Offers a block's directives to be taken back, where each one's first
 * character is now: through `mapping` for a block drawn before a change,
 * where it is for one drawn after.
 */
function offerDirectives(claims: Claims, block: Block | undefined, mapping?: Mapping): void {
  // A block not drawn yet holds none.
  if (!block?.directives) return;
  for (const slot of block.directives) {
    const pos = block.from + slot.at;
    if (!mapping) {
      claims.offer(slot, pos);
      continue;
    }
    const mapped = mapping.mapResult(pos, 1);
    if (mapped.deletedAfter) claims.lose(slot);
    else claims.offer(slot, mapped.pos);
  }
}

/** Where line `pos` is on opens, or with `end`, where it closes. */
function lineEdge(doc: Node, pos: number, end: boolean): number {
  const $pos = doc.resolve(pos);
  if ($pos.depth === 0) return pos;
  return end ? $pos.after(1) : $pos.before(1);
}

/**
 * What reading a change gives: the blocks, the lines left to draw, the
 * marks, what's left to trim, and whether the core took in the mark the
 * change inserts. `left` is the marks the change left before that mark went
 * in, and `removed` the ones it took, placed by the text that stands in for
 * them now.
 */
interface Read {
  blocks: Block[];
  stale: Stale;
  marks: readonly Mark[];
  left: readonly Mark[];
  removed: PlacedMark[];
  trim: Range[];
  marked: boolean;
}

/** The looks of the blocks a change added, and of the ones it read again. */
interface Looks {
  added: readonly BlockLook[];
  reread: readonly (BlockLook | undefined)[];
}

function looksOf(core: Document, changed: Changed): Looks {
  return {
    added: core.blocks(changed.at, changed.at + changed.added),
    reread: changed.reread.map((index) => core.block(index)),
  };
}

/** How many characters of the text read differently, by `looks`. */
function sizeOf(looks: Looks): number {
  const first = looks.added[0];
  const last = looks.added.at(-1);
  let size = first && last ? last.range.to - first.range.from : 0;
  for (const look of looks.reread) if (look) size += look.range.to - look.range.from;
  return size;
}

/**
 * The blocks after the core reported `changed`: the ones before it as they
 * were, the ones it read again drawn anew, and the ones after it moved by
 * `chars` characters and `lines` lines. `mapping` takes the old blocks'
 * positions to the new document's, when the text changed. With `later`,
 * the new blocks are placed now and drawn when first shown.
 */
function redraw(
  drawn: QuietmarkState,
  doc: Node,
  old: readonly Block[],
  changed: Changed,
  selection: Range | null,
  marks: readonly Mark[],
  moved: { mapping: Mapping; chars: number; lines: number } | null,
  looks: Looks = looksOf(drawn.core, changed),
  later = false,
): Block[] {
  const { context } = drawn;
  const { at, removed, reread } = changed;
  const claims = new Claims();
  for (let index = at; index < at + removed; index++) offerDirectives(claims, old[index], moved?.mapping);
  // The added blocks' looks hold their places until they're drawn, after
  // the blocks read again are offered, which are counted after them.
  const blocks = old.slice(0, at) as Block[];
  const fresh = blocks.length;
  for (const look of looks.added) blocks.push(look as unknown as Block);
  for (let index = at + removed; index < old.length; index++) {
    const block = old[index];
    if (block) blocks.push(moved ? shiftBlock(block, moved.chars, moved.lines) : block);
  }
  for (const index of reread) offerDirectives(claims, blocks[index]);
  const draw = later ? drawLater : drawBlock;
  const drawing = { claims, marks };
  looks.added.forEach((look, offset) => {
    blocks[fresh + offset] = draw(doc, look, selection, context, drawing);
  });
  reread.forEach((index, place) => {
    const look = looks.reread[place];
    if (look) blocks[index] = draw(doc, look, selection, context, drawing);
  });
  context.registry.drop(claims.left());
  return blocks;
}

/**
 * The lines left to draw after a change that rewrote `replaced` of the old
 * text and gave `blocks`. With `long`, the lines it made read differently
 * keep showing what they showed, past the ones around `end`; without, the
 * ones left from before stay left unless it drew them.
 */
function staleAfter(
  drawn: QuietmarkState,
  tr: Transaction,
  blocks: readonly Block[],
  changed: Changed,
  replaced: Range,
  long: boolean,
  end: number,
): Stale {
  const was = drawn.decorations.stale;
  if (!long && was.spans.length === 0) return NONE;
  const { before, doc } = tr;
  const { at, added, reread } = changed;
  // The lines the change rewrote, which open at `rewrote` before and after
  // it and close at `closed` before it.
  const rewrote = lineEdge(doc, posAt(doc, replaced.from), false);
  const closed = lineEdge(before, posAt(before, replaced.to), true);
  const delta = doc.content.size - before.content.size;
  const rewritten: Span = { from: rewrote, to: closed + delta };
  const dirty = joined([
    rewritten,
    ...(added > 0 ? [{ from: blocks[at]?.from ?? 0, to: blocks[at + added - 1]?.to ?? 0 }] : []),
    ...reread.map((index) => ({ from: blocks[index]?.from ?? 0, to: blocks[index]?.to ?? 0 })),
  ]);
  let stale = mapStale(was, rewrote, closed, delta);
  if (!long) {
    for (const span of dirty) stale = freshen(stale, span);
    return stale;
  }
  // Lines that read differently now keep showing what they showed, until
  // they're drawn: an old block's drawing, or a piece they already had.
  const kept = minus(minus(dirty, stale.spans), [rewritten]);
  const pieces = kept.flatMap((part) => oldPieces(drawn.blocks, part, rewrote, delta));
  stale = addStale(stale, dirty, pieces);
  return freshen(stale, near(doc, blocks, end));
}

/**
 * `stale` with the lines of each of `marks` in `doc` drawn, so a mark that
 * came or went shows so at once. Its block is drawn already.
 */
function freshenMarks(stale: Stale, doc: Node, blocks: readonly Block[], marks: readonly Mark[]): Stale {
  let out = stale;
  for (const mark of marks) {
    if (out.spans.length === 0) break;
    out = freshen(out, snap(doc, blocks, { from: posAt(doc, mark.range.from), to: posAt(doc, mark.range.to) }));
  }
  return out;
}

/** The marks in only one of `before` and `after`. */
function marksDiffering(before: readonly Mark[], after: readonly Mark[]): Mark[] {
  if (before === after) return [];
  const keyOf = (mark: Mark) => `${mark.range.from}:${mark.range.to}:${mark.kind}:${mark.id}`;
  const was = new Set(before.map(keyOf));
  const now = new Set(after.map(keyOf));
  return [...before.filter((mark) => !now.has(keyOf(mark))), ...after.filter((mark) => !was.has(keyOf(mark)))];
}

/**
 * `blocks` with each block that holds a mark of `differ`, the ones in only
 * one of the marks before and `after`, drawn anew, unless it is new since
 * `prior`. The core names the
 * blocks that read differently, and a mark over plain text reads the same,
 * but the editor draws each mark itself.
 */
function redrawMarked(
  drawn: QuietmarkState,
  doc: Node,
  prior: readonly Block[],
  blocks: readonly Block[],
  selection: Range | null,
  differ: readonly Mark[],
  after: readonly Mark[],
): readonly Block[] {
  if (differ.length === 0) return blocks;
  const kept = new Set(prior);
  const reread = new Set<number>();
  for (const mark of differ) {
    for (const index of blocksTouching(blocks, mark.range)) {
      const block = blocks[index];
      if (block && kept.has(block)) reread.add(index);
    }
  }
  if (reread.size === 0) return blocks;
  const changed = { at: 0, removed: 0, added: 0, reread: [...reread].sort((a, b) => a - b) };
  return redraw(drawn, doc, blocks, changed, selection, after, null);
}

/** Every block read anew, each directive taken back where it now is. */
function redrawAll(
  drawn: QuietmarkState,
  doc: Node,
  old: readonly Block[],
  selection: Range | null,
  marks: readonly Mark[],
  mapping?: Mapping,
): Block[] {
  const changed = { at: 0, removed: old.length, added: drawn.core.blockCount, reread: [] };
  if (!mapping) return redraw(drawn, doc, old, changed, selection, marks, null);
  const claims = new Claims();
  for (const block of old) offerDirectives(claims, block, mapping);
  const drawing = { claims, marks };
  const blocks = drawn.core.blocks().map((look) => drawBlock(doc, look, selection, drawn.context, drawing));
  drawn.context.registry.drop(claims.left());
  return blocks;
}

/** Moves marks through a replacement of `range`, which takes in each mark it touches. */
export function mapMarks(marks: readonly Mark[], range: Range, inserted: number): readonly Mark[] {
  const shift = inserted - (range.to - range.from);
  let out: Mark[] | null = null;
  marks.forEach((mark, index) => {
    const kept = mark.range.to <= range.from || mark.range.from >= range.to;
    const moves = kept && mark.range.from >= range.to && shift !== 0;
    if (kept && !moves && !out) return;
    out ??= marks.slice(0, index);
    if (!kept) return;
    out.push(moves ? { ...mark, range: { from: mark.range.from + shift, to: mark.range.to + shift } } : mark);
  });
  return out ?? marks;
}

/**
 * The marks after a transaction the core couldn't follow: each moved along,
 * and gone if the transaction changed any of its text. The ones gone go in
 * `dropped`.
 */
function mapMarksThrough(marks: readonly Mark[], tr: Transaction, dropped: Mark[]): Mark[] {
  const out: Mark[] = [];
  for (const mark of marks) {
    const from = tr.mapping.mapResult(posAt(tr.before, mark.range.from), 1);
    const to = tr.mapping.mapResult(posAt(tr.before, mark.range.to), -1);
    const was = textBetween(tr.before, posAt(tr.before, mark.range.from), posAt(tr.before, mark.range.to));
    if (!from.deleted && !to.deleted && to.pos > from.pos && textBetween(tr.doc, from.pos, to.pos) === was) {
      out.push({ ...mark, range: { from: offsetAt(tr.doc, from.pos), to: offsetAt(tr.doc, to.pos) } });
    } else {
      dropped.push(mark);
    }
  }
  return out;
}

/**
 * Marks a change took, placed for the history: `stretch` is the text that
 * stands in for `replaced` of the old text, as positions in the new
 * document, and each mark sits where it was in `replaced`.
 */
function placeTaken(before: Node, taken: readonly Mark[], replaced: Range, stretch: Range): PlacedMark[] {
  return taken.map((mark) => ({
    id: mark.id,
    kind: mark.kind,
    around: stretch,
    span: replaced.to - replaced.from,
    at: { from: mark.range.from - replaced.from, to: mark.range.to - replaced.from },
    text: textBetween(before, posAt(before, mark.range.from), posAt(before, mark.range.to)),
  }));
}

/**
 * Gives the core a transaction's change and returns the blocks after it:
 * the ones before the change as they were, the ones the core read again
 * drawn anew, and the ones after it moved along.
 *
 * A change that makes more than a few pages read differently draws the
 * lines near it now and leaves the rest stale, showing their old drawing,
 * for the view to draw a piece at a time. Its new blocks are drawn when
 * first shown.
 *
 * An edit that reaches into a mark takes the whole mark, but the editor
 * made only the edit. The core is given the edit widened over the mark,
 * with the mark's untouched text as part of what it inserts, so its text
 * and the editor's stay the same; that text is what `trim` names, for the
 * plugin to take away next, in the same undo step.
 *
 * A change that is exactly the text of `mark`, the mark `insertMark` adds,
 * goes to the core as that mark, which reads again only the blocks it
 * touches rather than the whole text.
 */
function readChange(drawn: QuietmarkState, tr: Transaction, selection: Range | null, mark?: Mark): Read {
  const { core, head } = drawn;
  const before = tr.before;
  const doc = tr.doc;
  const range = head.doc === before ? changedRange(tr) : null;
  const chars = textLength(doc) - textLength(before);
  const fromOffset = range ? offsetAt(doc, range.from, "down") : 0;
  const toBefore = range ? offsetAt(before, range.to - (doc.content.size - before.content.size), "up") : 0;
  if (!range || toBefore < fromOffset || toBefore + chars < fromOffset) {
    // The core holds some other text, or the change can't be told apart:
    // read it all.
    const dropped: Mark[] = [];
    const marks = mapMarksThrough(drawn.marks, tr, dropped);
    core.setText(textOf(doc));
    if (marks.length > 0) core.setMarks(marks);
    head.doc = doc;
    const kept = core.marks;
    const blocks = redrawAll(drawn, doc, drawn.blocks, selection, kept, tr.mapping);
    const whole = { from: 0, to: textLength(before) };
    const removed = placeTaken(before, dropped, whole, { from: 0, to: doc.content.size });
    return { blocks, stale: NONE, marks: kept, left: kept, removed, trim: [], marked: false };
  }
  let insert = textBetween(doc, posAt(doc, fromOffset), posAt(doc, toBefore + chars));
  let replaced: Range = { from: fromOffset, to: toBefore };
  let marks = drawn.marks;
  let removed: PlacedMark[] = [];
  const trim: Range[] = [];
  if (marks.length > 0) {
    const wide = core.widen(replaced);
    if (wide.from !== replaced.from || wide.to !== replaced.to) {
      const left = textBetween(before, posAt(before, wide.from), posAt(before, fromOffset));
      const right = textBetween(before, posAt(before, toBefore), posAt(before, wide.to));
      const end = fromOffset + insert.length;
      if (left) trim.push({ from: wide.from, to: fromOffset });
      if (right) trim.push({ from: end, to: end + right.length });
      insert = left + insert + right;
      replaced = wide;
    }
    const kept = mapMarks(marks, replaced, insert.length);
    if (kept.length < marks.length) {
      const taken = marks.filter((each) => each.range.to > replaced.from && each.range.from < replaced.to);
      const stretch = { from: posAt(doc, replaced.from), to: posAt(doc, replaced.from + insert.length) };
      removed = placeTaken(before, taken, replaced, stretch);
    }
    marks = kept;
  }
  const left = marks;
  const marked =
    mark !== undefined &&
    trim.length === 0 &&
    mark.range.from === replaced.from &&
    mark.range.to === replaced.from + insert.length;
  let changed: Changed;
  if (marked) {
    changed = core.insertMark(replaced, { id: mark.id, kind: mark.kind, text: insert });
    marks = core.marks;
  } else {
    changed = core.replace(replaced, insert);
  }
  head.doc = doc;
  const lines = doc.childCount - before.childCount;
  const looks = looksOf(core, changed);
  const long = insert.length + sizeOf(looks) > pacing.threshold;
  const moved = { mapping: tr.mapping, chars, lines };
  const blocks = redraw(drawn, doc, drawn.blocks, changed, selection, marks, moved, looks, long);
  const stale = staleAfter(drawn, tr, blocks, changed, replaced, long, range.to);
  return { blocks, stale, marks, left, removed, trim, marked };
}

/** Where ranges of text in a transaction's old document are in its new one. */
function mapRanges(ranges: readonly Range[], tr: Transaction): Range[] {
  const out: Range[] = [];
  for (const range of ranges) {
    const from = tr.mapping.map(posAt(tr.before, range.from), 1);
    const to = tr.mapping.map(posAt(tr.before, range.to), -1);
    if (to > from) out.push({ from: offsetAt(tr.doc, from), to: offsetAt(tr.doc, to) });
  }
  return out;
}

/** Where a selection drawn in the old document is in the new one. */
function mapSelection(selection: Range, tr: Transaction): Range {
  const from = tr.mapping.map(posAt(tr.before, selection.from), -1);
  const to = tr.mapping.map(posAt(tr.before, selection.to), 1);
  return { from: offsetAt(tr.doc, from, "down"), to: offsetAt(tr.doc, to, "up") };
}

const sameRange = (a: Range | null, b: Range | null): boolean =>
  a === b || (!!a && !!b && a.from === b.from && a.to === b.to);

/**
 * Draws again the blocks whose markers show differently now that the
 * selection moved from `from` to `to`: only the blocks either touches can.
 */
function follow(
  blocks: readonly Block[],
  doc: Node,
  from: Range | null,
  to: Range | null,
  context: DrawContext,
  marks: readonly Mark[],
): readonly Block[] {
  if (sameRange(from, to)) return blocks;
  const indexes = new Set<number>();
  if (from) for (const index of blocksTouching(blocks, from)) indexes.add(index);
  if (to) for (const index of blocksTouching(blocks, to)) indexes.add(index);
  let out: Block[] | null = null;
  for (const index of indexes) {
    const block = blocks[index];
    if (!block || showingKey(block.look, to) === block.key) continue;
    out ??= [...blocks];
    out[index] = redrawBlock(doc, block, to, context, marks);
  }
  return out ?? blocks;
}

/** The block a line of the document is in, by halving. */
function blockOnLine(blocks: readonly Block[], line: number): Block | undefined {
  let low = 0;
  let high = blocks.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const block = blocks[middle];
    if (!block) return undefined;
    if (line < block.look.line) high = middle - 1;
    else if (line > block.look.line + block.starts.length - 1) low = middle + 1;
    else return block;
  }
  return undefined;
}

/** The block an offset falls in, by halving. */
function blockAtOffset(blocks: readonly Block[], offset: number): Block | undefined {
  const [index] = blocksTouching(blocks, { from: offset, to: offset });
  return index === undefined ? undefined : blocks[index];
}

/**
 * Moves the caret into a drawn block next to it. Its lines take no room on
 * the page, so the browser's own step up or down would pass them by.
 */
function stepIntoBlock(view: EditorView, up: boolean): boolean {
  const { state } = view;
  const { selection, doc } = state;
  const drawn = quietmarkKey.getState(state);
  if (!drawn || !selection.empty) return false;
  const line = selection.$head.index(0) + (up ? -1 : 1);
  if (line < 0 || line >= doc.childCount) return false;
  const block = blockOnLine(drawn.blocks, line);
  if (!block) return false;
  const at = within(block.look, drawn.selection);
  const relative = line - block.look.line;
  const marker = block.look.look.markers.find(
    (each) =>
      each.glyph?.kind === "block" &&
      (up ? each.glyph.block.last : each.glyph.block.first) === relative &&
      !shows(each, at),
  );
  if (!marker || !view.endOfTextblock(up ? "up" : "down")) return false;
  const offset = block.look.range.from + (up ? marker.range.to : marker.range.from);
  view.dispatch(state.tr.setSelection(TextSelection.create(doc, posAt(doc, offset))).scrollIntoView());
  return true;
}

/** The part of the window the editor shows through. */
interface Shown {
  top: number;
  bottom: number;
  /** The editor's own box. */
  box: DOMRect;
}

/** The part of the window the editor shows through, or null when none of it shows. */
function shownPart(view: EditorView): Shown | null {
  const box = view.dom.getBoundingClientRect();
  let top = Math.max(box.top, 0);
  let bottom = Math.min(box.bottom, window.innerHeight);
  for (let node: HTMLElement | null = view.dom.parentElement; node; node = node.parentElement) {
    if (getComputedStyle(node).overflowY === "visible") continue;
    const clip = node.getBoundingClientRect();
    top = Math.max(top, clip.top);
    bottom = Math.min(bottom, clip.bottom);
  }
  if (bottom <= top || box.width <= 0) return null;
  return { top, bottom, box };
}

/** The lines `shown`, with half a screen more on each side, or null when none are laid out. */
function shownSpan(view: EditorView, shown: Shown): Span | null {
  const { top, bottom, box } = shown;
  const margin = (bottom - top) / 2;
  const left = box.left + box.width / 2;
  const from = view.posAtCoords({ left, top: Math.max(box.top, top - margin) + 1 });
  const to = view.posAtCoords({ left, top: Math.min(box.bottom, bottom + margin) - 1 });
  if (!from || !to) return null;
  return { from: Math.min(from.pos, to.pos), to: Math.max(from.pos, to.pos) + 1 };
}

/** Where the line at `pos` starts on screen, or null when it isn't drawn. */
function lineTop(view: EditorView, pos: number): number | null {
  const dom = view.nodeDOM(pos);
  return dom instanceof HTMLElement ? dom.getBoundingClientRect().top : null;
}

/** The first line `shown`: where it is in the document, and where it starts on screen. */
function firstShown(view: EditorView, shown: Shown): { pos: number; top: number } | null {
  const found = view.posAtCoords({ left: shown.box.left + shown.box.width / 2, top: shown.top + 1 });
  if (!found) return null;
  const at = view.state.doc.resolve(found.pos);
  const pos = at.depth > 0 ? at.before(1) : found.pos;
  const top = lineTop(view, pos);
  return top === null ? null : { pos, top };
}

/**
 * Notes where the first line `shown` starts on screen, and returns what
 * scrolls it back there once lines have drawn, unless the text changed.
 */
function holdFirstLine(view: EditorView, shown: Shown): () => void {
  const first = firstShown(view, shown);
  const { doc } = view.state;
  return () => {
    if (!first || view.state.doc !== doc) return;
    const top = lineTop(view, first.pos);
    if (top !== null && Math.abs(top - first.top) >= 0.5) scrollEditor(view, top - first.top);
  };
}

/**
 * Scrolls what scrolls the editor, the nearest box that does or else the
 * page, by `by`. Browsers keep whole pixels, and some drop the rest rather
 * than round it, so this rounds.
 */
function scrollEditor(view: EditorView, by: number): void {
  for (let node: HTMLElement | null = view.dom; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node);
    if ((overflowY === "auto" || overflowY === "scroll") && node.scrollHeight > node.clientHeight) {
      node.scrollTop = Math.round(node.scrollTop + by);
      return;
    }
  }
  window.scrollTo(window.scrollX, Math.round(window.scrollY + by));
}

const onMac = (): boolean =>
  typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/.test(navigator.platform);

/** A link's address, if it has one, and whether it's being edited. */
interface FoundLink {
  url: string | undefined;
  editing: boolean;
}

/**
 * The link at a text offset. With `touching`, a link the offset is at
 * either end of counts, as it does for the caret; without it, only a link
 * the character after the offset is in.
 */
function linkAt(drawn: QuietmarkState, offset: number, touching: boolean): FoundLink | null {
  const block = blockAtOffset(drawn.blocks, offset);
  if (!block) return null;
  const at = offset - block.look.range.from;
  const link = block.look.look.links.find((each) =>
    touching ? touches(each.range, { from: at, to: at }) : each.range.from <= at && at < each.range.to,
  );
  if (!link) return null;
  let { url } = link;
  // A reference link's address is in its definition, which any block can hold.
  if (url === undefined && link.ref !== undefined) {
    for (const each of drawn.blocks) {
      url = each.look.look.defines.links.find((definition) => definition.id === link.ref)?.url;
      if (url !== undefined) break;
    }
  }
  // Being edited as the drawing shows it, which a press holds as it was.
  return { url, editing: beingEdited(link, within(block.look, drawn.selection)) };
}

/** The link drawn under a press, from the element it landed on, which is what shows the pointer. */
function linkUnder(view: EditorView, target: EventTarget | null): FoundLink | null {
  const element = (target as Partial<Element> | null)?.closest?.(".qm-link");
  const drawn = quietmarkKey.getState(view.state);
  if (!element || !drawn || !view.dom.contains(element)) return null;
  return linkAt(drawn, offsetAt(view.state.doc, view.posAtDOM(element, 0)), false);
}

/** Opens `url` through `onLinkClick`, or in a new window, and says whether it did. */
function openUrl(view: EditorView, url: string, event: MouseEvent, options: QuietmarkOptions): boolean {
  if (options.onLinkClick) return options.onLinkClick(url, event, view) !== false;
  if (!SAFE_LINK.test(url)) return false;
  openWindow(url);
  return true;
}

function openWindow(url: string): void {
  window.open(url, "_blank", "noopener,noreferrer");
}

/**
 * Opens the link the caret is in or beside, for a key or a button, since a
 * click needs a pointer. `open` is called with its address and returns
 * `false` to leave it. Without `open`, web and mail addresses open in a
 * new window, as they do for a click.
 */
export function followLink(open?: (url: string) => boolean | void): Command {
  return (state, dispatch) => {
    const drawn = quietmarkKey.getState(state);
    const url = drawn && linkAt(drawn, offsetAt(state.doc, state.selection.head), true)?.url;
    if (url === undefined || (!open && !SAFE_LINK.test(url))) return false;
    if (!dispatch) return true;
    if (open) return open(url) !== false;
    openWindow(url);
    return true;
  };
}

/**
 * Opens the link at a press with the open key, as a link the caret could
 * reach from there. With `editedOnly`, only a link being edited opens.
 */
function openLink(view: EditorView, event: MouseEvent, options: QuietmarkOptions, editedOnly: boolean): boolean {
  const found = view.posAtCoords({ left: event.clientX, top: event.clientY });
  const drawn = quietmarkKey.getState(view.state);
  if (!found || !drawn) return false;
  const link = linkAt(drawn, offsetAt(view.state.doc, found.pos), true);
  if (link?.url === undefined || (editedOnly && !link.editing)) return false;
  if (!openUrl(view, link.url, event, options)) return false;
  event.preventDefault();
  return true;
}

/** The word at `pos`, as a double click selects it, or the caret there. */
function wordAt(doc: Node, pos: number): TextSelection {
  const $pos = doc.resolve(pos);
  const at = $pos.parentOffset;
  if (typeof Intl.Segmenter === "function") {
    const words = new Intl.Segmenter(undefined, { granularity: "word" });
    for (const segment of words.segment($pos.parent.textContent)) {
      if (segment.index > at) break;
      const end = segment.index + segment.segment.length;
      if (segment.isWordLike && at <= end) {
        return TextSelection.create(doc, $pos.start() + segment.index, $pos.start() + end);
      }
    }
  }
  return TextSelection.create(doc, pos);
}

/** No key but the button: a press that a link in `"open"` mode takes. */
const plainPress = (event: MouseEvent): boolean =>
  event.button === 0 && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey;

/**
 * Moves the selection's head over a mark it stands at the edge of, keeping
 * its anchor, as Shift and an arrow do. Without it the head would step
 * inside the mark and snap back where it was.
 */
function extendOverMark(view: EditorView, left: boolean): boolean {
  const { state } = view;
  const drawn = quietmarkKey.getState(state);
  if (!drawn || drawn.marks.length === 0) return false;
  const { doc, selection } = state;
  const head = offsetAt(doc, selection.head);
  const mark = drawn.marks.find((each) => (left ? each.range.to : each.range.from) === head);
  if (!mark) return false;
  const to = posAt(doc, left ? mark.range.from : mark.range.to);
  view.dispatch(state.tr.setSelection(TextSelection.create(doc, selection.anchor, to)).scrollIntoView());
  return true;
}

function handleKey(view: EditorView, event: KeyboardEvent, options: QuietmarkOptions): boolean {
  if (event.isComposing || !view.editable) return false;
  if (event.altKey || event.metaKey || event.ctrlKey) return false;
  const run = (command: Command) => command(view.state, view.dispatch, view);
  switch (event.key) {
    case "Enter":
      return run(event.shiftKey ? insertText("\n") : pressKey("Enter"));
    case "Tab":
      if (options.tab === false) return false;
      return run(pressKey(event.shiftKey ? "ShiftTab" : "Tab"));
    case "Backspace":
      return run(pressKey("Backspace"));
    case "Delete":
      return run(pressKey("Delete"));
    case "ArrowLeft":
    case "ArrowRight": {
      const left = event.key === "ArrowLeft";
      if (event.shiftKey) return extendOverMark(view, left);
      return run(pressKey(left ? "Left" : "Right"));
    }
    case "ArrowUp":
    case "ArrowDown":
      return !event.shiftKey && stepIntoBlock(view, event.key === "ArrowUp");
    default:
      return false;
  }
}

/** The one mark a transaction's steps bring back, if that's all they bring. */
function broughtBack(stepped: SteppedMarks | null): Mark | undefined {
  return stepped?.added.length === 1 ? stepped.added[0] : undefined;
}

/**
 * `record` with what an edit did to the marks added: the ones `read` says
 * it took, and the ones that went or came between what it left and `marks`.
 */
function recordChange(record: MarksRecord | null, read: Read, marks: readonly Mark[], doc: Node): MarksRecord | null {
  const changes = marks === read.left ? null : markChanges(doc, read.left, marks);
  const removed = changes ? [...read.removed, ...changes.removed] : read.removed;
  const added = changes?.added ?? [];
  if (removed.length === 0 && added.length === 0) return record;
  if (!record) return { removed, added };
  return { removed: [...record.removed, ...removed], added: [...record.added, ...added] };
}

/**
 * Follows an edit that changed the marks: notes the change in the history,
 * and takes away what the edit left of the marks it reached into. Otherwise
 * moves a selection end that fell inside a mark to the mark's nearer edge.
 */
function keepMarksWhole(state: EditorState): Transaction | null {
  const drawn = quietmarkKey.getState(state);
  if (!drawn) return null;
  const { doc } = state;
  if (drawn.trim.length > 0 || drawn.record) {
    const { tr } = state;
    // The marks' step goes first, while the text reads as the edit left it,
    // so an undo runs it once the trimmed text is back.
    if (drawn.record) tr.step(new MarksStep(drawn.record.removed, drawn.record.added));
    const ranges = [...drawn.trim].sort((a, b) => b.from - a.from);
    for (const range of ranges) tr.delete(posAt(tr.doc, range.from), posAt(tr.doc, range.to));
    return tr.setMeta(quietmarkKey, { followUp: true } satisfies QuietmarkMeta);
  }
  if (drawn.marks.length === 0) return null;
  const { selection } = state;
  if (!(selection instanceof TextSelection)) return null;
  const anchor = offsetAt(doc, selection.anchor);
  const head = offsetAt(doc, selection.head);
  const core = coreOf(state);
  if (!core) return null;
  const forward = anchor <= head;
  const snapped = core.snap(forward ? { from: anchor, to: head } : { from: head, to: anchor });
  const [newAnchor, newHead] = forward ? [snapped.from, snapped.to] : [snapped.to, snapped.from];
  if (newAnchor === anchor && newHead === head) return null;
  return state.tr.setSelection(TextSelection.create(doc, posAt(doc, newAnchor), posAt(doc, newHead)));
}

/**
 * The editor's plugin. The document must be the line schema's, or one
 * shaped like it, and the core must be loaded with `init` first.
 */
export function quietmark(options: QuietmarkOptions = {}): Plugin<QuietmarkState> {
  const heldMs = options.heldMs ?? HELD_MS;
  const specs: readonly DirectiveSpec[] = options.directives ?? [];
  const context: DrawContext = {
    renderBlock: options.renderBlock,
    destroyBlock: options.destroyBlock,
    renderFormula: options.renderFormula,
    highlight: options.highlight,
    toggle: (pos) => toggleTask(pos),
    directives: new Map(specs.map((spec) => [spec.name, spec])),
    registry: new DirectiveRegistry(),
    markStyles: options.markStyles,
  };
  // Until when a Tab leaves the editor.
  let leaving = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const stopTimer = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  const tell = (view: EditorView, meta: QuietmarkMeta) => {
    if (!view.isDestroyed) view.dispatch(view.state.tr.setMeta(quietmarkKey, meta));
  };
  /** Markers stay as they were for `heldMs` more, then show for the selection. */
  const letGo = (view: EditorView) => {
    if (!quietmarkKey.getState(view.state)?.held) return;
    stopTimer();
    timer = setTimeout(() => {
      timer = null;
      tell(view, { held: false });
    }, heldMs);
  };
  /** A press is down, so markers stay as they were, in a focused editor. */
  const hold = (view: EditorView) => {
    stopTimer();
    if (!quietmarkKey.getState(view.state)?.held) tell(view, { held: true });
    if (!view.hasFocus()) view.focus();
  };
  const select = (view: EditorView, selection: TextSelection) => {
    if (view.isDestroyed) return;
    view.dispatch(view.state.tr.setSelection(selection).setMeta("pointer", true).scrollIntoView());
  };

  /** Selects the word under a double click, or the line under a triple one. */
  const selectMore = (view: EditorView, event: MouseEvent) => {
    const found = view.posAtCoords({ left: event.clientX, top: event.clientY });
    if (!found) return;
    hold(view);
    const { doc } = view.state;
    const $pos = doc.resolve(found.pos);
    select(view, event.detail === 2 ? wordAt(doc, found.pos) : TextSelection.create(doc, $pos.start(), $pos.end()));
  };

  // Ends the press on a link being watched, if there is one.
  let pressing: (() => void) | null = null;
  // The open key and a click put the caret in a link, not select its line.
  let caretClick = false;

  /**
   * Watches a press on a link, which opens it if it lets go where it went
   * down. In an editor you can type in, ProseMirror never hears of the
   * press, so the caret stays out of the link until it moves. A press that
   * drags selects from where it went down, and a click the app turns down
   * puts the caret there. A read-only editor leaves the press to ProseMirror
   * as well, and only listens.
   */
  const watch = (view: EditorView, down: MouseEvent, url: string, editable: boolean) => {
    const start = view.posAtCoords({ left: down.clientX, top: down.clientY });
    let dragging = false;
    const stop = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      if (pressing === stop) pressing = null;
    };
    const move = (event: MouseEvent) => {
      // A release outside the window may never come.
      if (event.buttons === 0) return stop();
      const far = Math.max(Math.abs(event.clientX - down.clientX), Math.abs(event.clientY - down.clientY));
      if (!dragging && far <= CLICK_SLOP) return;
      if (!editable || !start || view.isDestroyed) return stop();
      if (!dragging) {
        dragging = true;
        hold(view);
      }
      const head = view.posAtCoords({ left: event.clientX, top: event.clientY });
      if (!head) return;
      const { doc } = view.state;
      select(view, TextSelection.between(doc.resolve(start.pos), doc.resolve(head.pos)) as TextSelection);
      event.preventDefault();
    };
    const up = (event: MouseEvent) => {
      stop();
      if (dragging || view.isDestroyed) return;
      if (openUrl(view, url, event, options)) {
        event.preventDefault();
      } else if (editable && start) {
        hold(view);
        select(view, TextSelection.create(view.state.doc, start.pos));
        letGo(view);
      }
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
    pressing = stop;
  };

  return new Plugin<QuietmarkState>({
    key: quietmarkKey,
    state: {
      init: (_, state) => {
        // A new state starts every directive's widget again.
        context.registry.reset();
        // With the marks, so the text reads once.
        const marks = options.marks && options.marks.length > 0 ? [...options.marks] : undefined;
        const core = new Document(textOf(state.doc), withDirectives(options.options, specs), marks);
        const drawn: QuietmarkState = {
          core,
          head: { doc: state.doc },
          blocks: [],
          decorations: new BlockDecorations([]),
          selection: null,
          held: false,
          focused: false,
          reading: false,
          linkClick: options.linkClick ?? "open",
          context,
          marks: core.marks,
          trim: [],
          record: null,
          quiet: true,
        };
        drawn.blocks = redrawAll(drawn, state.doc, [], null, drawn.marks);
        drawn.decorations = new BlockDecorations(drawn.blocks);
        return drawn;
      },
      apply: (tr, old, _oldState, state) => {
        const meta = tr.getMeta(quietmarkKey) as QuietmarkMeta | undefined;
        const held = meta?.held ?? old.held;
        const focused = meta?.focused ?? old.focused;
        const reading = meta?.reading ?? old.reading;
        const linkClick = meta?.linkClick ?? old.linkClick;
        // A step that changes only the marks leaves the text as it was.
        const textChanged = tr.doc !== tr.before;
        // What the drawing showed, where it is in the new text.
        const shown = old.selection && textChanged ? mapSelection(old.selection, tr) : old.selection;
        // While a press is down the markers stay as they were, so the text
        // doesn't move under the pointer before it lets go.
        const selection = held ? shown : reading || !focused ? null : selectionOf(state);
        // A transaction the plugin appends belongs to the one before it.
        const appended = tr.getMeta("appendedTransaction") !== undefined;
        const quiet = meta?.quiet ?? (appended ? old.quiet : false);
        const followUp = meta?.followUp === true;
        // What marks the transaction's steps take away or bring back, as an
        // undo does. The plugin's own follow-up notes what's already done.
        const stepped = followUp ? null : steppedMarks(tr);
        let blocks = old.blocks;
        let stale = old.decorations.stale;
        let { marks } = old;
        let trim: readonly Range[] = followUp ? [] : old.trim;
        let record: MarksRecord | null = followUp ? null : old.record;
        // Whether the core took in the mark this transaction inserts.
        let marked = false;
        let read: Read | null = null;
        if (textChanged) {
          if (trim.length > 0) trim = mapRanges(trim, tr);
          if (record) record = mapRecord(record, tr);
          read = readChange(old, tr, selection, meta?.mark ?? broughtBack(stepped));
          blocks = read.blocks;
          stale = read.stale;
          marks = read.marks;
          marked = read.marked;
          if (read.trim.length > 0) trim = [...trim, ...read.trim];
        }
        // The new state's field isn't set while it's worked out, so the
        // core is reached through the old one, with the marks so far.
        const sync = () => syncCore({ ...old, marks }, state.doc);
        if (meta?.options) {
          sync();
          old.core.setOptions(withDirectives(meta.options, specs) ?? {});
          blocks = redrawAll(old, state.doc, blocks, selection, marks);
          stale = NONE;
        }
        let next = meta?.marks ?? (meta?.mark && !marked ? [...marks, meta.mark] : null);
        if (stepped) {
          const base = next ?? marks;
          const after = applyStepped(base, stepped);
          if (after !== base) next = after;
        }
        if (next) {
          sync();
          const had = marks;
          const changed = old.core.setMarks([...next]);
          marks = old.core.marks;
          const prior = blocks;
          if (changed.removed > 0 || changed.added > 0 || changed.reread.length > 0) {
            blocks = redraw(old, state.doc, blocks, changed, selection, marks, null);
          }
          const differ = marksDiffering(had, marks);
          blocks = redrawMarked(old, state.doc, prior, blocks, selection, differ, marks);
          stale = freshenMarks(stale, state.doc, blocks, differ);
        }
        // An edit that changed the marks takes them into the history.
        if (read && !followUp && !stepped && tr.getMeta("addToHistory") !== false) {
          record = recordChange(record, read, marks, state.doc);
        }
        blocks = follow(blocks, state.doc, shown, selection, old.context, marks);
        if (stale.spans.length > 0) {
          const asked = tr.getMeta(freshenKey) as Span | undefined;
          if (asked) stale = freshen(stale, snap(state.doc, blocks, asked));
          // The lines around the caret draw as soon as it moves onto them.
          // After a change elsewhere they draw with the lines on screen, right
          // after it, which keep the screen where it was.
          const { head } = state.selection;
          if (!tr.docChanged && staleAt(stale, head)) stale = freshen(stale, near(state.doc, blocks, head));
        }
        if (
          blocks === old.blocks &&
          stale === old.decorations.stale &&
          sameRange(selection, old.selection) &&
          held === old.held &&
          focused === old.focused &&
          reading === old.reading &&
          linkClick === old.linkClick &&
          marks === old.marks &&
          trim === old.trim &&
          record === old.record &&
          quiet === old.quiet
        ) {
          return old;
        }
        const decorations =
          blocks === old.blocks && stale === old.decorations.stale
            ? old.decorations
            : new BlockDecorations(blocks, stale);
        return {
          ...old,
          blocks,
          decorations,
          selection,
          held,
          focused,
          reading,
          linkClick,
          marks,
          trim,
          record,
          quiet,
        };
      },
    },
    // Marks stay whole: what an edit left of one goes, and the selection
    // leaves any mark it ends in, after an edit, a move or new marks.
    appendTransaction: (trs, _oldState, state) =>
      trs.some((tr) => tr.docChanged || tr.selectionSet || tr.getMeta(quietmarkKey)?.marks)
        ? keepMarksWhole(state)
        : null,
    props: {
      decorations: (state) => quietmarkKey.getState(state)?.decorations,
      // `qm-links-open` says a plain click opens a link, for the stylesheet.
      // The rest is for a screen reader, and gives way to the app's own.
      attributes: (state) => ({
        class: quietmarkKey.getState(state)?.linkClick === "edit" ? "qm-editor" : "qm-editor qm-links-open",
        role: "textbox",
        "aria-multiline": "true",
        ...(quietmarkKey.getState(state)?.reading ? { "aria-readonly": "true" } : undefined),
      }),
      handleKeyDown: (view, event) => {
        // Tab indents, so Escape and then Tab is how the keyboard leaves.
        if (event.key === "Escape") leaving = Date.now() + LEAVE_MS;
        else if (!MODIFIERS.has(event.key)) {
          const leave = event.key === "Tab" && Date.now() < leaving;
          leaving = 0;
          if (leave) return false;
        }
        return handleKey(view, event, options);
      },
      handleDOMEvents: {
        // Markers show around the caret only while you can type there.
        focus: (view) => {
          tell(view, { focused: true });
          return false;
        },
        blur: (view) => {
          tell(view, { focused: false });
          return false;
        },
        mousedown: (view, event) => {
          pressing?.();
          caretClick = false;
          const drawn = quietmarkKey.getState(view.state);
          const openKey = onMac() ? event.metaKey : event.ctrlKey;
          // The second press of a double click is the editor's, to select a word.
          const single = event.detail <= 1;
          if (event.button === 0 && drawn) {
            if (!view.editable) {
              // Read-only, a plain click opens a link in either mode.
              if (openKey && openLink(view, event, options, false)) return true;
              const link = single && plainPress(event) ? linkUnder(view, event.target) : null;
              if (link?.url !== undefined) watch(view, event, link.url, false);
            } else if (openKey && drawn.linkClick === "edit") {
              if (openLink(view, event, options, false)) return true;
            } else if (openKey) {
              // The key puts the caret in a link a plain click would open,
              // and opens a link being edited, which a plain click edits.
              const link = linkUnder(view, event.target);
              if (link && !link.editing) caretClick = true;
              else if (openLink(view, event, options, true)) return true;
            } else if (drawn.linkClick === "open" && plainPress(event)) {
              const link = linkUnder(view, event.target);
              if (link && !link.editing && link.url !== undefined) {
                // ProseMirror would put the caret in the link at once, and
                // its markers would show before it opens.
                event.preventDefault();
                if (single) watch(view, event, link.url, true);
                else selectMore(view, event);
                return true;
              }
            }
          }
          // A context menu can swallow the release, and Control and a click
          // open one on a Mac.
          if (event.button !== 0 || (onMac() && event.ctrlKey)) return false;
          stopTimer();
          tell(view, { held: true });
          return false;
        },
      },
      // ProseMirror puts the caret where the press went down, and this keeps
      // it there rather than let the key select the line.
      handleClick: () => {
        if (!caretClick) return false;
        caretClick = false;
        return true;
      },
      // The text is the Markdown, so a copy is its lines and a paste is
      // plain text, never markup read into the document.
      clipboardTextSerializer: (slice) => slice.content.textBetween(0, slice.content.size, "\n"),
      clipboardTextParser: (text, $context) => sliceOf(text.replace(/\r\n?/g, "\n"), $context.doc.type.schema),
      handlePaste: (view, event) => {
        const text = event.clipboardData?.getData("text/plain");
        if (!text || !view.editable) return false;
        insertText(text.replace(/\r\n?/g, "\n"))(view.state, view.dispatch, view);
        return true;
      },
    },
    view: (view) => {
      const release = () => letGo(view);
      // A read-only editor draws everything as it reads, wherever a click
      // leaves the selection.
      let editable = true;
      const checkEditable = () => {
        if (view.editable === editable) return;
        editable = view.editable;
        context.registry.refresh();
        for (const box of taskBoxes(view)) setBoxEditable(box, editable);
        queueMicrotask(() => tell(view, { reading: !view.editable }));
      };
      checkEditable();
      // What the app last heard the selection was.
      let told = selectionOf(view.state);
      const report = (prev: EditorState) => {
        const { state } = view;
        const drawn = quietmarkKey.getState(state);
        if (!drawn) return;
        const selection = selectionOf(state);
        const moved = !sameRange(selection, told);
        told = selection;
        if (drawn.quiet) return;
        if (state.doc !== prev.doc) {
          options.onChange?.({ text: coreOf(state)?.text ?? textOf(state.doc), marks: [...drawn.marks] });
        }
        if (moved) options.onSelectionChange?.(selection);
      };
      // An editor can have the focus before the plugin hears of it.
      queueMicrotask(() => {
        if (!view.isDestroyed && view.hasFocus()) tell(view, { focused: true });
      });

      // Lines left stale by a long change: those on screen draw right after
      // it, and the rest a slice at a time once the typing rests.
      const staleOf = () => quietmarkKey.getState(view.state)?.decorations.stale ?? NONE;
      const ask = (span: Span) => {
        view.dispatch(view.state.tr.setMeta(freshenKey, span).setMeta("addToHistory", false));
      };
      let edited = 0;
      let drainer: ReturnType<typeof setTimeout> | null = null;
      let frame: number | null = null;
      let shownAsked = false;
      const drawShown = () => {
        shownAsked = false;
        frame = null;
        // An input method's text isn't touched while it's composing; the
        // change that ends it asks again.
        if (view.isDestroyed || view.composing || staleOf().spans.length === 0) return;
        const shown = shownPart(view);
        const span = shown && shownSpan(view, shown);
        if (!shown || !span || !overlaps(staleOf(), span)) return;
        // Lines drawn above the screen change how tall the text above it is.
        // A browser keeps its place through that only while the line it keeps
        // to isn't drawn again, and here it often is, so the first line on
        // screen is held where it was.
        const putBack = holdFirstLine(view, shown);
        ask(span);
        putBack();
      };
      /** Draws stale pieces until `end`, and says whether any are left to draw. */
      const drawPieces = (end: number): boolean => {
        for (;;) {
          const stale = staleOf();
          const drawn = quietmarkKey.getState(view.state);
          if (!drawn || stale.spans.length === 0) return false;
          ask(nextPiece(view.state.doc, drawn.blocks, stale, view.state.selection.head));
          // An app that keeps its own state may not take the transaction;
          // the next update starts again.
          if (staleOf() === stale) return false;
          if (performance.now() >= end) return true;
        }
      };
      const drain = () => {
        drainer = null;
        if (view.isDestroyed || staleOf().spans.length === 0) return;
        const resting = view.composing ? BUSY_MS : edited + BUSY_MS - performance.now();
        if (resting > 0) {
          drainer = setTimeout(drain, resting);
          return;
        }
        // Pieces above the screen change how tall the text above it is too.
        // A browser without scroll anchoring leaves that to ProseMirror, which
        // keeps its place after each piece only to the whole pixel, so a slice
        // of several pieces could slip a pixel or two. The first line on
        // screen is held across the slice.
        const shown = shownPart(view);
        const putBack = shown ? holdFirstLine(view, shown) : null;
        const more = drawPieces(performance.now() + SLICE_MS);
        putBack?.();
        // Each piece's update may have asked for the next slice already.
        if (more) drainer ??= setTimeout(drain, FRAME_MS);
      };
      const scrolled = () => {
        if (frame !== null || staleOf().spans.length === 0) return;
        frame = requestAnimationFrame(drawShown);
      };

      // While the key that opens a link is down, the editor says so with a
      // class, and a link under the pointer shows it opens. ProseMirror keeps
      // a class it didn't set, so this needs no transaction.
      const linking = (event: KeyboardEvent | MouseEvent) => {
        view.dom.classList.toggle("qm-linking", onMac() ? event.metaKey : event.ctrlKey);
      };
      // Switching away with the key down sends no key up.
      const notLinking = () => view.dom.classList.remove("qm-linking");

      window.addEventListener("mouseup", release);
      // Dragging selected text ends with this, and no mouseup.
      window.addEventListener("dragend", release);
      window.addEventListener("scroll", scrolled, { capture: true, passive: true });
      window.addEventListener("keydown", linking);
      window.addEventListener("keyup", linking);
      window.addEventListener("blur", notLinking);
      // The key can go down while another window has the focus.
      view.dom.addEventListener("mousemove", linking);
      return {
        update: (_view, prev) => {
          checkEditable();
          report(prev);
          if (staleOf().spans.length === 0) return;
          if (view.state.doc !== prev.doc) {
            edited = performance.now();
            if (!shownAsked) {
              shownAsked = true;
              queueMicrotask(drawShown);
            }
          }
          drainer ??= setTimeout(drain, FRAME_MS);
        },
        destroy: () => {
          stopTimer();
          pressing?.();
          if (drainer !== null) clearTimeout(drainer);
          if (frame !== null) cancelAnimationFrame(frame);
          window.removeEventListener("mouseup", release);
          window.removeEventListener("dragend", release);
          window.removeEventListener("scroll", scrolled, { capture: true });
          window.removeEventListener("keydown", linking);
          window.removeEventListener("keyup", linking);
          window.removeEventListener("blur", notLinking);
          view.dom.removeEventListener("mousemove", linking);
          notLinking();
          context.registry.destroyAll();
        },
      };
    },
  });
}
