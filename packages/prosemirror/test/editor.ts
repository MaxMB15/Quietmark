// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// An editor in a jsdom page for the tests, and the ways they drive it and
// read it back: keys pressed the way a browser presses them, and what the
// page shows, read from its DOM in the corpus's view notation.

import { CARET, type Key, type Options, type Range, view as coreView } from "@quietmark/core";
import { history } from "prosemirror-history";
import { Slice } from "prosemirror-model";
import { EditorState, TextSelection } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { expect } from "vitest";
import { insertText, quietmark, type QuietmarkOptions, quietmarkKey, selectionOf, toggleTask } from "../src/index.js";
import { withDirectives } from "../src/core.js";
import { drawBlock } from "../src/draw.js";
import { docOf, offsetAt, posAt, schema, textOf } from "../src/schema.js";

export interface Editor {
  view: EditorView;
  options: Partial<Options>;
  destroy(): void;
}

/** An editor holding `text`, focused, with the selection at `selection`. */
export function makeEditor(
  text: string,
  selection: Range,
  options: Partial<Options> = {},
  extra: Omit<QuietmarkOptions, "options"> = {},
): Editor {
  const doc = docOf(text);
  const state = EditorState.create({
    schema,
    doc,
    selection: TextSelection.create(doc, posAt(doc, selection.from), posAt(doc, selection.to)),
    plugins: [quietmark({ ...extra, options }), history()],
  });
  const place = document.createElement("div");
  document.body.append(place);
  const view = new EditorView(place, { state });
  view.dispatch(view.state.tr.setMeta(quietmarkKey, { focused: true }));
  const editor: Editor = {
    view,
    options,
    destroy: () => {
      view.destroy();
      place.remove();
    },
  };
  return editor;
}

/** The text and selection the editor holds. */
export function textAndSelection(view: EditorView): { text: string; selection: Range } {
  return { text: textOf(view.state.doc), selection: selectionOf(view.state) };
}

/** Puts the selection at text offsets. */
export function select(view: EditorView, selection: Range): void {
  const { doc } = view.state;
  view.dispatch(
    view.state.tr.setSelection(TextSelection.create(doc, posAt(doc, selection.from), posAt(doc, selection.to))),
  );
}

const KEY_EVENTS: Record<Key, { key: string; shiftKey?: boolean }> = {
  Enter: { key: "Enter" },
  Tab: { key: "Tab" },
  ShiftTab: { key: "Tab", shiftKey: true },
  Backspace: { key: "Backspace" },
  Delete: { key: "Delete" },
  Left: { key: "ArrowLeft" },
  Right: { key: "ArrowRight" },
};

/** How many units the character before `at` takes: a surrogate pair is two. */
function widthBefore(text: string, at: number): number {
  const low = text.charCodeAt(at - 1);
  return low >= 0xdc00 && low <= 0xdfff && at >= 2 ? 2 : 1;
}

/** How many units the character at `at` takes. */
function widthAt(text: string, at: number): number {
  return (text.codePointAt(at) ?? 0) > 0xffff ? 2 : 1;
}

/**
 * Presses a key as the browser would: the editor's handlers first, and
 * where they let it through, what a text box does with it. jsdom edits
 * nothing on its own, so a key the editor leaves alone is done here.
 */
export function press(view: EditorView, pressed: Key, shiftKey = false): void {
  const init = { ...KEY_EVENTS[pressed], bubbles: true, cancelable: true };
  if (shiftKey) init.shiftKey = true;
  const event = new KeyboardEvent("keydown", init);
  const handled = view.someProp("handleKeyDown", (handle) => handle(view, event));
  if (handled) return;
  const { state } = view;
  const { text, selection } = textAndSelection(view);
  let { from, to } = selection;
  const setCaret = (at: number) => select(view, { from: at, to: at });
  switch (pressed) {
    case "Backspace":
    case "Delete": {
      if (from === to) {
        if (pressed === "Backspace") {
          if (from === 0) return;
          from -= widthBefore(text, from);
        } else {
          if (to === text.length) return;
          to += widthAt(text, to);
        }
      }
      const tr = state.tr.replace(posAt(state.doc, from), posAt(state.doc, to), Slice.empty);
      view.dispatch(tr.setSelection(TextSelection.create(tr.doc, posAt(tr.doc, from))));
      return;
    }
    case "Left":
    case "Right": {
      const left = pressed === "Left";
      if (shiftKey) {
        // The head moves a character, and the anchor stays.
        const { anchor, head } = state.selection;
        const at = offsetAt(state.doc, head);
        const next = left ? Math.max(0, at - widthBefore(text, at)) : Math.min(text.length, at + widthAt(text, at));
        const tr = state.tr.setSelection(TextSelection.create(state.doc, anchor, posAt(state.doc, next)));
        view.dispatch(tr);
      } else if (from !== to) setCaret(left ? from : to);
      else if (left) setCaret(from === 0 ? 0 : from - widthBefore(text, from));
      else setCaret(to === text.length ? to : to + widthAt(text, to));
      return;
    }
    default:
      return;
  }
}

/** Types each character in turn, replacing the selection. */
export function type(view: EditorView, text: string): void {
  for (const char of text) insertText(char)(view.state, view.dispatch, view);
}

/** Ticks or clears the task on the caret's line, as a click on its box does. */
export function toggle(view: EditorView): boolean {
  return toggleTask()(view.state, view.dispatch, view);
}

// What each widget draws, in the corpus's notation.
function widgetText(dom: HTMLElement): string | null {
  const { classList } = dom;
  if (classList.contains("qm-bullet")) return "•";
  if (classList.contains("qm-task")) return (dom as HTMLInputElement).checked ? "☑" : "☐";
  if (classList.contains("qm-cell-border")) return "│";
  if (classList.contains("qm-break")) return "↵";
  if (classList.contains("qm-footnote")) return `⟦^${dom.textContent}⟧`;
  if (classList.contains("qm-formula")) return "⟦formula⟧";
  if (classList.contains("qm-pad")) return "";
  if (classList.contains("qm-block")) {
    const { kind, callout, info, name, form } = dom.dataset;
    if (kind === "callout") return `⟦${callout}⟧`;
    if (kind === "fence") return `⟦${info}⟧`;
    if (kind === "directive") return `⟦${colons(form)}${name}⟧`;
    return `⟦${kind}⟧`;
  }
  if (classList.contains("qm-directive")) return `⟦${colons(dom.dataset.form)}${dom.dataset.name}⟧`;
  return null;
}

// A directive's colons in the corpus's notation, by its form.
const colons = (form: string | undefined): string => (form === "text" ? ":" : form === "leaf" ? "::" : ":::");

/**
 * What the page shows, in the notation of the corpus's `view` fences:
 * hidden text left out, each widget as what it draws, folded lines and the
 * lines a drawing stands for gone, and `‸` at the selection's ends.
 */
export function shown(view: EditorView): string {
  const { doc } = view.state;
  const { selection } = textAndSelection(view);
  const carets = selection.from === selection.to ? [selection.from] : [selection.from, selection.to];
  const lines: string[] = [];
  let out = "";
  const flush = (upTo: number) => {
    while (carets.length > 0 && (carets[0] ?? 0) <= upTo) {
      carets.shift();
      out += CARET;
    }
  };
  // The text offset a DOM point stands for.
  const offsetOf = (node: globalThis.Node, index: number) => offsetAt(doc, view.posAtDOM(node, index));

  const walk = (node: globalThis.Node, hidden: boolean) => {
    if (node.nodeType === 3) {
      const text = node.nodeValue ?? "";
      for (let index = 0; index < text.length; index++) {
        flush(offsetOf(node, index));
        if (!hidden) out += text[index];
      }
      return;
    }
    if (!(node instanceof HTMLElement)) return;
    if (node.classList.contains("ProseMirror-widget") || node.contentEditable === "false") {
      // An inline node of the app's own, rather than a widget, is the one
      // character it reads as.
      const glyph = node.classList.contains("ProseMirror-widget") ? widgetText(node) : hidden ? "" : "\uFFFC";
      if (glyph === null) return;
      flush(offsetOf(node, 0));
      out += glyph;
      return;
    }
    if ([...node.classList].some((name) => name.startsWith("ProseMirror-"))) return;
    const hides = hidden || node.classList.contains("qm-hidden");
    for (const child of node.childNodes) walk(child, hides);
  };

  for (const child of view.dom.childNodes) {
    if (!(child instanceof HTMLElement)) continue;
    if (child.classList.contains("qm-block")) {
      lines.push(widgetText(child) ?? "");
      continue;
    }
    if (child.nodeName !== "P") continue;
    if (child.classList.contains("qm-preview-source") || child.classList.contains("qm-folded")) continue;
    out = "";
    if (child.classList.contains("qm-rule-drawn")) {
      flush(offsetOf(child, 0));
      out += "───";
    }
    for (const inner of child.childNodes) walk(inner, false);
    flush(offsetAt(doc, view.posAtDOM(child, child.childNodes.length)));
    lines.push(out);
  }
  let last = lines.pop() ?? "";
  for (const _ of carets) last += CARET;
  lines.push(last);
  return lines.join("\n");
}

/**
 * Checks what every editor must keep true after any change: the core holds
 * the document's text byte for byte, the blocks the plugin draws are the
 * blocks the core reads, each where its lines are, and the page shows what
 * the core's own view of the text shows.
 */
export function checkEditor(editor: Editor, where: string): void {
  const { view } = editor;
  const { state } = view;
  const drawn = quietmarkKey.getState(state);
  if (!drawn) throw new Error("no quietmark state");
  expect(drawn.head.doc, `${where}: the core holds this document`).toBe(state.doc);
  const text = textOf(state.doc);
  expect(drawn.core.text, `${where}: the core's text`).toBe(text);
  const fresh = drawn.core.blocks();
  expect(
    drawn.blocks.map((block) => block.look),
    `${where}: the blocks`,
  ).toEqual(fresh);
  for (const [index, look] of fresh.entries()) {
    const again = drawBlock(state.doc, look, drawn.selection, drawn.context, { marks: drawn.marks });
    const block = drawn.blocks[index];
    expect(
      block && { from: block.from, to: block.to, starts: block.starts, key: block.key },
      `${where}: block ${index}`,
    ).toEqual({ from: again.from, to: again.to, starts: again.starts, key: again.key });
    // A block starts at the start of a line.
    expect(look.range.from === 0 || text[look.range.from - 1] === "\n", `${where}: block ${index} starts a line`).toBe(
      true,
    );
  }
  expect([...drawn.marks], `${where}: the marks`).toEqual(drawn.core.marks);
  // The core's view of the text knows no marks, and a mark reads as plain
  // text; the corpus's own views check those.
  if (drawn.marks.length > 0) return;
  const options = withDirectives(editor.options, [...drawn.context.directives.values()]) ?? {};
  expect(shown(view), `${where}: what the page shows`).toBe(coreView(text, selectionOf(state), { ...options }));
}
