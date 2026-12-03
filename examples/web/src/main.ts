// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// The example page: one editor over a sample note, with the Markdown it
// stores shown beside it, a dark switch and a read-only switch.

import "quietmark-prosemirror/style.css";
import "./page.css";
import { init, noteOptions } from "quietmark";
import wasmUrl from "quietmark/quietmark_bg.wasm?url";
import { docOf, posAt, quietmark, quietmarkKey, schema, textOf } from "quietmark-prosemirror";
import { baseKeymap } from "prosemirror-commands";
import { history, redo, undo } from "prosemirror-history";
import { keymap } from "prosemirror-keymap";
import { EditorState, TextSelection } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { drawFlow } from "./flow.js";
import { highlight } from "./highlight.js";
import sample from "./sample.md?raw";

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const status = byId<HTMLParagraphElement>("status");
const markdown = byId<HTMLPreElement>("markdown");
const bytes = byId<HTMLSpanElement>("bytes");

await init(wasmUrl);

// The note preset, with a `flow` fence the page draws itself.
const options = noteOptions();
options.blocks.push({ fence: "flow" });

let editable = true;

const state = EditorState.create({
  schema,
  doc: docOf(sample),
  plugins: [
    // First, so Enter, Tab and Backspace reach the core before any keymap.
    quietmark({
      options,
      highlight,
      renderBlock: (block) => drawFlow(block),
      onLinkClick: (url) => {
        status.textContent = `Would open ${url}`;
        return true;
      },
    }),
    history(),
    keymap({ "Mod-z": undo, "Shift-Mod-z": redo, "Mod-y": redo }),
    keymap(baseKeymap),
  ],
});

const encoder = new TextEncoder();
const showSource = (text: string) => {
  markdown.textContent = text;
  bytes.textContent = `${encoder.encode(text).length} bytes`;
};

const view = new EditorView(byId("editor"), {
  state,
  editable: () => editable,
  dispatchTransaction(tr) {
    view.updateState(view.state.apply(tr));
    if (tr.docChanged) showSource(textOf(view.state.doc));
  },
});
showSource(textOf(view.state.doc));

// The switches.
const theme = byId<HTMLButtonElement>("theme");
const setTheme = (dark: boolean) => {
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  theme.setAttribute("aria-pressed", String(dark));
};
setTheme(matchMedia("(prefers-color-scheme: dark)").matches);
theme.addEventListener("click", () => setTheme(document.documentElement.dataset.theme !== "dark"));

const readonly = byId<HTMLButtonElement>("readonly");
readonly.addEventListener("click", () => {
  editable = !editable;
  readonly.setAttribute("aria-pressed", String(!editable));
  view.setProps({});
});

const source = byId<HTMLButtonElement>("source");
source.addEventListener("click", () => {
  const shown = document.body.classList.toggle("no-source");
  source.setAttribute("aria-pressed", String(!shown));
});

// For the screenshot script: put the caret by text, and find a line's box.
const demo = {
  view,
  /** Puts the caret `into` characters past the first `needle`, and focuses. */
  caret(needle: string, into = 0) {
    const text = textOf(view.state.doc);
    const at = text.indexOf(needle);
    if (at === -1) throw new Error(`not in the note: ${needle}`);
    const { doc } = view.state;
    view.focus();
    view.dispatch(view.state.tr.setSelection(TextSelection.create(doc, posAt(doc, at + into))));
    view.dispatch(view.state.tr.setMeta(quietmarkKey, { focused: true, held: false }));
  },
  /** Leaves the editor, so every marker hides. */
  blur() {
    (view.dom as HTMLElement).blur();
    view.dispatch(view.state.tr.setMeta(quietmarkKey, { focused: false, held: false }));
  },
  /**
   * The box, in page coordinates, around the lines from the one holding
   * `first` to the one holding `last`, and any block drawn for them.
   */
  box(first: string, last = first) {
    const text = textOf(view.state.doc);
    const { doc } = view.state;
    const from = text.indexOf(first);
    const to = text.indexOf(last, from) + last.length;
    const firstLine = doc.resolve(posAt(doc, from)).index(0);
    const lastLine = doc.resolve(posAt(doc, to)).index(0);
    let start = 0;
    for (let index = 0; index < firstLine; index++) start += doc.child(index).nodeSize;
    const parts: Element[] = [];
    for (let line = firstLine; line <= lastLine; line++) {
      const dom = view.nodeDOM(start) as HTMLElement | null;
      start += doc.child(line).nodeSize;
      if (dom) parts.push(dom);
    }
    // A drawn block sits just past its last line, and the lines it stands
    // for are hidden, so the box reaches past them to the drawing.
    let next = parts.at(-1)?.nextElementSibling;
    while (next?.classList.contains("qm-preview-source")) next = next.nextElementSibling;
    if (next?.classList.contains("qm-block")) parts.push(next);
    const box = { top: Infinity, bottom: -Infinity, left: Infinity, right: -Infinity };
    for (const part of parts) {
      const rect = part.getBoundingClientRect();
      if (rect.height === 0) continue;
      box.top = Math.min(box.top, rect.top + scrollY);
      box.bottom = Math.max(box.bottom, rect.bottom + scrollY);
      box.left = Math.min(box.left, rect.left + scrollX);
      box.right = Math.max(box.right, rect.right + scrollX);
    }
    return box;
  },
};
Object.assign(window, { demo });
