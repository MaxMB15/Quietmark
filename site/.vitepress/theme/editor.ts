// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// An editor holding a corpus case, loaded only in the browser.

import "@quietmark/prosemirror/style.css";
import { init } from "@quietmark/core";
import wasmUrl from "@quietmark/core/quietmark_bg.wasm?url";
import { defineDirective, docOf, posAt, quietmark, quietmarkKey, schema } from "@quietmark/prosemirror";
import { baseKeymap } from "prosemirror-commands";
import { history, redo, undo } from "prosemirror-history";
import { keymap } from "prosemirror-keymap";
import { EditorState, TextSelection } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import type { Case } from "../../cases.data.js";

let loading: Promise<void> | undefined;

/** A directive as the cases draw it, since what one looks like is the app's to say. */
function plain(name: string, label: string | undefined): HTMLElement {
  const dom = document.createElement("span");
  dom.className = "case-directive";
  dom.textContent = label ? `${name}: ${label}` : name;
  return dom;
}

/** The case's last text, in an editor with its caret where the case leaves it. */
export async function openCase(place: HTMLElement, { name, options, steps }: Case): Promise<EditorView> {
  await (loading ??= init(wasmUrl));
  const last = steps.findLast((step) => step.kind === "text");
  if (!last) throw new Error(`"${name}" has no text`);
  const doc = docOf(last.text);
  const { from, to } = last.selection;
  const view = new EditorView(place, {
    state: EditorState.create({
      schema,
      doc,
      selection: TextSelection.create(doc, posAt(doc, from), posAt(doc, to)),
      plugins: [
        quietmark({
          options: { ...options, directives: [] },
          // The cases' pictures have made-up addresses.
          renderBlock: (block) => (block.kind === "image" ? plain("picture", block.alt) : undefined),
          directives: options.directives.map(({ name, forms }) =>
            defineDirective({ name, forms, render: (data) => plain(data.name, data.label?.text) }),
          ),
        }),
        history(),
        keymap({ "Mod-z": undo, "Shift-Mod-z": redo, "Mod-y": redo }),
        keymap(baseKeymap),
      ],
    }),
    attributes: { "aria-label": name },
  });
  // Drawn as it is with the focus, so a case about the caret shows what the
  // caret does before anyone clicks.
  view.dispatch(view.state.tr.setMeta(quietmarkKey, { focused: true }));
  return view;
}
