// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// The editor as someone uses it: typing Markdown makes its look, keys go
// through the core and undo like typing, and the text never changes but
// by what was typed.

import { afterEach, describe, expect, test } from "vitest";
import { undo } from "prosemirror-history";
import { DOMParser as ProseParser, DOMSerializer, type Node as ProseNode, Schema } from "prosemirror-model";
import { EditorState } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { quietmark, quietmarkKey, setMarkdown } from "../src/index.js";
import { docOf, offsetAt, posAt, schema, textOf } from "../src/schema.js";
import {
  checkEditor,
  type Editor,
  makeEditor,
  press,
  select,
  shown,
  textAndSelection,
  type,
} from "./editor.js";

let editor: Editor | undefined;
afterEach(() => {
  editor?.destroy();
  editor = undefined;
});

/** An editor at `marked`'s `‸`, checked after every step it takes. */
function open(marked: string, extra: Parameters<typeof makeEditor>[3] = {}): Editor {
  const at = marked.indexOf("‸");
  const text = marked.replace("‸", "");
  editor = makeEditor(text, { from: at, to: at }, {}, extra);
  checkEditor(editor, "opened");
  return editor;
}

const all = (selector: string) => [...(editor?.view.dom.querySelectorAll(selector) ?? [])];

describe("typing makes the look", () => {
  test("a task's box comes with its `- [ ] ` and goes with it", () => {
    const { view } = open("‸");
    type(view, "- [ ] ");
    checkEditor(editor!, "typed");
    // The caret is on the line, so its marker still shows.
    type(view, "milk");
    select(view, { from: 0, to: 0 });
    press(view, "Enter");
    // Off the line, its marker hides and the box draws.
    select(view, { from: 0, to: 0 });
    checkEditor(editor!, "next line");
    expect(textAndSelection(view).text).toBe("\n- [ ] milk");
    expect(all("input.qm-task")).toHaveLength(1);
    expect(shown(view)).toBe("‸\n☐ milk");

    // Deleting the marker deletes the box.
    select(view, { from: 1, to: 7 });
    press(view, "Backspace");
    select(view, { from: 0, to: 0 });
    checkEditor(editor!, "deleted");
    expect(textAndSelection(view).text).toBe("\nmilk");
    expect(all("input.qm-task")).toHaveLength(0);
  });

  test("`- ` makes a bullet", () => {
    const { view } = open("‸");
    type(view, "- one");
    press(view, "Enter");
    checkEditor(editor!, "entered");
    expect(textAndSelection(view).text).toBe("- one\n- ");
    type(view, "two");
    select(view, { from: 0, to: 0 });
    checkEditor(editor!, "moved");
    // The caret's own line shows its marker; the other draws a bullet.
    expect(shown(view)).toBe("‸- one\n• two");
    expect(all(".qm-bullet")).toHaveLength(1);
  });

  test("a typed table becomes a grid whose columns line up", () => {
    const { view } = open("‸");
    type(view, "| name | n |");
    press(view, "Enter");
    type(view, "|---|--:|");
    press(view, "Enter");
    type(view, "| a | 10 |");
    press(view, "Enter");
    press(view, "Enter");
    type(view, "after");
    checkEditor(editor!, "typed");
    const { text } = textAndSelection(view);
    expect(text.startsWith("| name | n |\n|---|--:|\n| a | 10 |\n")).toBe(true);
    expect(all("p.qm-table")).toHaveLength(3);
    expect(all("p.qm-table-head")).toHaveLength(1);
    expect(all("p.qm-table-delimiter.qm-folded")).toHaveLength(1);
    expect(all(".qm-cell-border")).toHaveLength(6);
    // `a` is three short of `name`, and `n` one short of `10`, right-aligned.
    const pads = all(".qm-pad").map((pad) => (pad as HTMLElement).style.width);
    expect(pads.sort()).toEqual(["1ch", "3ch"]);
    expect(shown(view).split("\n").slice(0, 2)).toEqual(["│ name │ n │", "│ a │ 10 │"]);
  });

  test("the selection shows the markers of the token it's in, and only those", () => {
    const { view } = open("**bold** and *em* ‸");
    expect(shown(view)).toBe("bold and em ‸");
    select(view, { from: 3, to: 3 });
    checkEditor(editor!, "in bold");
    expect(shown(view)).toBe("**b‸old** and em ");
    expect(all(".qm-marker:not(.qm-hidden)").map((each) => each.textContent)).toEqual(["**", "**"]);
    select(view, { from: 15, to: 15 });
    checkEditor(editor!, "in em");
    expect(shown(view)).toBe("bold and *e‸m* ");
  });

  test("markers hide while the editor has no focus, and while it's read-only", async () => {
    const { view } = open("**bo‸ld**");
    expect(shown(view)).toBe("**bo‸ld**");
    view.dispatch(view.state.tr.setMeta(quietmarkKey, { focused: false }));
    expect(all(".qm-marker:not(.qm-hidden)")).toHaveLength(0);
    view.dispatch(view.state.tr.setMeta(quietmarkKey, { focused: true }));
    expect(all(".qm-marker:not(.qm-hidden)")).toHaveLength(2);
    view.setProps({ editable: () => false });
    await Promise.resolve();
    expect(all(".qm-marker:not(.qm-hidden)")).toHaveLength(0);
  });
});

describe("keys", () => {
  test("Enter continues a list and Tab nests it", () => {
    const { view } = open("- [x] one‸");
    press(view, "Enter");
    checkEditor(editor!, "Enter");
    expect(textAndSelection(view)).toEqual({ text: "- [x] one\n- [ ] ", selection: { from: 16, to: 16 } });
    press(view, "Tab");
    checkEditor(editor!, "Tab");
    expect(textAndSelection(view).text).toBe("- [x] one\n  - [ ] ");
    press(view, "Enter");
    checkEditor(editor!, "Enter on an empty item");
    // An empty item steps out a level at a time.
    expect(textAndSelection(view)).toEqual({ text: "- [x] one\n- [ ] ", selection: { from: 16, to: 16 } });
  });

  test("Enter in plain text starts a line, and Shift-Enter always does", () => {
    const { view } = open("- one‸");
    const event = new KeyboardEvent("keydown", { key: "Enter", shiftKey: true });
    view.someProp("handleKeyDown", (handle) => handle(view, event));
    checkEditor(editor!, "Shift-Enter");
    expect(textAndSelection(view).text).toBe("- one\n");
  });

  test("Tab can be left to the page", () => {
    const { view } = open("- one‸", { tab: false });
    const event = new KeyboardEvent("keydown", { key: "Tab" });
    expect(view.someProp("handleKeyDown", (handle) => handle(view, event))).toBeFalsy();
    expect(textAndSelection(view).text).toBe("- one");
  });

  test("undo takes back a key's edit and redraws", () => {
    const { view } = open("- [ ] one‸");
    press(view, "Enter");
    type(view, "two");
    press(view, "Tab");
    checkEditor(editor!, "edited");
    const before = textAndSelection(view).text;
    expect(undo(view.state, view.dispatch)).toBe(true);
    checkEditor(editor!, "undone once");
    expect(textAndSelection(view).text).not.toBe(before);
    while (undo(view.state, view.dispatch)) checkEditor(editor!, "undone");
    expect(textAndSelection(view).text).toBe("- [ ] one");
  });
});

describe("the task box", () => {
  test("a press on it ticks the task, and the caret stays put", () => {
    const { view } = open("- [ ] milk\n- [X] eggs\nend‸");
    const boxes = all("input.qm-task") as HTMLInputElement[];
    expect(boxes.map((box) => box.checked)).toEqual([false, true]);
    boxes[0]?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
    checkEditor(editor!, "ticked");
    expect(textAndSelection(view)).toEqual({
      text: "- [x] milk\n- [X] eggs\nend",
      selection: { from: 25, to: 25 },
    });
    const after = all("input.qm-task") as HTMLInputElement[];
    expect(after.map((box) => box.checked)).toEqual([true, true]);
    after[1]?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
    checkEditor(editor!, "cleared");
    expect(textAndSelection(view).text).toBe("- [x] milk\n- [ ] eggs\nend");
    expect(undo(view.state, view.dispatch)).toBe(true);
    expect(textAndSelection(view).text).toBe("- [x] milk\n- [X] eggs\nend");
  });

  test("a read-only editor's box does nothing", async () => {
    const { view } = open("- [ ] milk\nend‸");
    view.setProps({ editable: () => false });
    await Promise.resolve();
    const box = all("input.qm-task")[0];
    box?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
    expect(textAndSelection(view).text).toBe("- [ ] milk\nend");
  });
});

describe("the text stays the text", () => {
  const texts = [
    "",
    "\n",
    "a\r\nb\r\n",
    "tab\tin\ttext\n\n\n",
    "emoji 👍🏽 and ✓ and 日本語\n- [ ] 🎉",
    "> [!NOTE]\n> quoted\n\n```js\nlet a = 1;\n```\n",
    "| a | b |\n|---|---|\n| 1 | 2 |",
    "trailing spaces   \n  indented\n",
  ];

  test.each(texts)("%j reads back byte for byte", (text) => {
    editor = makeEditor(text, { from: 0, to: 0 });
    checkEditor(editor, "opened");
    expect(textOf(editor.view.state.doc)).toBe(text);
    expect(textOf(docOf(text))).toBe(text);
  });

  test("offsets and positions turn into each other", () => {
    const doc = docOf("ab\n\ncd");
    for (let offset = 0; offset <= 6; offset++) {
      expect(offsetAt(doc, posAt(doc, offset))).toBe(offset);
    }
    // Between lines, rounding picks the side.
    expect(offsetAt(doc, 4, "down")).toBe(2);
    expect(offsetAt(doc, 4, "up")).toBe(3);
  });

  test("every edit keeps the core in step", () => {
    const { view } = open("# Notes‸\n\n- [ ] one\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n$$\nx\n$$\n");
    const steps: Array<() => void> = [
      () => type(view, " today"),
      () => press(view, "Enter"),
      () => type(view, "| x |"),
      () => select(view, { from: 2, to: 20 }),
      () => press(view, "Backspace"),
      () => type(view, "a\nb\n\nc"),
      () => select(view, { from: 0, to: 0 }),
      () => type(view, "$$\n"),
      () => press(view, "Tab"),
      () => press(view, "ShiftTab"),
      () => {
        const { state } = view;
        view.dispatch(state.tr.delete(0, state.doc.content.size));
      },
      () => type(view, "- [ ] again"),
      () => setMarkdown("> [!TIP]\n> done")(view.state, view.dispatch),
    ];
    for (const [index, step] of steps.entries()) {
      step();
      checkEditor(editor!, `step ${index}`);
    }
  });

  test("a change made on another state reads the text afresh", () => {
    const { view } = open("one‸\ntwo");
    const fork = view.state.apply(view.state.tr.insertText("!", 1));
    view.dispatch(view.state.tr.insertText("?", 1));
    // The fork's text is no longer the one the core holds.
    view.updateState(fork);
    view.dispatch(view.state.tr.insertText("x", 8));
    checkEditor(editor!, "after the fork");
    expect(textAndSelection(view).text).toBe("!one\ntxwo");
  });

  test("copying gives the lines and pasting reads plain text", () => {
    const { view } = open("**a**\n- b‸");
    const slice = view.state.doc.slice(posAt(view.state.doc, 0), posAt(view.state.doc, 9));
    const copied = view.someProp("clipboardTextSerializer", (serialize) => serialize(slice, view));
    expect(copied).toBe("**a**\n- b");
    const data = { getData: (kind: string) => (kind === "text/plain" ? "x\r\ny" : "") };
    const event = new Event("paste") as ClipboardEvent;
    Object.defineProperty(event, "clipboardData", { value: data });
    view.someProp("handlePaste", (paste) => paste(view, event, view.state.doc.slice(0, 0)));
    checkEditor(editor!, "pasted");
    expect(textAndSelection(view)).toEqual({ text: "**a**\n- bx\ny", selection: { from: 12, to: 12 } });
  });

  test("an inline node with no text reads as one character", () => {
    const nodes = schema.spec.nodes
      .update("paragraph", { ...schema.spec.nodes.get("paragraph"), content: "inline*" })
      .update("text", { group: "inline" })
      .addToEnd("chip", {
        inline: true,
        group: "inline",
        atom: true,
        leafText: () => "@chip",
        toDOM: () => ["span", { class: "chip" }, "\uFFFC"],
      });
    const chips = new Schema({ nodes, marks: {} });
    const line = (...content: ProseNode[]) => chips.node("paragraph", null, content);
    const doc = chips.node("doc", null, [
      line(chips.text("**a** "), chips.node("chip"), chips.text(" b")),
      line(chips.text("- c")),
    ]);
    const state = EditorState.create({ doc, plugins: [quietmark({})] });
    const place = document.createElement("div");
    document.body.append(place);
    const view = new EditorView(place, { state });
    view.dispatch(view.state.tr.setMeta(quietmarkKey, { focused: true }));
    editor = { view, options: {}, destroy: () => (view.destroy(), place.remove()) };
    expect(textOf(view.state.doc)).toBe("**a** \uFFFC b\n- c");
    checkEditor(editor, "opened");
    view.dispatch(view.state.tr.insertText("x", posAt(view.state.doc, 8)));
    checkEditor(editor, "typed after it");
    view.dispatch(view.state.tr.delete(posAt(view.state.doc, 5), posAt(view.state.doc, 7)));
    checkEditor(editor, "deleted it");
    expect(textOf(view.state.doc)).toBe("**a** xb\n- c");
  });

  test("HTML read into the schema keeps one line per paragraph", () => {
    const dom = document.createElement("div");
    dom.innerHTML = "<p>one</p><div>two</div>";
    const doc = ProseParser.fromSchema(schema).parse(dom);
    expect(textOf(doc)).toBe("one\ntwo");
    const out = DOMSerializer.fromSchema(schema).serializeFragment(doc.content);
    expect(out.childNodes).toHaveLength(2);
  });
});

describe("hooks", () => {
  test("renderBlock draws a block, and destroyBlock hears when it goes", () => {
    const destroyed: HTMLElement[] = [];
    const { view } = open("$$\nx^2\n$$\n\nafter‸", {
      renderBlock: (block) => {
        if (block.kind !== "math") return null;
        const dom = document.createElement("figure");
        dom.className = "app-math";
        dom.textContent = block.source;
        return dom;
      },
      destroyBlock: (dom) => destroyed.push(dom),
    });
    const drawn = all("figure.app-math");
    expect(drawn).toHaveLength(1);
    expect(drawn[0]?.classList.contains("qm-block")).toBe(true);
    expect(all("p.qm-preview-source")).toHaveLength(3);
    // The caret on its lines shows the source, and the drawing goes.
    select(view, { from: 4, to: 4 });
    checkEditor(editor!, "in the block");
    expect(all("figure.app-math")).toHaveLength(0);
    expect(destroyed).toHaveLength(1);
  });

  test("a press on a drawn block puts the caret in its source", () => {
    const { view } = open("$$\nx^2\n$$\n\nafter‸");
    const drawn = all(".qm-block")[0];
    drawn?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
    checkEditor(editor!, "pressed");
    const { selection } = textAndSelection(view);
    expect(selection.from).toBeGreaterThanOrEqual(0);
    expect(selection.from).toBeLessThanOrEqual(9);
    expect(all(".qm-block")).toHaveLength(0);
  });

  test("the key that opens a link marks the editor while it's down", () => {
    const { view } = open("[a](https://example.com) b‸");
    const linking = () => view.dom.classList.contains("qm-linking");
    const key = (kind: string, init: KeyboardEventInit) => window.dispatchEvent(new KeyboardEvent(kind, init));
    // Off a Mac it's Control.
    key("keydown", { key: "Control", ctrlKey: true });
    expect(linking()).toBe(true);
    // A transaction draws the editor's attributes again and keeps the class.
    type(view, "c");
    expect(linking()).toBe(true);
    expect(view.dom.classList.contains("qm-editor")).toBe(true);
    key("keyup", { key: "Control" });
    expect(linking()).toBe(false);
    // Going down in another window shows on the next move over the editor.
    view.dom.dispatchEvent(new MouseEvent("mousemove", { ctrlKey: true }));
    expect(linking()).toBe(true);
    // Switching away sends no key up.
    window.dispatchEvent(new Event("blur"));
    expect(linking()).toBe(false);
    // On a Mac it's Command.
    Object.defineProperty(navigator, "platform", { value: "MacIntel", configurable: true });
    try {
      key("keydown", { key: "Control", ctrlKey: true });
      expect(linking()).toBe(false);
      key("keydown", { key: "Meta", metaKey: true });
      expect(linking()).toBe(true);
    } finally {
      delete (navigator as { platform?: string }).platform;
    }
    // A destroyed editor stops listening and drops the class.
    editor!.destroy();
    editor = undefined;
    expect(linking()).toBe(false);
    key("keydown", { key: "Control", ctrlKey: true });
    expect(linking()).toBe(false);
  });

  test("the default drawings show text and never markup", () => {
    open('<div onclick="x()">hi</div>\n\n![alt](javascript:alert(1))\n\nend‸');
    expect(editor!.view.dom.querySelector("[onclick]")).toBeNull();
    for (const image of all("img")) expect((image as HTMLImageElement).getAttribute("src") ?? "").not.toMatch(/^javascript:/);
  });

  test("highlight colours a fence's code by its language", () => {
    const seen: string[] = [];
    const text = "```js\nlet a = 1;\n```\n\nafter";
    editor = makeEditor(text, { from: text.length, to: text.length }, {}, {
      highlight: (code, lang) => {
        seen.push(`${lang}:${code}`);
        return [{ from: 0, to: 3, class: "tok-keyword" }];
      },
    });
    expect(all(".tok-keyword").map((each) => each.textContent)).toEqual(["let"]);
    // The caret moving in the fence draws it again, from the colours it has.
    select(editor.view, { from: 8, to: 8 });
    select(editor.view, { from: 0, to: 0 });
    expect(seen).toEqual(["js:let a = 1;"]);
  });

  test("new options draw everything again", () => {
    const { view } = open("- one\n\nend‸");
    expect(all(".qm-bullet")).toHaveLength(1);
    editor!.options = { bullets: false };
    view.dispatch(view.state.tr.setMeta(quietmarkKey, { options: { bullets: false } }));
    checkEditor(editor!, "options");
    expect(all(".qm-bullet")).toHaveLength(0);
  });
});
