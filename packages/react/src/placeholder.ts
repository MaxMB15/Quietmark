// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// The `placeholder` prop: while the text is empty, its one line carries
// the hint as an attribute, and the stylesheet draws it before the line.
// A decoration rather than a widget, so the caret and an input method
// meet nothing in the line.

import { Plugin, PluginKey, type Transaction } from "prosemirror-state";
import { Decoration, DecorationSet } from "prosemirror-view";

const placeholderKey = new PluginKey<string>("quietmark-placeholder");

/** Shows `text` while the document is one empty line. */
export function placeholder(text: string): Plugin<string> {
  return new Plugin<string>({
    key: placeholderKey,
    state: {
      init: () => text,
      apply: (tr, old) => (tr.getMeta(placeholderKey) as string | undefined) ?? old,
    },
    props: {
      decorations(state) {
        const hint = placeholderKey.getState(state);
        const line = state.doc.firstChild;
        if (!hint || !line || state.doc.childCount !== 1 || line.content.size !== 0) return null;
        return DecorationSet.create(state.doc, [
          Decoration.node(0, line.nodeSize, { class: "qm-placeholder", "data-placeholder": hint }),
        ]);
      },
    },
  });
}

/** Changes the hint. */
export function setPlaceholder(tr: Transaction, text: string): Transaction {
  return tr.setMeta(placeholderKey, text);
}
