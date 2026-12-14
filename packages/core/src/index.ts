// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// The core, compiled to WebAssembly, with types. Call `init` once before
// anything else; it fetches the module next to this script, or takes the
// module from you when the page loads it some other way.

import loadWasm, {
  Document as WasmDocument,
  initSync as loadWasmSync,
  key as wasmKey,
  look as wasmLook,
  messageOptions as wasmMessageOptions,
  noteOptions as wasmNoteOptions,
  toggleTask as wasmToggleTask,
  view as wasmView,
} from "./wasm/quietmark.js";
import type {
  BlockLook,
  Changed,
  Edit,
  Key,
  Look,
  Mark,
  Marker,
  NewMark,
  Options,
  Range,
} from "./types.js";

export type * from "./types.js";

/** Where `init` loads the module from: a URL, a response, bytes or a compiled module. */
export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

let ready = false;
let loading: Promise<void> | undefined;

/**
 * Loads the module. With no argument it fetches `quietmark_bg.wasm` beside
 * this script, which suits a page served over HTTP; a bundler that moves
 * assets wants the URL passed in, such as Vite's
 * `import url from "@quietmark/core/quietmark_bg.wasm?url"`. Calling it again
 * returns the same promise.
 */
export function init(input?: InitInput | Promise<InitInput>): Promise<void> {
  if (ready) return Promise.resolve();
  loading ??= loadWasm(input === undefined ? undefined : { module_or_path: input }).then(
    () => {
      ready = true;
    },
    (error: unknown) => {
      // A failed load can be tried again, with other input.
      loading = undefined;
      throw error;
    },
  );
  return loading;
}

/** Loads the module from bytes or a compiled module, without waiting. */
export function initSync(module: BufferSource | WebAssembly.Module): void {
  if (ready) return;
  loadWasmSync({ module });
  ready = true;
}

/** Whether the module has loaded. */
export function isReady(): boolean {
  return ready;
}

function needReady(): void {
  if (!ready) {
    throw new Error("quietmark: call init() or initSync() before using it");
  }
}

/** The caret in a `view` string. */
export const CARET = "‸";

/**
 * Whether a selection touches a range. Both ends count, so a caret just
 * before or just past a span is in it.
 */
export function touches(range: Range, selection: Range): boolean {
  return selection.from <= range.to && selection.to >= range.from;
}

/** Whether a marker shows with the selection at `selection`. */
export function shows(marker: Marker, selection: Range): boolean {
  return marker.reveal === undefined || touches(marker.reveal, selection);
}

/** The text after an edit, applied the way the core applies it. */
export function applyEdit(text: string, edit: Edit): string {
  let out = "";
  let at = 0;
  for (const change of edit.changes) {
    out += text.slice(at, change.range.from) + change.insert;
    at = change.range.to;
  }
  return out + text.slice(at);
}

/** Everything on, as a note editor wants it. */
export function noteOptions(): Options {
  needReady();
  return wasmNoteOptions() as Options;
}

/** A message box: every line stays put and markers only hide. */
export function messageOptions(): Options {
  needReady();
  return wasmMessageOptions() as Options;
}

/** The whole look of `text`, for a view that keeps no document. */
export function look(text: string, options?: Partial<Options>): Look {
  needReady();
  return wasmLook(text, options) as Look;
}

/** What `key` does in `text` at `selection`, or `undefined` for the default. */
export function key(text: string, selection: Range, pressed: Key): Edit | undefined {
  needReady();
  return wasmKey(text, selection.from, selection.to, pressed) as Edit | undefined;
}

/** Ticks or clears the task box on the line of `text` holding `at`. */
export function toggleTask(text: string, at: number): Edit | undefined {
  needReady();
  return wasmToggleTask(text, at) as Edit | undefined;
}

/**
 * The text as it reads with the selection at `selection`: hidden markers
 * gone, glyphs in their place, the selection drawn with `‸`. The corpus
 * compares views, so a binding's tests can run it.
 */
export function view(text: string, selection: Range, options?: Partial<Options>): string {
  needReady();
  return wasmView(text, options, selection.from, selection.to);
}

/**
 * A text being edited, read block by block. A view keeps one per editor,
 * gives it every change, draws from `blocks`, and after a change draws again
 * only the blocks `Changed` names.
 *
 * It holds memory inside the module; `free` releases it at once, and the
 * garbage collector releases it eventually when it is dropped.
 */
export class Document {
  #inner: WasmDocument;
  // The text crosses from the module only when asked for, and only once
  // per change.
  #text: string | undefined;

  /**
   * `marks`, if given, are set as `setMarks` sets them, but the text reads
   * only once.
   */
  constructor(text: string, options?: Partial<Options>, marks?: Mark[]) {
    needReady();
    this.#inner = new WasmDocument(text, options, marks);
  }

  get text(): string {
    this.#text ??= this.#inner.text();
    return this.#text;
  }

  get options(): Options {
    return this.#inner.options() as Options;
  }

  get blockCount(): number {
    return this.#inner.blockCount();
  }

  /** The blocks from `start` up to `end`, clamped, or all of them. */
  blocks(start?: number, end?: number): BlockLook[] {
    return this.#inner.blocks(start, end) as BlockLook[];
  }

  /** One block, or `undefined` past the last. */
  block(index: number): BlockLook | undefined {
    return this.blocks(index, index + 1)[0];
  }

  /** The whole text's look, with offsets and lines from the text's start. */
  look(): Look {
    return this.#inner.look() as Look;
  }

  setText(text: string): Changed {
    this.#text = undefined;
    return this.#inner.setText(text) as Changed;
  }

  setOptions(options: Partial<Options>): Changed {
    return this.#inner.setOptions(options) as Changed;
  }

  /**
   * Replaces `range` with `insert`. A range past the end changes nothing,
   * and a range that reaches into a mark takes the whole mark.
   */
  replace(range: Range, insert: string): Changed {
    this.#text = undefined;
    return this.#inner.replace(range.from, range.to, insert) as Changed;
  }

  /** Applies an edit, such as one `key` or `toggleTask` returned. */
  apply(edit: Edit): Changed {
    this.#text = undefined;
    return this.#inner.apply(edit) as Changed;
  }

  /** What a key does at `selection`, or `undefined` for the default. */
  key(selection: Range, pressed: Key): Edit | undefined {
    return this.#inner.key(selection.from, selection.to, pressed) as Edit | undefined;
  }

  /** Ticks or clears the task box on the line holding `at`. */
  toggleTask(at: number): Edit | undefined {
    return this.#inner.toggleTask(at) as Edit | undefined;
  }

  /** The marks, in text order, where edits have moved them. */
  get marks(): Mark[] {
    return this.#inner.marks() as Mark[];
  }

  /**
   * Replaces every mark. An empty one, or one overlapping another, is dropped.
   * Each block a mark that came or went touches is in the added run or in
   * `reread`, even if it reads as it did, so a view can redraw a mark's
   * block from this alone.
   */
  setMarks(marks: Mark[]): Changed {
    return this.#inner.setMarks(marks) as Changed;
  }

  /** The selection with each end inside a mark moved to its nearer edge. */
  snap(selection: Range): Range {
    return this.#inner.snap(selection.from, selection.to) as Range;
  }

  /** The range grown to take in each mark it reaches into. */
  widen(range: Range): Range {
    return this.#inner.widen(range.from, range.to) as Range;
  }

  /**
   * Replaces `selection` with a mark's text, as a view's `insertMark` does.
   * The selection widens over the marks it reaches into first, so the new
   * mark starts at `widen(selection).from`; empty text changes nothing.
   */
  insertMark(selection: Range, mark: NewMark): Changed {
    this.#text = undefined;
    return this.#inner.insertMark(
      selection.from,
      selection.to,
      mark.id,
      mark.kind,
      mark.text,
    ) as Changed;
  }

  /** The text as `view` draws it with the selection at `selection`, marks and all. */
  view(selection: Range): string {
    return this.#inner.view(selection.from, selection.to);
  }

  /** Releases the module's memory for this document. */
  free(): void {
    this.#inner.free();
  }
}
