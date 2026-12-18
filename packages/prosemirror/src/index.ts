// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// Live-preview Markdown editing in ProseMirror. The document is the
// Markdown, one paragraph per line, and the look is drawn over it.

export {
  editTransaction,
  insertMark,
  insertText,
  type NewMark,
  pressKey,
  setMarkdown,
  setMarks,
  toggleTask,
} from "./commands.js";
export {
  coreOf,
  type LinkClick,
  type QuietmarkChange,
  type QuietmarkMeta,
  type QuietmarkOptions,
  type QuietmarkState,
  quietmarkKey,
  selectionOf,
} from "./core.js";
export {
  defineDirective,
  type DirectiveContext,
  type DirectiveData,
  type DirectivePress,
  type DirectiveSpec,
} from "./directives.js";
export type { Block, Highlight, MarkStyle, MarkStyles, Token } from "./draw.js";
export { type MarksRecord, MarksStep, type PlacedMark } from "./history.js";
export { followLink, quietmark } from "./plugin.js";
export { docOf, offsetAt, posAt, schema, sliceOf, textLength, textOf } from "./schema.js";
export { defaultBlock, type DrawHooks, safeImage } from "./widgets.js";
