// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// A click on a link. With `linkClick: "open"`, the default, a plain click
// opens a link and the open key (Command on a Mac, Control elsewhere) puts
// the caret in it. With `"edit"` a click puts the caret and the open key
// opens. A link the selection touches is being edited, and takes clicks as
// `"edit"` does in either mode. A read-only editor opens a link on a plain
// click in either mode.

import { afterEach, describe, expect, test, vi } from "vitest";
import { NodeSelection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { type LinkClick, type QuietmarkOptions, quietmarkKey } from "../src/index.js";
import { posAt } from "../src/schema.js";
import { checkEditor, type Editor, makeEditor, select, textAndSelection } from "./editor.js";

let editor: Editor | undefined;
let opened: string[] = [];
afterEach(() => {
  editor?.destroy();
  editor = undefined;
  opened = [];
  vi.restoreAllMocks();
});

/**
 * An editor at `marked`'s `‸` that notes each address it opens. jsdom lays
 * nothing out, so here a point's `left` is the text offset under it.
 */
function open(marked: string, extra: Omit<QuietmarkOptions, "options"> = {}): EditorView {
  const at = marked.indexOf("‸");
  const text = marked.replace("‸", "");
  editor = makeEditor(text, { from: at, to: at }, {}, { onLinkClick: (url) => void opened.push(url), ...extra });
  const { view } = editor;
  view.posAtCoords = ({ left }) => {
    const pos = posAt(view.state.doc, left);
    return { pos, inside: view.state.doc.resolve(pos).before(), affinity: 0 };
  };
  checkEditor(editor, "opened");
  return view;
}

const links = () => [...(editor?.view.dom.querySelectorAll<HTMLElement>(".qm-link") ?? [])];
const link = (index = 0): HTMLElement => {
  const found = links()[index];
  if (!found) throw new Error(`no link ${index}`);
  return found;
};
const editing = (index = 0) => link(index).classList.contains("qm-link-editing");
const selection = () => textAndSelection(editor!.view).selection;
const caret = (at: number) => ({ from: at, to: at });
const later = (ms = 5) => new Promise((done) => setTimeout(done, ms));

type Kind = "mousedown" | "mousemove" | "mouseup";

/** A mouse event at the text offset `at`, as a browser sends it, which says whether it went through uncanceled. */
function mouse(kind: Kind, target: EventTarget, at: number, init: MouseEventInit = {}): MouseEvent {
  const event = new MouseEvent(kind, {
    bubbles: true,
    cancelable: true,
    button: 0,
    buttons: kind === "mouseup" ? 0 : 1,
    clientX: at,
    detail: 1,
    ...init,
  });
  target.dispatchEvent(event);
  return event;
}

function click(target: EventTarget, at: number, init: MouseEventInit = {}): void {
  mouse("mousedown", target, at, init);
  mouse("mouseup", target, at, init);
}

// The link's text, "there", runs from 4 to 9, and the text ends at 37.
const TEXT = "go [there](https://example.com/a) now";
const URL_A = "https://example.com/a";

describe("open, the default", () => {
  test("a plain click opens a link the caret isn't in, and leaves the caret where it was", () => {
    const view = open(`${TEXT}‸`);
    expect(view.dom.classList.contains("qm-links-open")).toBe(true);
    expect(editing()).toBe(false);
    // The press goes no further, so the caret doesn't move into the link first.
    expect(mouse("mousedown", link(), 6).defaultPrevented).toBe(true);
    expect(opened).toEqual([]);
    mouse("mouseup", link(), 6);
    expect(opened).toEqual([URL_A]);
    expect(selection()).toEqual(caret(37));
    expect(editing()).toBe(false);
    checkEditor(editor!, "clicked");
  });

  test("without onLinkClick a web or mail address opens in a new window, and the editor takes any other click", () => {
    const windows = vi.spyOn(window, "open").mockReturnValue(null);
    const text = "[a](https://example.com/a) [b](notes.md) [c](mailto:a@example.com) end";
    open(`${text}‸`, { onLinkClick: undefined, heldMs: 0 });
    click(link(0), 1);
    expect(windows).toHaveBeenCalledWith(URL_A, "_blank", "noopener,noreferrer");
    click(link(2), text.indexOf("c]"));
    expect(windows).toHaveBeenLastCalledWith("mailto:a@example.com", "_blank", "noopener,noreferrer");
    expect(windows).toHaveBeenCalledTimes(2);
    const b = text.indexOf("b]");
    click(link(1), b);
    expect(windows).toHaveBeenCalledTimes(2);
    expect(selection()).toEqual(caret(b));
  });

  test("onLinkClick hears the address and the click", () => {
    const heard: [string, string][] = [];
    open(`${TEXT}‸`, { onLinkClick: (url, event) => void heard.push([url, event.type]) });
    click(link(), 5);
    expect(heard).toEqual([[URL_A, "mouseup"]]);
  });

  test("a click the app turns down puts the caret in the link, as in text", async () => {
    open(`${TEXT}‸`, { onLinkClick: () => false, heldMs: 0 });
    click(link(), 6);
    expect(selection()).toEqual(caret(6));
    // The markers show once the press has let go, as after any click.
    await later();
    expect(editing()).toBe(true);
    checkEditor(editor!, "turned down");
  });

  test("with the open key a click puts the caret in the link, as in text", () => {
    open(`${TEXT}‸`);
    mouse("mousedown", link(), 6, { ctrlKey: true });
    mouse("mouseup", link(), 6, { ctrlKey: true });
    expect(opened).toEqual([]);
    // Not the line, which the key and a click select in text.
    expect(editor!.view.state.selection).not.toBeInstanceOf(NodeSelection);
    expect(selection()).toEqual(caret(6));
  });

  test("on a Mac the open key is Command", () => {
    Object.defineProperty(navigator, "platform", { value: "MacIntel", configurable: true });
    try {
      const view = open(`${TEXT}‸`);
      // Control and a click open the context menu on a Mac, and no link.
      // Away from where the next press goes, so ProseMirror doesn't see a double click.
      mouse("mousedown", link(), 20, { ctrlKey: true });
      expect(opened).toEqual([]);
      select(view, caret(37));
      mouse("mousedown", link(), 6, { metaKey: true });
      mouse("mouseup", link(), 6, { metaKey: true });
      expect(opened).toEqual([]);
      expect(selection()).toEqual(caret(6));
    } finally {
      delete (navigator as { platform?: string }).platform;
    }
  });

  test("a link being edited takes a plain click as text, and opens with the key", () => {
    const view = open("go [th‸ere](https://example.com/a) now");
    expect(view.dom.classList.contains("qm-links-open")).toBe(true);
    expect(editing()).toBe(true);
    click(link(), 8);
    expect(opened).toEqual([]);
    expect(selection()).toEqual(caret(8));
    // The key opens it on the press, wherever on the link it lands.
    mouse("mousedown", link(), 5, { ctrlKey: true });
    expect(opened).toEqual([URL_A]);
    mouse("mouseup", link(), 5, { ctrlKey: true });
    expect(opened).toEqual([URL_A]);
  });

  test("a link stops being edited when the caret leaves it", () => {
    const view = open("go [th‸ere](https://example.com/a) now");
    expect(editing()).toBe(true);
    select(view, caret(37));
    checkEditor(editor!, "away");
    expect(editing()).toBe(false);
    click(link(), 6);
    expect(opened).toEqual([URL_A]);
  });

  test("a drag that starts on a link selects from there, and opens nothing", async () => {
    open(`${TEXT}‸`, { heldMs: 0 });
    expect(mouse("mousedown", link(), 5).defaultPrevented).toBe(true);
    // A move this small is still a click.
    mouse("mousemove", editor!.view.dom, 12);
    expect(selection()).toEqual(caret(37));
    mouse("mousemove", editor!.view.dom, 14);
    expect(selection()).toEqual({ from: 5, to: 14 });
    // The drawing holds while the press is down.
    expect(editing()).toBe(false);
    mouse("mousemove", editor!.view.dom, 20);
    mouse("mouseup", editor!.view.dom, 20);
    expect(opened).toEqual([]);
    expect(selection()).toEqual({ from: 5, to: 20 });
    await later();
    expect(editing()).toBe(true);
    checkEditor(editor!, "dragged");
  });

  test("a drag back over the start selects backward", () => {
    open(`${TEXT}‸`);
    mouse("mousedown", link(), 9);
    mouse("mousemove", editor!.view.dom, 0);
    mouse("mouseup", editor!.view.dom, 0);
    expect(opened).toEqual([]);
    const { anchor, head } = editor!.view.state.selection;
    expect([anchor, head]).toEqual([posAt(editor!.view.state.doc, 9), posAt(editor!.view.state.doc, 0)]);
  });

  test("a press that moves a little is still a click", () => {
    open(`${TEXT}‸`);
    mouse("mousedown", link(), 5);
    mouse("mousemove", editor!.view.dom, 8);
    mouse("mouseup", editor!.view.dom, 8);
    expect(opened).toEqual([URL_A]);
    expect(selection()).toEqual(caret(37));
  });

  test("a release this window never heard ends the press", () => {
    open(`${TEXT}‸`);
    mouse("mousedown", link(), 5);
    mouse("mousemove", editor!.view.dom, 5, { buttons: 0 });
    mouse("mouseup", link(), 5);
    expect(opened).toEqual([]);
  });

  test("a double click opens the link once and selects the word", () => {
    open(`${TEXT}‸`);
    click(link(), 6);
    expect(opened).toEqual([URL_A]);
    click(link(), 6, { detail: 2 });
    expect(opened).toEqual([URL_A]);
    expect(selection()).toEqual({ from: 4, to: 9 });
  });

  test("a reference link opens its definition's address", () => {
    open("see [a][r] x‸\n\n[r]: https://example.com/r");
    click(link(), 5);
    expect(opened).toEqual(["https://example.com/r"]);
  });

  test("a bare address opens, and is being edited while the caret touches it", async () => {
    const view = open("see https://example.com/b x‸", { heldMs: 0 });
    expect(editing()).toBe(false);
    click(link(), 8);
    expect(opened).toEqual(["https://example.com/b"]);
    // It has no brackets to show, so only the class says so.
    select(view, caret(10));
    checkEditor(editor!, "in the address");
    expect(editing()).toBe(true);
    click(link(), 12);
    expect(opened).toEqual(["https://example.com/b"]);
    await later();
    select(view, caret(0));
    checkEditor(editor!, "out of the address");
    expect(editing()).toBe(false);
  });

  test("a press with the right button or Shift is the editor's", () => {
    open(`${TEXT}‸`);
    expect(mouse("mousedown", link(), 6, { button: 2 }).defaultPrevented).toBe(false);
    mouse("mouseup", link(), 6, { button: 2 });
    mouse("mousedown", link(), 6, { shiftKey: true });
    mouse("mouseup", link(), 6, { shiftKey: true });
    expect(opened).toEqual([]);
  });
});

describe("edit", () => {
  test("a plain click puts the caret in a link, and the open key opens it", () => {
    const view = open(`${TEXT}‸`, { linkClick: "edit" });
    expect(view.dom.classList.contains("qm-links-open")).toBe(false);
    click(link(), 6);
    expect(opened).toEqual([]);
    expect(selection()).toEqual(caret(6));
    select(view, caret(37));
    mouse("mousedown", link(), 6, { ctrlKey: true });
    expect(opened).toEqual([URL_A]);
    mouse("mouseup", link(), 6, { ctrlKey: true });
    expect(selection()).toEqual(caret(37));
  });

  test("a link being edited opens with the open key", () => {
    open("go [th‸ere](https://example.com/a) now", { linkClick: "edit" });
    expect(editing()).toBe(true);
    mouse("mousedown", link(), 5, { ctrlKey: true });
    expect(opened).toEqual([URL_A]);
  });
});

describe("a read-only editor", () => {
  for (const mode of ["open", "edit"] as const) {
    test(`opens a link on a plain click, with linkClick "${mode}"`, async () => {
      const view = open(`${TEXT}‸`, { linkClick: mode });
      view.setProps({ editable: () => false });
      await later(0);
      click(link(), 6);
      expect(opened).toEqual([URL_A]);
      // The key opens it too, as it always has.
      mouse("mousedown", link(), 6, { ctrlKey: true });
      expect(opened).toEqual([URL_A, URL_A]);
      mouse("mouseup", link(), 6, { ctrlKey: true });
      // A drag selects and opens nothing.
      mouse("mousedown", link(), 5);
      mouse("mousemove", view.dom, 20);
      mouse("mouseup", view.dom, 20);
      expect(opened).toEqual([URL_A, URL_A]);
    });
  }
});

describe("switching", () => {
  test("a running editor takes a new linkClick in a transaction's meta", () => {
    const view = open(`${TEXT}‸`);
    const set = (linkClick: LinkClick) => view.dispatch(view.state.tr.setMeta(quietmarkKey, { linkClick }));
    set("edit");
    expect(view.dom.classList.contains("qm-links-open")).toBe(false);
    expect(view.dom.classList.contains("qm-editor")).toBe(true);
    click(link(), 6);
    expect(opened).toEqual([]);
    select(view, caret(37));
    set("open");
    expect(view.dom.classList.contains("qm-links-open")).toBe(true);
    click(link(), 6);
    expect(opened).toEqual([URL_A]);
    checkEditor(editor!, "switched");
  });
});
