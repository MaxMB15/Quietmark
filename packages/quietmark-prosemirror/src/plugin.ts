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

import { Document, type Range, shows, touches } from "quietmark";
import type { Node } from "prosemirror-model";
import { type Command, Plugin, TextSelection, type Transaction } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { insertText, pressKey, toggleTask } from "./commands.js";
import {
  type QuietmarkMeta,
  type QuietmarkOptions,
  type QuietmarkState,
  quietmarkKey,
  selectionOf,
} from "./core.js";
import { BlockDecorations } from "./decorations.js";
import {
  type Block,
  type DrawContext,
  blocksTouching,
  drawBlock,
  drawLater,
  redrawBlock,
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

const HELD_MS = 250;
// Stale lines wait until the typing rests this long, then draw in slices of
// at most this many milliseconds, a frame apart.
const BUSY_MS = 100;
const SLICE_MS = 6;
const FRAME_MS = 16;
const SAFE_LINK = /^(https?:|mailto:)/i;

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

function readAll(drawn: QuietmarkState, doc: Node, selection: Range | null): Block[] {
  return drawn.core.blocks().map((look) => drawBlock(doc, look, selection, drawn.context));
}

interface Read {
  blocks: Block[];
  stale: Stale;
}

/** Where line `pos` is on opens, or with `end`, where it closes. */
function lineEdge(doc: Node, pos: number, end: boolean): number {
  const $pos = doc.resolve(pos);
  if ($pos.depth === 0) return pos;
  return end ? $pos.after(1) : $pos.before(1);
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
 */
function readChange(drawn: QuietmarkState, tr: Transaction, selection: Range | null): Read {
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
    core.setText(textOf(doc));
    head.doc = doc;
    return { blocks: readAll(drawn, doc, selection), stale: NONE };
  }
  const insert = textBetween(doc, posAt(doc, fromOffset), posAt(doc, toBefore + chars));
  const changed = core.replace({ from: fromOffset, to: toBefore }, insert);
  head.doc = doc;

  const { at, removed, added, reread } = changed;
  const lines = doc.childCount - before.childCount;
  const old = drawn.blocks;
  const looks = core.blocks(at, at + added);
  const rereadLooks = reread.map((index) => core.block(index));
  // How much reads differently, in characters.
  let size = insert.length;
  const first = looks[0];
  const last = looks.at(-1);
  if (first && last) size += last.range.to - first.range.from;
  for (const look of rereadLooks) if (look) size += look.range.to - look.range.from;
  const long = size > pacing.threshold;
  const draw = long ? drawLater : drawBlock;

  const blocks = old.slice(0, at);
  for (const look of looks) blocks.push(draw(doc, look, selection, drawn.context));
  for (let index = at + removed; index < old.length; index++) {
    const block = old[index];
    if (block) blocks.push(shiftBlock(block, chars, lines));
  }
  for (const [place, index] of reread.entries()) {
    const look = rereadLooks[place];
    if (look) blocks[index] = draw(doc, look, selection, drawn.context);
  }

  const was = drawn.decorations.stale;
  if (!long && was.spans.length === 0) return { blocks, stale: NONE };
  // The lines the change rewrote, which open at `rewrote` before and after
  // it and close at `closed` before it.
  const rewrote = lineEdge(doc, posAt(doc, fromOffset), false);
  const closed = lineEdge(before, posAt(before, toBefore), true);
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
    return { blocks, stale };
  }
  // Lines that read differently now keep showing what they showed, until
  // they're drawn: an old block's drawing, or a piece they already had.
  const kept = minus(minus(dirty, stale.spans), [rewritten]);
  const pieces = kept.flatMap((part) => oldPieces(old, part, rewrote, delta));
  stale = addStale(stale, dirty, pieces);
  return { blocks, stale: freshen(stale, near(doc, blocks, range.to)) };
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
    out[index] = redrawBlock(doc, block, to, context);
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

/**
 * The lines on screen, with half a screen more on each side, or null when
 * none are laid out.
 */
function shownSpan(view: EditorView): Span | null {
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
  const margin = (bottom - top) / 2;
  const left = box.left + box.width / 2;
  const from = view.posAtCoords({ left, top: Math.max(box.top, top - margin) + 1 });
  const to = view.posAtCoords({ left, top: Math.min(box.bottom, bottom + margin) - 1 });
  if (!from || !to) return null;
  return { from: Math.min(from.pos, to.pos), to: Math.max(from.pos, to.pos) + 1 };
}

const onMac = (): boolean =>
  typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/.test(navigator.platform);

/** Opens the link under a Command-click, or Control-click off a Mac. */
function openLink(view: EditorView, event: MouseEvent, options: QuietmarkOptions): boolean {
  const found = view.posAtCoords({ left: event.clientX, top: event.clientY });
  const drawn = quietmarkKey.getState(view.state);
  if (!found || !drawn) return false;
  const offset = offsetAt(view.state.doc, found.pos);
  const block = blockAtOffset(drawn.blocks, offset);
  if (!block) return false;
  const relative = offset - block.look.range.from;
  const link = block.look.look.links.find((each) => touches(each.range, { from: relative, to: relative }));
  if (!link) return false;
  let url = link.url;
  // A reference link's address is in its definition, which any block can hold.
  if (url === undefined && link.ref !== undefined) {
    for (const each of drawn.blocks) {
      url = each.look.look.defines.links.find((definition) => definition.id === link.ref)?.url;
      if (url !== undefined) break;
    }
  }
  if (url === undefined) return false;
  if (options.onLinkClick) {
    if (options.onLinkClick(url, event, view) === false) return false;
  } else {
    if (!SAFE_LINK.test(url)) return false;
    window.open(url, "_blank", "noopener,noreferrer");
  }
  event.preventDefault();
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
    case "ArrowUp":
    case "ArrowDown":
      return !event.shiftKey && stepIntoBlock(view, event.key === "ArrowUp");
    default:
      return false;
  }
}

/**
 * The editor's plugin. The document must be the line schema's, or one
 * shaped like it, and the core must be loaded with `init` first.
 */
export function quietmark(options: QuietmarkOptions = {}): Plugin<QuietmarkState> {
  const heldMs = options.heldMs ?? HELD_MS;
  const context: DrawContext = {
    renderBlock: options.renderBlock,
    destroyBlock: options.destroyBlock,
    renderFormula: options.renderFormula,
    highlight: options.highlight,
    toggle: (pos) => toggleTask(pos),
  };
  let timer: ReturnType<typeof setTimeout> | null = null;
  const stopTimer = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  const tell = (view: EditorView, meta: QuietmarkMeta) => {
    if (!view.isDestroyed) view.dispatch(view.state.tr.setMeta(quietmarkKey, meta));
  };

  return new Plugin<QuietmarkState>({
    key: quietmarkKey,
    state: {
      init: (_, state) => {
        const core = new Document(textOf(state.doc), options.options);
        const drawn: QuietmarkState = {
          core,
          head: { doc: state.doc },
          blocks: [],
          decorations: new BlockDecorations([]),
          selection: null,
          held: false,
          focused: false,
          reading: false,
          context,
        };
        drawn.blocks = readAll(drawn, state.doc, null);
        drawn.decorations = new BlockDecorations(drawn.blocks);
        return drawn;
      },
      apply: (tr, old, _oldState, state) => {
        const meta = tr.getMeta(quietmarkKey) as QuietmarkMeta | undefined;
        const held = meta?.held ?? old.held;
        const focused = meta?.focused ?? old.focused;
        const reading = meta?.reading ?? old.reading;
        // What the drawing showed, where it is in the new text.
        const shown = old.selection && tr.docChanged ? mapSelection(old.selection, tr) : old.selection;
        // While a press is down the markers stay as they were, so the text
        // doesn't move under the pointer before it lets go.
        const selection = held ? shown : reading || !focused ? null : selectionOf(state);
        let blocks: readonly Block[] = old.blocks;
        let stale = old.decorations.stale;
        if (tr.docChanged) ({ blocks, stale } = readChange(old, tr, selection));
        if (meta?.options) {
          // The new state's field isn't set while it's worked out, so the
          // core is reached through the old one.
          if (old.head.doc !== state.doc) {
            old.core.setText(textOf(state.doc));
            old.head.doc = state.doc;
          }
          old.core.setOptions(meta.options);
          blocks = readAll(old, state.doc, selection);
          stale = NONE;
        }
        blocks = follow(blocks, state.doc, shown, selection, old.context);
        if (stale.spans.length > 0) {
          const asked = tr.getMeta(freshenKey) as Span | undefined;
          if (asked) stale = freshen(stale, snap(state.doc, blocks, asked));
          // The lines around the caret draw as soon as it's on them.
          const { head } = state.selection;
          if (staleAt(stale, head)) stale = freshen(stale, near(state.doc, blocks, head));
        }
        if (
          blocks === old.blocks &&
          stale === old.decorations.stale &&
          sameRange(selection, old.selection) &&
          held === old.held &&
          focused === old.focused &&
          reading === old.reading
        ) {
          return old;
        }
        const decorations =
          blocks === old.blocks && stale === old.decorations.stale
            ? old.decorations
            : new BlockDecorations(blocks, stale);
        return { ...old, blocks, decorations, selection, held, focused, reading };
      },
    },
    props: {
      decorations: (state) => quietmarkKey.getState(state)?.decorations,
      attributes: { class: "qm-editor" },
      handleKeyDown: (view, event) => handleKey(view, event, options),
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
          const mod = onMac() ? event.metaKey : event.ctrlKey;
          if (event.button === 0 && mod && openLink(view, event, options)) return true;
          // A context menu can swallow the release.
          if (event.button !== 0 || event.ctrlKey) return false;
          stopTimer();
          tell(view, { held: true });
          return false;
        },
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
      const letGo = () => {
        if (!quietmarkKey.getState(view.state)?.held) return;
        stopTimer();
        timer = setTimeout(() => {
          timer = null;
          tell(view, { held: false });
        }, heldMs);
      };
      // A read-only editor draws everything as it reads, wherever a click
      // leaves the selection.
      let editable = true;
      const checkEditable = () => {
        if (view.editable === editable) return;
        editable = view.editable;
        queueMicrotask(() => tell(view, { reading: !view.editable }));
      };
      checkEditable();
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
        const span = shownSpan(view);
        if (span && overlaps(staleOf(), span)) ask(span);
      };
      const drain = () => {
        drainer = null;
        if (view.isDestroyed) return;
        const resting = view.composing ? BUSY_MS : edited + BUSY_MS - performance.now();
        if (resting > 0) {
          drainer = setTimeout(drain, resting);
          return;
        }
        const end = performance.now() + SLICE_MS;
        for (;;) {
          const stale = staleOf();
          const drawn = quietmarkKey.getState(view.state);
          if (!drawn || stale.spans.length === 0) return;
          ask(nextPiece(view.state.doc, drawn.blocks, stale, view.state.selection.head));
          // An app that keeps its own state may not take the transaction;
          // the next update starts again.
          if (staleOf() === stale) return;
          if (performance.now() >= end) break;
        }
        // Each piece's update may have asked for the next slice already.
        drainer ??= setTimeout(drain, FRAME_MS);
      };
      const scrolled = () => {
        if (frame !== null || staleOf().spans.length === 0) return;
        frame = requestAnimationFrame(drawShown);
      };

      window.addEventListener("mouseup", letGo);
      // Dragging selected text ends with this, and no mouseup.
      window.addEventListener("dragend", letGo);
      window.addEventListener("scroll", scrolled, { capture: true, passive: true });
      return {
        update: (view, previous) => {
          checkEditable();
          if (staleOf().spans.length === 0) return;
          if (view.state.doc !== previous.doc) {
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
          if (drainer !== null) clearTimeout(drainer);
          if (frame !== null) cancelAnimationFrame(frame);
          window.removeEventListener("mouseup", letGo);
          window.removeEventListener("dragend", letGo);
          window.removeEventListener("scroll", scrolled, { capture: true });
        },
      };
    },
  });
}
