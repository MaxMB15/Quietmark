// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// The TipTap extension: an editor made with it holds the Markdown as its
// lines, draws the look, and sends Enter to the core ahead of TipTap's
// own keys.

import { Editor } from "@tiptap/core";
import { afterEach, expect, test } from "vitest";
import { quietmarkKey } from "../src/index.js";
import { markdownContent, markdownOf, Quietmark, QuietmarkKit } from "../src/tiptap.js";
import { posAt } from "../src/schema.js";

let editor: Editor | undefined;
afterEach(() => {
  editor?.destroy();
  editor = undefined;
});

test("a TipTap editor holds the Markdown and draws its look", () => {
  const text = "# Shopping\n\n- [ ] milk\n- eggs";
  const element = document.createElement("div");
  document.body.append(element);
  editor = new Editor({
    element,
    extensions: [...QuietmarkKit, Quietmark.configure({ options: { bullets: true } })],
    content: markdownContent(text),
  });
  expect(markdownOf(editor.state.doc)).toBe(text);
  expect(editor.storage.quietmark.markdown()).toBe(text);
  expect(element.querySelector(".qm-editor")).not.toBeNull();
  expect(element.querySelectorAll("input.qm-task")).toHaveLength(1);
  expect(element.querySelectorAll(".qm-bullet")).toHaveLength(1);

  // Enter at the end of the list goes to the core, which continues it.
  const { view } = editor;
  view.dispatch(view.state.tr.setMeta(quietmarkKey, { focused: true }));
  editor.commands.setTextSelection(posAt(view.state.doc, text.length));
  const event = new KeyboardEvent("keydown", { key: "Enter" });
  expect(view.someProp("handleKeyDown", (handle) => handle(view, event))).toBe(true);
  expect(markdownOf(editor.state.doc)).toBe(`${text}\n- `);
});

test("a TipTap editor takes linkClick, and a plain click opens a link by default", () => {
  const make = (configure: Parameters<typeof Quietmark.configure>[0]) => {
    editor?.destroy();
    const element = document.createElement("div");
    document.body.append(element);
    editor = new Editor({
      element,
      extensions: [...QuietmarkKit, Quietmark.configure(configure)],
      content: markdownContent("[a](https://example.com)"),
    });
    return editor.view.dom;
  };
  expect(make({}).classList.contains("qm-links-open")).toBe(true);
  const dom = make({ linkClick: "edit" });
  expect(dom.classList.contains("qm-links-open")).toBe(false);
  expect(dom.classList.contains("qm-editor")).toBe(true);
});
