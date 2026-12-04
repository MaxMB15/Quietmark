// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// Directives the app draws: each one drawn once, brought up to date only
// when what it reads changes, and let go once it leaves the text. Typing
// elsewhere never draws it again.

import { afterEach, describe, expect, test } from "vitest";
import { undo } from "prosemirror-history";
import { Document, type Form } from "quietmark";
import {
  defineDirective,
  type DirectiveContext,
  type DirectiveData,
  type DirectivePress,
  type DirectiveSpec,
  quietmarkKey,
  setMarkdown,
} from "../src/index.js";
import { checkEditor, type Editor, makeEditor, press, select, shown, textAndSelection, type } from "./editor.js";

let editor: Editor | undefined;
afterEach(() => {
  editor?.destroy();
  editor = undefined;
});

/** What the app's drawing heard, in order. */
type Heard = string[];

interface Made {
  spec: DirectiveSpec;
  heard: Heard;
  /** The data and context each drawing was last given, by its element. */
  last: Map<HTMLElement, { d: DirectiveData; ctx: DirectiveContext }>;
}

/** A directive that writes down everything it hears. */
function directive(
  name: string,
  forms: readonly Form[],
  { press, updates = true }: { press?: DirectivePress; updates?: boolean } = {},
): Made {
  const heard: Heard = [];
  const last = new Map<HTMLElement, { d: DirectiveData; ctx: DirectiveContext }>();
  const what = (d: DirectiveData) => d.content?.trim() ?? d.label?.text ?? d.name;
  const spec = defineDirective({
    name,
    forms,
    ...(press ? { press } : {}),
    render(d, ctx) {
      heard.push(`render ${what(d)}`);
      const dom = document.createElement(d.form === "text" ? "span" : "div");
      dom.className = `app-${name}`;
      dom.textContent = what(d);
      const button = document.createElement("button");
      button.textContent = "edit";
      button.addEventListener("click", () => ctx.editSource());
      dom.append(button);
      last.set(dom, { d, ctx });
      return dom;
    },
    ...(updates
      ? {
          update(dom: HTMLElement, d: DirectiveData, ctx: DirectiveContext) {
            heard.push(`update ${what(d)}${ctx.readonly ? " read-only" : ""}`);
            dom.firstChild!.textContent = what(d);
            last.set(dom, { d, ctx });
            return true;
          },
        }
      : {}),
    destroy(dom) {
      heard.push(`destroy ${dom.firstChild?.textContent ?? ""}`);
    },
  });
  return { spec, heard, last };
}

/** An editor at `marked`'s `‸` that draws `specs`, checked as it opens. */
function open(marked: string, specs: DirectiveSpec[]): Editor {
  const at = marked.indexOf("‸");
  const text = marked.replace("‸", "");
  editor = makeEditor(text, { from: at, to: at }, {}, { directives: specs });
  checkEditor(editor, "opened");
  return editor;
}

const all = (selector: string) => [...(editor?.view.dom.querySelectorAll<HTMLElement>(selector) ?? [])];

/** The one element `selector` finds, so a test can check it's the same one. */
const only = (selector: string) => {
  const found = all(selector);
  expect(found).toHaveLength(1);
  return found[0];
};

/** Puts the caret at the end of the text. */
const toEnd = () => {
  const { length } = textAndSelection(editor!.view).text;
  select(editor!.view, { from: length, to: length });
};

const mousedown = (target: Element | undefined) => {
  const event = new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 });
  target?.dispatchEvent(event);
  return event;
};

const registry = () => quietmarkKey.getState(editor!.view.state)!.context.registry;

// The core finds leaf and text directives only once it knows those forms.
const finds = (form: Form, text: string) => {
  const doc = new Document(text, { directives: [{ name: "x", forms: [form] }] });
  const found = doc.blocks().some((block) =>
    block.look.markers.some(
      (marker) =>
        (marker.glyph?.kind === "directive" && marker.glyph.directive.form === form) ||
        (marker.glyph?.kind === "block" &&
          marker.glyph.block.kind === "directive" &&
          marker.glyph.block.directive.form === form),
    ),
  );
  doc.free();
  return found;
};
const findsLeaf = finds("leaf", "::x\n\nafter");
const findsText = finds("text", "a :x b");
const readsLabels = (() => {
  const doc = new Document(":::x[a]\nb\n:::", { directives: [{ name: "x", forms: ["container"] }] });
  const [block] = doc.blocks();
  const glyph = block?.look.markers.find((marker) => marker.glyph?.kind === "block")?.glyph;
  doc.free();
  return glyph?.kind === "block" && glyph.block.kind === "directive" && !!glyph.block.directive.label;
})();

describe("a container directive", () => {
  const text = ":::box\nhello\n:::\n\nafter‸";

  test("draws once, and typing elsewhere never draws it again", () => {
    const made = directive("box", ["container"]);
    const { view } = open(text, [made.spec]);
    expect(shown(view)).toBe("⟦:::box⟧\n\nafter‸");
    const [drawn] = all(".app-box");
    expect(drawn?.closest(".qm-directive")?.getAttribute("data-form")).toBe("container");
    type(view, " and more");
    press(view, "Enter");
    type(view, "x");
    press(view, "Backspace");
    checkEditor(editor!, "typed after");
    // Lines before it move it, and it stays the same drawing.
    select(view, { from: 0, to: 0 });
    press(view, "Enter");
    press(view, "Enter");
    select(view, { from: 0, to: 0 });
    type(view, "intro");
    toEnd();
    checkEditor(editor!, "typed before");
    expect(textAndSelection(view).text).toBe("intro\n\n:::box\nhello\n:::\n\nafter and more\n");
    expect(only(".app-box")).toBe(drawn);
    expect(made.heard).toEqual(["render hello"]);
  });

  test("typing in the same block, past its lines, keeps the drawing", () => {
    const made = directive("box", ["container"]);
    const { view } = open(":::box\nhello\n:::\nafter‸", [made.spec]);
    const [drawn] = all(".app-box");
    expect(drawn).toBeDefined();
    type(view, "wards");
    checkEditor(editor!, "typed");
    expect(only(".app-box")).toBe(drawn);
    expect(made.heard).toEqual(["render hello"]);
  });

  test("shows its source with the caret in it, and comes back up to date", () => {
    const made = directive("box", ["container"]);
    const { view } = open(text, [made.spec]);
    const [drawn] = all(".app-box");
    // Into the body: the source shows, and the drawing is kept.
    select(view, { from: 12, to: 12 });
    checkEditor(editor!, "in the source");
    expect(all(".app-box")).toHaveLength(0);
    type(view, " there");
    checkEditor(editor!, "edited");
    toEnd();
    checkEditor(editor!, "out again");
    expect(only(".app-box")).toBe(drawn);
    expect(drawn?.firstChild?.textContent).toBe("hello there");
    expect(made.heard).toEqual(["render hello", "update hello there"]);
  });

  test("the caret passing through, with nothing changed, doesn't update it", () => {
    const made = directive("box", ["container"]);
    const { view } = open(text, [made.spec]);
    select(view, { from: 8, to: 8 });
    select(view, { from: 21, to: 21 });
    checkEditor(editor!, "back out");
    expect(made.heard).toEqual(["render hello"]);
    expect(registry().size).toBe(1);
  });

  test("an update that returns false draws it again, as does none at all", () => {
    for (const made of [directive("box", ["container"], { updates: false })]) {
      const { view } = open(text, [made.spec]);
      select(view, { from: 12, to: 12 });
      type(view, "!");
      select(view, { from: 22, to: 22 });
      checkEditor(editor!, "edited");
      expect(made.heard).toEqual(["render hello", "destroy hello", "render hello!"]);
      expect(all(".app-box").map((dom) => dom.firstChild?.textContent)).toEqual(["hello!"]);
      editor?.destroy();
      editor = undefined;
    }
    const heard: Heard = [];
    const spec = defineDirective({
      name: "box",
      forms: ["container"],
      render(d) {
        heard.push(`render ${d.content}`);
        return document.createElement("div");
      },
      update(_dom, d) {
        heard.push(`update ${d.content}`);
        return false;
      },
    });
    const { view } = open(text, [spec]);
    select(view, { from: 12, to: 12 });
    type(view, "!");
    select(view, { from: 22, to: 22 });
    expect(heard).toEqual(["render hello", "update hello!", "render hello!"]);
  });

  test("goes when it leaves the text, and only then", () => {
    const made = directive("box", ["container"]);
    const { view } = open(`${text.replace("‸", "")}\n\n:::box\nbye\n:::\n\nend‸`, [made.spec]);
    expect(all(".app-box").map((dom) => dom.firstChild?.textContent)).toEqual(["hello", "bye"]);
    expect(registry().size).toBe(2);
    // Deleting the first one's lines takes it, and leaves the other.
    select(view, { from: 0, to: 18 });
    press(view, "Backspace");
    checkEditor(editor!, "deleted");
    expect(textAndSelection(view).text).toBe("after\n\n:::box\nbye\n:::\n\nend");
    expect(made.heard).toEqual(["render hello", "render bye", "destroy hello"]);
    expect(registry().size).toBe(1);
    // Undo brings it back as a new one.
    expect(undo(view.state, view.dispatch)).toBe(true);
    toEnd();
    checkEditor(editor!, "undone");
    expect(made.heard).toEqual(["render hello", "render bye", "destroy hello", "render hello"]);
  });

  test("goes when the caret is in it as its lines are deleted", () => {
    const made = directive("box", ["container"]);
    const { view } = open(text, [made.spec]);
    select(view, { from: 8, to: 8 });
    expect(all(".app-box")).toHaveLength(0);
    select(view, { from: 0, to: 17 });
    press(view, "Backspace");
    checkEditor(editor!, "deleted");
    expect(made.heard).toEqual(["render hello", "destroy hello"]);
    expect(registry().size).toBe(0);
  });

  test("new text from the app draws everything anew", () => {
    const made = directive("box", ["container"]);
    const { view } = open(text, [made.spec]);
    setMarkdown(":::box\nnew\n:::\n\nend")(view.state, view.dispatch);
    checkEditor(editor!, "set");
    // The view places the new widget before it takes the old one away.
    expect(made.heard).toEqual(["render hello", "render new", "destroy hello"]);
  });

  test("closing the editor lets every drawing go", () => {
    const made = directive("box", ["container"]);
    open(text, [made.spec]);
    editor?.destroy();
    editor = undefined;
    expect(made.heard).toEqual(["render hello", "destroy hello"]);
  });

  test.skipIf(!readsLabels)("reads its label, attributes, body and source, counted from its start", () => {
    const made = directive("box", ["container"]);
    open(`before\n\n:::box[Title]{#one .two key="v"}\nline\n:::\n\nafter‸`, [made.spec]);
    const [{ d } = { d: undefined }] = [...made.last.values()];
    expect(d).toMatchObject({
      name: "box",
      form: "container",
      label: { text: "Title", range: { from: 7, to: 12 } },
      attributes: { id: "one", classes: ["two"], pairs: [["key", "v"]] },
      rawAttributes: '#one .two key="v"',
      source: ':::box[Title]{#one .two key="v"}\nline\n:::',
      content: "line",
    });
    expect(d?.range.from).toBe(0);
    expect(d?.source.slice(d.body!.from, d.body!.to)).toBe("line");
  });

  test("its data is the same shape when the core reads no label", () => {
    const made = directive("box", ["container"]);
    open(text, [made.spec]);
    const [{ d } = { d: undefined }] = [...made.last.values()];
    expect(d).toMatchObject({ name: "box", form: "container", source: ":::box\nhello\n:::", content: "hello" });
    expect(d?.range).toEqual({ from: 0, to: 16 });
    expect(d?.label).toBeNull();
    expect(d?.body && d.source.slice(d.body.from, d.body.to)).toBe("hello");
  });

  test("a form it doesn't draw stays source", () => {
    const made = directive("box", ["leaf"]);
    const { view } = open(text, [made.spec]);
    expect(shown(view)).toBe(":::box\nhello\n:::\n\nafter‸");
    expect(made.heard).toEqual([]);
  });
});

describe("a press on a directive", () => {
  const text = "intro\n\n:::box\nhello\n:::\n\nafter‸";
  const start = 7;

  test('"edit-source" puts the caret where the directive says', () => {
    const made = directive("box", ["container"]);
    const { view } = open(text, [made.spec]);
    const [drawn] = all(".app-box");
    const { d } = made.last.get(drawn!)!;
    expect(mousedown(drawn).defaultPrevented).toBe(true);
    checkEditor(editor!, "pressed");
    expect(textAndSelection(view).selection).toEqual({ from: start + d.caret, to: start + d.caret });
    expect(all(".app-box")).toHaveLength(0);
  });

  test("finds the caret from where the directive is now", () => {
    const made = directive("box", ["container"]);
    const { view } = open(text, [made.spec]);
    select(view, { from: 0, to: 0 });
    type(view, "more ");
    select(view, { from: 36, to: 36 });
    const [drawn] = all(".app-box");
    const { d } = made.last.get(drawn!)!;
    expect(only(".app-box")).toBe(drawn);
    mousedown(drawn);
    expect(textAndSelection(view).selection.from).toBe(start + 5 + d.caret);
  });

  test('"widget" leaves presses to it, and editSource still moves the caret in', () => {
    const made = directive("box", ["container"], { press: "widget" });
    const { view } = open(text, [made.spec]);
    const [drawn] = all(".app-box");
    const { d, ctx } = made.last.get(drawn!)!;
    expect(mousedown(drawn).defaultPrevented).toBe(false);
    expect(textAndSelection(view).selection).toEqual({ from: 30, to: 30 });
    expect(only(".app-box")).toBe(drawn);
    drawn?.querySelector("button")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    checkEditor(editor!, "edit source");
    expect(textAndSelection(view).selection).toEqual({ from: start + d.caret, to: start + d.caret });
    expect(ctx.readonly).toBe(false);
  });

  test("a read-only editor keeps the caret out, and the drawing hears of it", async () => {
    const made = directive("box", ["container"]);
    const { view } = open(text, [made.spec]);
    const [drawn] = all(".app-box");
    const { ctx } = made.last.get(drawn!)!;
    view.setProps({ editable: () => false });
    await Promise.resolve();
    expect(ctx.readonly).toBe(true);
    expect(made.heard).toEqual(["render hello", "update hello read-only"]);
    mousedown(drawn);
    ctx.editSource();
    expect(textAndSelection(view).selection).toEqual({ from: 30, to: 30 });
    view.setProps({ editable: () => true });
    await Promise.resolve();
    expect(ctx.readonly).toBe(false);
    expect(made.heard).toEqual(["render hello", "update hello read-only", "update hello"]);
  });

  test("a press with another button does nothing", () => {
    const made = directive("box", ["container"]);
    const { view } = open(text, [made.spec]);
    const [drawn] = all(".app-box");
    drawn?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 2 }));
    expect(textAndSelection(view).selection).toEqual({ from: 30, to: 30 });
  });
});

describe.skipIf(!findsLeaf)("a leaf directive", () => {
  test("draws in its line's place, and keeps its drawing", () => {
    const made = directive("embed", ["leaf"]);
    const { view } = open('::embed[Clip]{src="a.mp4"}\n\nafter‸', [made.spec]);
    expect(shown(view)).toBe("⟦::embed⟧\n\nafter‸");
    const [drawn] = all(".app-embed");
    expect(drawn?.closest(".qm-directive")?.getAttribute("data-form")).toBe("leaf");
    type(view, "!");
    checkEditor(editor!, "typed");
    expect(only(".app-embed")).toBe(drawn);
    const { d } = made.last.get(drawn!)!;
    expect(d.attributes.pairs).toEqual([["src", "a.mp4"]]);
    mousedown(drawn);
    expect(textAndSelection(view).selection.from).toBe(d.caret);
    expect(made.heard).toEqual(["render Clip"]);
  });
});

describe.skipIf(!findsText)("a text directive", () => {
  const text = "see :tip[a hint] here‸";

  test("draws in its sentence, and keeps its drawing while typing goes on", () => {
    const made = directive("tip", ["text"]);
    const { view } = open(text, [made.spec]);
    expect(shown(view)).toBe("see ⟦:tip⟧ here‸");
    const [drawn] = all(".app-tip");
    expect(drawn?.tagName).toBe("SPAN");
    expect(drawn?.closest(".qm-directive")?.getAttribute("data-form")).toBe("text");
    type(view, " and on");
    select(view, { from: 0, to: 0 });
    type(view, "So, ");
    select(view, { from: 33, to: 33 });
    checkEditor(editor!, "typed");
    expect(only(".app-tip")).toBe(drawn);
    expect(made.heard).toEqual(["render a hint"]);
  });

  test("shows its source with the caret in it, and comes back up to date", () => {
    const made = directive("tip", ["text"]);
    const { view } = open(text, [made.spec]);
    const [drawn] = all(".app-tip");
    const { d } = made.last.get(drawn!)!;
    mousedown(drawn);
    checkEditor(editor!, "pressed");
    expect(textAndSelection(view).selection.from).toBe(4 + d.caret);
    expect(all(".app-tip")).toHaveLength(0);
    select(view, { from: 15, to: 15 });
    type(view, "!");
    select(view, { from: 22, to: 22 });
    checkEditor(editor!, "edited");
    expect(only(".app-tip")).toBe(drawn);
    expect(made.heard).toEqual(["render a hint", "update a hint!"]);
  });

  test("goes when it's deleted", () => {
    const made = directive("tip", ["text"]);
    const { view } = open(text, [made.spec]);
    select(view, { from: 4, to: 16 });
    press(view, "Backspace");
    checkEditor(editor!, "deleted");
    expect(made.heard).toEqual(["render a hint", "destroy a hint"]);
  });
});

describe("the old shapes", () => {
  test("a directive block rule still draws through renderBlock", () => {
    const seen: string[] = [];
    const text = ":::box[Title]\nhello\n:::\n\nafter";
    editor = makeEditor(
      text,
      { from: text.length, to: text.length },
      { blocks: [{ directive: "box" }] },
      {
        renderBlock: (block) => {
          if (block.kind !== "directive") return null;
          seen.push(`${block.directive.name} ${block.name} ${block.directive.form}`);
          const dom = document.createElement("section");
          dom.className = "app-old";
          return dom;
        },
      },
    );
    checkEditor(editor, "opened");
    expect(all("section.app-old")).toHaveLength(1);
    expect(seen).toEqual(["box box container"]);
    expect(shown(editor.view)).toBe("⟦:::box⟧\n\nafter‸");
  });

  test("a spec takes over from a block rule of the same name", () => {
    const made = directive("box", ["container"]);
    const text = ":::box\nhello\n:::\n\nafter";
    editor = makeEditor(text, { from: text.length, to: text.length }, { blocks: [{ directive: "box" }] }, {
      directives: [made.spec],
    });
    checkEditor(editor, "opened");
    expect(all(".app-box")).toHaveLength(1);
    expect(made.heard).toEqual(["render hello"]);
  });
});
