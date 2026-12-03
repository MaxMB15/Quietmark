// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// The plugin as a TipTap extension. Use `QuietmarkKit` in place of any
// other document, paragraph and text nodes: the document is the Markdown,
// one plain paragraph per line, and nothing else goes in it.

import { Extension, Node } from "@tiptap/core";
import type { QuietmarkOptions } from "./core.js";
import { quietmark } from "./plugin.js";
import { docOf, textOf } from "./schema.js";

/** The document: one or more lines. */
export const QuietmarkDocument = Node.create({
  name: "doc",
  topNode: true,
  content: "paragraph+",
});

/** A line of the Markdown, as plain text. */
export const QuietmarkLine = Node.create({
  name: "paragraph",
  group: "block",
  content: "text*",
  marks: "",
  parseHTML: () => [{ tag: "p" }, { tag: "div" }],
  renderHTML: () => ["p", 0],
});

export const QuietmarkText = Node.create({
  name: "text",
  group: "inline",
});

declare module "@tiptap/core" {
  interface Storage {
    quietmark: { markdown: () => string };
  }
}

/** The look, the keys and the core, as one extension. */
export const Quietmark = Extension.create<QuietmarkOptions, { markdown: () => string }>({
  name: "quietmark",
  // Ahead of the editor's own keys, so Enter, Tab and Backspace reach the
  // core first.
  priority: 1000,
  addOptions: () => ({}),
  addStorage() {
    return { markdown: () => "" };
  },
  // Before the editor is made rather than once it's made, which TipTap
  // tells a tick later, so the text can be read from the start.
  onBeforeCreate() {
    const { editor } = this;
    this.storage.markdown = () => textOf(editor.state.doc);
  },
  addProseMirrorPlugins() {
    return [quietmark(this.options)];
  },
});

/** The nodes the editor needs, for `extensions` beside `Quietmark`. */
export const QuietmarkKit = [QuietmarkDocument, QuietmarkLine, QuietmarkText];

/** TipTap content for a Markdown text. */
export const markdownContent = (text: string) => docOf(text).toJSON() as Record<string, unknown>;

/** The Markdown an editor holds. */
export { textOf as markdownOf } from "./schema.js";
