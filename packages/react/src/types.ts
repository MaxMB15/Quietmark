// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// The component's props and ref. Names and shapes follow
// @quietmark/react-native's wherever a prop means something on a web
// page, so one app can share code between the two. Every offset counts
// UTF-16 code units, as a JavaScript string does.

import type { BlockRule, DrawnBlock, Mark } from "@quietmark/core";
import type { Highlight, LinkClick, MarkStyle } from "@quietmark/prosemirror";
import type { EditorView } from "prosemirror-view";
import type { CSSProperties } from "react";
import type { DirectiveSpec } from "./directives.js";
import type { WasmInput } from "./load.js";

export type { BlockRule };

/** A run of the text, from `start` up to but not including `end`. */
export interface Selection {
  start: number;
  end: number;
}

/** What the editor draws, on top of a preset. */
export interface EditorOptions {
  /** `note` draws everything; `message` keeps every line in place and only hides markers. */
  preset?: "note" | "message" | undefined;
  /** Fence lines, a heading's underline and a table's delimiter row fold. */
  foldLines?: boolean | undefined;
  /** A list's `-`, `*` or `+` draws as a bullet. */
  bullets?: boolean | undefined;
  /** A task's `[ ]` or `[x]` draws as a box, which a click ticks. */
  tasks?: boolean | undefined;
  /** `$x$` and `$$` blocks draw as formulas. */
  math?: boolean | undefined;
  /** A picture on a line of its own draws. */
  images?: boolean | undefined;
  /** Raw HTML blocks draw. */
  html?: boolean | undefined;
  /**
   * Blocks drawn whole, through `renderBlock`. When given, they replace
   * the preset's, which is `[{ fence: "mermaid" }]`.
   */
  blocks?: BlockRule[] | undefined;
  /** Web only. The longest block, in characters, that reads as Markdown. */
  maxBlock?: number | undefined;
}

export type QuietmarkOptions = "note" | "message" | EditorOptions;

/** What `onChange` reports: the text and its marks after an edit. */
export interface TextChange {
  text: string;
  marks: Mark[];
}

export interface QuietmarkEditorProps {
  /** The starting text, for an editor that keeps its own. */
  defaultValue?: string | undefined;
  /**
   * The text, for an editor the app controls. Set it from `onChangeText`;
   * a value that differs from what the editor shows replaces it. That
   * calls only `onSelectionChange`, and only if the caret moved.
   */
  value?: string | undefined;
  /**
   * The marks, for an editor whose marks the app controls. Set them from
   * `onChange`. Marks that differ from what the editor holds replace its
   * own, and setting them calls nothing.
   */
  marks?: readonly Mark[] | undefined;
  /** The starting marks, with `defaultValue`, for an editor that keeps its own. */
  defaultMarks?: readonly Mark[] | undefined;
  /** How marks draw, by kind. A kind left out draws with `.qm-mark` alone. */
  markStyles?: Readonly<Record<string, MarkStyle>> | undefined;
  /** `note` by default. */
  options?: QuietmarkOptions | undefined;
  /** True by default. */
  editable?: boolean | undefined;
  /** Shown while the text is empty. */
  placeholder?: string | undefined;
  /** Focuses the editor once it's on the page. */
  autoFocus?: boolean | undefined;
  /**
   * Directives the app draws with its own React elements, made with
   * `defineDirective`. A name or form not listed stays source.
   */
  directives?: readonly DirectiveSpec[] | undefined;

  /**
   * An edit changed the text: the user's, or `setText`, `insertText` or
   * `insertMark`. It comes before `onChangeText` and before the
   * selection the edit moved.
   */
  onChange?: ((change: TextChange) => void) | undefined;
  onChangeText?: ((text: string) => void) | undefined;
  onSelectionChange?: ((selection: Selection) => void) | undefined;
  /**
   * A link was clicked open. Without this, web and mail links open in a
   * new window; with it, the app decides. Return `false` to leave the
   * click to the editor, which puts the caret there.
   */
  onLinkPress?: ((link: { url: string }, event: MouseEvent) => boolean | void) | undefined;
  onFocus?: ((event: FocusEvent) => void) | undefined;
  onBlur?: ((event: FocusEvent) => void) | undefined;

  /**
   * Web only. Where the core loads from, if the app hasn't loaded it. A
   * bundler that moves files needs its URL here. See `load`.
   */
  wasm?: WasmInput | undefined;
  /** Web only. What a plain click on a link does: `"open"`, the default, or `"edit"`. */
  linkClick?: LinkClick | undefined;
  /** Web only. Colors a fence's code, by the language it names. */
  highlight?: Highlight | undefined;
  /** Web only. Draws a block, such as a formula or a fence in `blocks`. Return nothing for the default. */
  renderBlock?: ((block: DrawnBlock, view: EditorView) => HTMLElement | null | undefined) | undefined;
  /** Web only. Called when a block `renderBlock` drew leaves the page. */
  destroyBlock?: ((dom: HTMLElement) => void) | undefined;
  /** Web only. Draws `$x$` in a sentence. Return nothing for the default. */
  renderFormula?: ((source: string, view: EditorView) => HTMLElement | null | undefined) | undefined;
  /** Web only. Whether Tab and Shift-Tab stay in the editor to indent. True by default. */
  tab?: boolean | undefined;
  /** Web only. Classes for the editor's element, beside `qm-editor`. */
  className?: string | undefined;
  /** Web only. Styles for the editor's element. CSS variables such as `--qm-primary` work here. */
  style?: CSSProperties | undefined;
  id?: string | undefined;
  "aria-label"?: string | undefined;
  "aria-labelledby"?: string | undefined;
  "aria-describedby"?: string | undefined;
}

/** What a ref to the editor can do. Each method settles once the editor has done it. */
export interface QuietmarkEditorRef {
  focus(): Promise<void>;
  blur(): Promise<void>;
  /** The text as it is now. */
  getText(): Promise<string>;
  /** Replaces the text and clears undo. `onChangeText` reports it. */
  setText(text: string): Promise<void>;
  /** Inserts at the selection as typing would, so it undoes. */
  insertText(text: string): Promise<void>;
  /** Selects from `start` to `end`, or puts the caret at `start`. */
  setSelection(start: number, end?: number): Promise<void>;
  /**
   * Puts `text` in place of the selection as one mark, and the caret
   * after it, as one undo step. `onChange` reports it, then
   * `onSelectionChange`. Empty text does nothing.
   */
  insertMark(mark: { id: string; kind: string; text: string }): Promise<void>;
  /** Replaces the marks, keeping the text and undo. Calls nothing. */
  setMarks(marks: readonly Mark[]): Promise<void>;
  /**
   * Web only. The ProseMirror view, for anything else, or null until the
   * core has loaded and the editor is on the page.
   */
  readonly view: EditorView | null;
}
