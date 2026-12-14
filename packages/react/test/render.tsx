// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// Renders into a jsdom page for the tests, and drives the editor the way
// the plugin's own tests do: typing goes through the plugin's commands,
// since jsdom edits nothing on its own.

import { insertText, posAt, quietmarkKey } from "@quietmark/prosemirror";
import { TextSelection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach } from "vitest";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let page: HTMLElement | undefined;

afterEach(async () => {
  await unmount();
  page?.remove();
  page = undefined;
});

/** Renders `node`, or renders it again in place of what's there. */
export async function render(node: ReactNode): Promise<HTMLElement> {
  page ??= document.body.appendChild(document.createElement("div"));
  root ??= createRoot(page);
  const into = root;
  await act(async () => into.render(node));
  return page;
}

export async function unmount(): Promise<void> {
  const was = root;
  root = undefined;
  if (was) await act(async () => was.unmount());
}

/** Types each character in turn over the selection, as a user would. */
export async function type(view: EditorView, text: string): Promise<void> {
  for (const char of text) {
    await act(async () => {
      insertText(char)(view.state, view.dispatch, view);
    });
  }
}

/** Puts the caret at a text offset, or selects a range. */
export async function select(view: EditorView, from: number, to = from): Promise<void> {
  await act(async () => {
    const { doc } = view.state;
    view.dispatch(view.state.tr.setSelection(TextSelection.create(doc, posAt(doc, from), posAt(doc, to))));
  });
}

/** Tells the plugin the editor has the focus, which jsdom can't give it, so markers show at the caret. */
export async function focus(view: EditorView): Promise<void> {
  await act(async () => {
    view.dispatch(view.state.tr.setMeta(quietmarkKey, { focused: true }));
  });
}

/** Presses a key through the editor's handlers. */
export async function press(view: EditorView, key: string, init: KeyboardEventInit = {}): Promise<boolean> {
  let handled = false;
  await act(async () => {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
    handled = view.someProp("handleKeyDown", (handle) => handle(view, event)) ?? false;
  });
  return handled;
}
