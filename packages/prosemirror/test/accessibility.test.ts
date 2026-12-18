// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// What a screen reader and a keyboard get. A hidden marker stays in the
// page, since the text is the document, so it has to say it's hidden. A
// box answers a press however it comes, and the keyboard can leave the
// editor and open a link.

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { EditorState } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { docOf, followLink, quietmark, type QuietmarkOptions, schema } from "../src/index.js";
import { type Editor, makeEditor, select, textAndSelection } from "./editor.js";

let editor: Editor | undefined;
afterEach(() => {
  editor?.destroy();
  editor = undefined;
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function open(marked: string, extra: Omit<QuietmarkOptions, "options"> = {}): EditorView {
  const at = marked.indexOf("‸");
  editor = makeEditor(marked.replace("‸", ""), { from: at, to: at }, {}, extra);
  return editor.view;
}

const text = (view: EditorView) => textAndSelection(view).text;
const all = <T extends HTMLElement>(view: EditorView, selector: string) => [...view.dom.querySelectorAll<T>(selector)];
const boxes = (view: EditorView) => all<HTMLInputElement>(view, "input.qm-task");
const line = (view: EditorView, index: number) => view.dom.children[index] as HTMLElement;

/** A line's text without what it says is hidden. */
function spoken(dom: HTMLElement): string {
  const copy = dom.cloneNode(true) as HTMLElement;
  for (const hidden of copy.querySelectorAll('[aria-hidden="true"]')) hidden.remove();
  return copy.textContent ?? "";
}

describe("what's read", () => {
  test("a hidden marker is left out, and one that shows is read", () => {
    const view = open("milk with **bold** and `code`\n\nend‸");
    expect(spoken(line(view, 0))).toBe("milk with bold and code");
    select(view, { from: 14, to: 14 });
    expect(spoken(line(view, 0))).toBe("milk with **bold** and code");
  });

  test("a heading is one, at its level", () => {
    const view = open("## Title\n\nend‸");
    expect(line(view, 0).getAttribute("role")).toBe("heading");
    expect(line(view, 0).getAttribute("aria-level")).toBe("2");
    expect(line(view, 2).hasAttribute("role")).toBe(false);
  });

  test("a rule drawn as a line is a separator, and one being edited is text", () => {
    const view = open("a\n\n---\n\nend‸");
    expect(line(view, 2).getAttribute("role")).toBe("separator");
    select(view, { from: 4, to: 4 });
    expect(line(view, 2).hasAttribute("role")).toBe(false);
  });

  test("a link is one until it's being edited", () => {
    const view = open("go [there](https://example.com) now\n\nend‸");
    const links = () => all(view, '[role="link"]').map(spoken).filter(Boolean);
    expect(links()).toEqual(["there"]);
    select(view, { from: 6, to: 6 });
    expect(links()).toEqual([]);
  });

  test("the editor is a text box of many lines, and the app's own attributes win", () => {
    const view = open("a‸");
    expect(view.dom.getAttribute("role")).toBe("textbox");
    expect(view.dom.getAttribute("aria-multiline")).toBe("true");
    const own = new EditorView(null, {
      state: EditorState.create({ schema, doc: docOf("a"), plugins: [quietmark()] }),
      attributes: { role: "document", "aria-label": "Note" },
    });
    expect(own.dom.getAttribute("role")).toBe("document");
    expect(own.dom.getAttribute("aria-label")).toBe("Note");
    own.destroy();
  });
});

describe("a task box", () => {
  const send = (box: HTMLElement | undefined, kind: string, init: MouseEventInit = {}) =>
    box?.dispatchEvent(new MouseEvent(kind, { bubbles: true, cancelable: true, button: 0, ...init }));

  test("ticks on a click no press came before, as Space sends", () => {
    const view = open("- [ ] milk\nend‸");
    boxes(view)[0]?.click();
    expect(text(view)).toBe("- [x] milk\nend");
    boxes(view)[0]?.click();
    expect(text(view)).toBe("- [ ] milk\nend");
  });

  test("ticks once for a press and the click after it", () => {
    const view = open("- [ ] milk\nend‸");
    const box = boxes(view)[0];
    send(box, "mousedown");
    send(box, "click");
    expect(text(view)).toBe("- [x] milk\nend");
  });

  test("leaves the other buttons alone", () => {
    const view = open("- [ ] milk\nend‸");
    send(boxes(view)[0], "mousedown", { button: 2 });
    expect(text(view)).toBe("- [ ] milk\nend");
  });

  test("keeps the focus it had", () => {
    const view = open("- [ ] milk\n- [ ] eggs\nend‸");
    boxes(view)[1]?.focus();
    boxes(view)[1]?.click();
    expect(text(view)).toBe("- [ ] milk\n- [x] eggs\nend");
    expect(document.activeElement).toBe(boxes(view)[1]);
  });

  test("says it can't be ticked while the editor is read-only", async () => {
    const view = open("- [ ] milk\nend‸");
    expect(boxes(view)[0]?.hasAttribute("aria-disabled")).toBe(false);
    view.setProps({ editable: () => false });
    await Promise.resolve();
    expect(boxes(view)[0]?.getAttribute("aria-disabled")).toBe("true");
    expect(view.dom.getAttribute("aria-readonly")).toBe("true");
    boxes(view)[0]?.click();
    expect(text(view)).toBe("- [ ] milk\nend");
    view.setProps({ editable: () => true });
    await Promise.resolve();
    expect(boxes(view)[0]?.hasAttribute("aria-disabled")).toBe(false);
    expect(view.dom.hasAttribute("aria-readonly")).toBe(false);
  });
});

describe("leaving with the keyboard", () => {
  beforeEach(() => void vi.useFakeTimers());
  const key = (view: EditorView, name: string) => {
    const event = new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true });
    return view.someProp("handleKeyDown", (handle) => handle(view, event)) === true;
  };

  test("Escape, then Tab, is the browser's", () => {
    const view = open("- one\n- two‸");
    expect(key(view, "Escape")).toBe(false);
    expect(key(view, "Shift")).toBe(false);
    expect(key(view, "Tab")).toBe(false);
    expect(text(view)).toBe("- one\n- two");
    // Only that one: the next Tab indents again.
    expect(key(view, "Tab")).toBe(true);
    expect(text(view)).toBe("- one\n  - two");
  });

  test("a key between them, or a wait, gives Tab back to the editor", () => {
    const view = open("- one\n- two‸");
    key(view, "Escape");
    key(view, "End");
    expect(key(view, "Tab")).toBe(true);
    key(view, "Escape");
    vi.advanceTimersByTime(3000);
    expect(key(view, "Tab")).toBe(true);
  });
});

describe("followLink", () => {
  const TEXT = "go [there](https://example.com/a) and [on][ref]\n\n[ref]: https://example.com/b\n\n[x](javascript:alert)";

  test("opens the link the caret is in, a reference's too", () => {
    const view = open(`${TEXT}‸`);
    const opened: string[] = [];
    const run = () => followLink((url) => void opened.push(url))(view.state, view.dispatch, view);
    select(view, { from: 0, to: 0 });
    expect(run()).toBe(false);
    select(view, { from: 6, to: 6 });
    expect(run()).toBe(true);
    select(view, { from: 40, to: 40 });
    expect(run()).toBe(true);
    expect(opened).toEqual(["https://example.com/a", "https://example.com/b"]);
  });

  test("without a way to open given, opens only what a click would", () => {
    const view = open(`${TEXT}‸`);
    const win = vi.spyOn(window, "open").mockReturnValue(null);
    expect(followLink()(view.state, view.dispatch, view)).toBe(false);
    select(view, { from: 6, to: 6 });
    // Asking without dispatching opens nothing.
    expect(followLink()(view.state)).toBe(true);
    expect(win).not.toHaveBeenCalled();
    expect(followLink()(view.state, view.dispatch, view)).toBe(true);
    expect(win).toHaveBeenCalledWith("https://example.com/a", "_blank", "noopener,noreferrer");
  });
});
