// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

"use client";

// A React component for web pages around the ProseMirror plugin. Its props
// and ref follow @quietmark/react-native's, so one app can share code
// between the two.

export { defineDirective, type DirectiveSpec } from "./directives.js";
export { QuietmarkEditor } from "./editor.js";
export { load, type WasmInput } from "./load.js";
export type {
  BlockRule,
  EditorOptions,
  QuietmarkEditorProps,
  QuietmarkEditorRef,
  QuietmarkOptions,
  Selection,
  TextChange,
} from "./types.js";
export type { Attributes, DrawnBlock, Form, Labeled, Mark, NewMark, Range } from "@quietmark/core";

// The plugin's commands and helpers, for the editor's `view`, and what
// `renderBlock` and `highlight` work with.
export {
  defaultBlock,
  followLink,
  offsetAt,
  posAt,
  pressKey,
  quietmarkKey,
  safeImage,
  selectionOf,
  setMarkdown,
  textOf,
  toggleTask,
} from "@quietmark/prosemirror";
export type {
  DirectiveContext,
  DirectiveData,
  DirectivePress,
  Highlight,
  LinkClick,
  MarkStyle,
  QuietmarkMeta,
  Token,
} from "@quietmark/prosemirror";
