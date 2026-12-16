// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// An editor in a page with no framework: ProseMirror with Quietmark's
// plugin, and the Markdown it holds shown under it.

import { init } from "@quietmark/core";
import wasmUrl from "@quietmark/core/quietmark_bg.wasm?url";
import { docOf, quietmark, schema, textOf } from "@quietmark/prosemirror";
import "@quietmark/prosemirror/style.css";
import { baseKeymap } from "prosemirror-commands";
import { history, redo, undo } from "prosemirror-history";
import { keymap } from "prosemirror-keymap";
import { EditorState } from "prosemirror-state";
import { EditorView } from "prosemirror-view";

// The core is WebAssembly, and loads once for the page.
await init(wasmUrl);

const markdown = document.querySelector("#markdown");
const show = (text) => {
  markdown.textContent = text;
};

const view = new EditorView(document.querySelector("#editor"), {
  state: EditorState.create({
    schema,
    doc: docOf("# Shopping\n\n- [ ] milk\n- [x] **eggs**\n"),
    plugins: [
      // First, so Enter, Tab and Backspace reach it before any keymap.
      quietmark({ onChange: ({ text }) => show(text) }),
      history(),
      keymap({ "Mod-z": undo, "Shift-Mod-z": redo, "Mod-y": redo }),
      keymap(baseKeymap),
    ],
  }),
  attributes: { "aria-label": "Note" },
});

show(textOf(view.state.doc));
