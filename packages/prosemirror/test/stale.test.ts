// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// A long change draws the lines near it at once and leaves the rest stale,
// showing what they showed, for the plugin to draw a piece at a time. These
// tests lower how long a change must be, so a short note is long enough.
// While lines are stale, every line that isn't must show what a fresh
// editor shows; once all are drawn, the whole page must.

import { undo } from "prosemirror-history";
import { EditorState } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { Mark } from "@quietmark/core";
import {
  defineDirective,
  type DirectiveData,
  type DirectiveSpec,
  type QuietmarkOptions,
  quietmark,
  quietmarkKey,
  selectionOf,
} from "../src/index.js";
import { LaterBlock } from "../src/draw.js";
import { docOf, posAt, schema, textOf } from "../src/schema.js";
import { freshenKey, nextPiece, pacing, type Stale, staleAt } from "../src/stale.js";
import { checkEditor, type Editor, makeEditor, press, select, type } from "./editor.js";

const SECTION = `## Week notes

Planning went **well**, see the [tracker][t].[^q]

- [ ] Write the summary
- [x] Send the invites
  - with a screen

> [!NOTE]
> A quote, over
> two lines.

\`\`\`rust
fn main() {}
\`\`\`

$$
x^2
$$

| Name | Role |
| --- | --- |
| Ana | Lead |

---

[t]: https://example.com/tracker
[^q]: Open questions go here.

`;

const NOTE = SECTION.repeat(6);

let editor: Editor | undefined;
const kept = { ...pacing };
beforeEach(() => {
  pacing.threshold = 200;
  pacing.step = 160;
});
afterEach(() => {
  Object.assign(pacing, kept);
  editor?.destroy();
  editor = undefined;
});

function staleOf(view: EditorView): Stale {
  return quietmarkKey.getState(view.state)!.decorations.stale;
}

/** Draws one stale piece, as the plugin does once the typing rests. Whether there was one. */
function drawPiece(view: EditorView): boolean {
  const drawn = quietmarkKey.getState(view.state)!;
  const { stale } = drawn.decorations;
  if (stale.spans.length === 0) return false;
  const piece = nextPiece(view.state.doc, drawn.blocks, stale, view.state.selection.head);
  view.dispatch(view.state.tr.setMeta(freshenKey, piece));
  expect(staleOf(view), "a piece draws something").not.toBe(stale);
  return true;
}

function drawAll(view: EditorView): number {
  let pieces = 0;
  while (drawPiece(view)) pieces++;
  return pieces;
}

const lines = (view: EditorView) => [...view.dom.children].filter((each) => each.nodeName === "P");

/**
 * An element's HTML with each class list, and each element's attributes, in
 * order. The view adds and takes off classes and attributes on a line it
 * keeps, so their order differs from a fresh one's.
 */
function html(element: Element | undefined): string | undefined {
  if (!element) return undefined;
  const copy = element.cloneNode(true) as Element;
  for (const each of [copy, ...copy.querySelectorAll("*")]) {
    const classes = each.getAttribute("class");
    if (classes !== null) each.setAttribute("class", classes.split(/\s+/).filter(Boolean).sort().join(" "));
    const attributes = [...each.attributes].map(({ name, value }) => [name, value] as const).sort();
    for (const [name] of attributes) each.removeAttribute(name);
    for (const [name, value] of attributes) each.setAttribute(name, value);
  }
  return copy.outerHTML;
}

/**
 * Checks the stale lines are whole lines, in order, with their pieces on
 * them, and that every other line shows what a fresh editor shows, one
 * made with `extra` too.
 */
function checkFresh(editor: Editor, where: string, extra: Omit<QuietmarkOptions, "options"> = {}): void {
  const { view } = editor;
  const { doc } = view.state;
  const { spans, pieces } = staleOf(view);
  const starts = new Set<number>();
  doc.forEach((_, offset) => starts.add(offset));
  starts.add(doc.content.size);
  let last = -1;
  for (const span of spans) {
    expect(span.from > last && span.to > span.from, `${where}: spans in order`).toBe(true);
    expect(starts.has(span.from) && starts.has(span.to), `${where}: spans hold whole lines`).toBe(true);
    last = span.to;
  }
  last = -1;
  for (const piece of pieces) {
    expect(piece.from >= last && piece.to > piece.from, `${where}: pieces in order`).toBe(true);
    expect(
      spans.some((span) => span.from <= piece.from && piece.to <= span.to),
      `${where}: a piece lies on stale lines`,
    ).toBe(true);
    last = piece.to;
  }

  const fresh = makeEditor(textOf(doc), selectionOf(view.state), editor.options, extra);
  try {
    const mine = lines(view);
    const theirs = lines(fresh.view);
    expect(mine.length, `${where}: lines`).toBe(theirs.length);
    let index = 0;
    doc.forEach((line, offset) => {
      const stale = spans.some((span) => span.from < offset + line.nodeSize && span.to > offset);
      if (!stale) expect(html(mine[index]), `${where}: line ${index}`).toBe(html(theirs[index]));
      index++;
    });
    if (spans.length === 0) expect(html(view.dom), `${where}: the page`).toBe(html(fresh.view.dom));
  } finally {
    fresh.destroy();
  }
}

/** The offset where the line holding `text`'s `nth` match starts. */
function lineWith(text: string, match: string, nth = 0): number {
  let at = -1;
  for (let count = 0; count <= nth; count++) at = text.indexOf(match, at + 1);
  return text.lastIndexOf("\n", at) + 1;
}

// Tests that check every line after each of many edits, which take a few
// seconds each on a busy machine, more than the default timeout.
const SLOW = 30_000;

describe("a long change draws the rest a piece at a time", () => {
  test("a fence opened near the top leaves the lines below stale, as they were", () => {
    editor = makeEditor(NOTE, { from: 0, to: 0 });
    const { view } = editor;
    // A line far below, before and after a line is put in above it.
    const far = NOTE.slice(0, lineWith(NOTE, "Planning", 4)).split("\n").length - 1;
    const farLine = () => lines(view)[far + 1];
    const before = lines(view)[far]?.outerHTML;
    select(view, { from: lineWith(NOTE, "Planning"), to: lineWith(NOTE, "Planning") });
    type(view, "~~~\n");
    expect(staleOf(view).spans.length, "lines are left to draw").toBeGreaterThan(0);
    checkFresh(editor, "opened");
    // A line far below still shows its old drawing.
    expect(farLine()?.outerHTML).toBe(before);
    const pieces = drawAll(view);
    expect(pieces).toBeGreaterThan(5);
    checkEditor(editor, "drawn");
    checkFresh(editor, "drawn");
    expect(farLine()?.classList.contains("qm-code-line")).toBe(true);

    // Taking the fence off again gives the blocks back, a piece at a time.
    press(view, "Backspace");
    press(view, "Backspace");
    press(view, "Backspace");
    press(view, "Backspace");
    expect(textOf(view.state.doc)).toBe(NOTE);
    expect(staleOf(view).spans.length).toBeGreaterThan(0);
    checkFresh(editor, "closed");
    drawAll(view);
    checkEditor(editor, "closed and drawn");
    checkFresh(editor, "closed and drawn");
  });

  test("a short change leaves nothing stale", () => {
    editor = makeEditor(NOTE, { from: 3, to: 3 });
    type(editor.view, "abc");
    press(editor.view, "Enter");
    expect(staleOf(editor.view).spans).toHaveLength(0);
    checkEditor(editor, "typed");
  });

  test("the caret's lines draw as soon as it's on them", () => {
    editor = makeEditor(NOTE, { from: 0, to: 0 });
    const { view } = editor;
    // A tilde fence, which the note's own backtick fences can't close.
    type(view, "~~~\n");
    const far = lineWith(NOTE, "Ana | Lead", 3) + 4;
    const at = posAt(view.state.doc, far);
    expect(staleOf(view).spans.some((span) => span.from <= at && at < span.to)).toBe(true);
    select(view, { from: far, to: far });
    expect(staleOf(view).spans.some((span) => span.from <= at && at < span.to)).toBe(false);
    checkFresh(editor, "moved");
  });

  test("edits between pieces, and undo, keep what's shown right", () => {
    editor = makeEditor(NOTE, { from: 0, to: 0 });
    const { view } = editor;
    const top = lineWith(NOTE, "Planning");
    const steps: Array<() => void> = [
      () => select(view, { from: top, to: top }),
      () => type(view, "```\n"),
      () => drawPiece(view),
      () => {
        const at = lineWith(textOf(view.state.doc), "Ana", 2);
        select(view, { from: at, to: at });
      },
      () => type(view, "x"),
      () => drawPiece(view),
      () => press(view, "Enter"),
      () => select(view, { from: top, to: top + 4 }),
      () => press(view, "Backspace"),
      () => drawPiece(view),
      () => type(view, "~~~"),
      () => select(view, { from: 10, to: lineWith(textOf(view.state.doc), "Week", 3) }),
      () => press(view, "Backspace"),
      () => undo(view.state, view.dispatch),
      () => undo(view.state, view.dispatch),
      () => drawPiece(view),
      () => undo(view.state, view.dispatch),
      () => select(view, { from: 0, to: 0 }),
    ];
    for (const [index, step] of steps.entries()) {
      step();
      checkFresh(editor, `step ${index}`);
    }
    drawAll(view);
    checkEditor(editor, "drawn");
    checkFresh(editor, "drawn");
  }, SLOW);

  test("new options draw everything at once", () => {
    editor = makeEditor(NOTE, { from: 0, to: 0 });
    const { view } = editor;
    type(view, "```\n");
    expect(staleOf(view).spans.length).toBeGreaterThan(0);
    view.dispatch(view.state.tr.setMeta(quietmarkKey, { options: {} }));
    expect(staleOf(view).spans).toHaveLength(0);
    checkFresh(editor, "options");
  });
});

/** A directive drawn by the app, writing down what it hears in `heard`. */
function tag(heard: string[] = []): DirectiveSpec {
  const label = (d: DirectiveData) => d.label?.text ?? "";
  return defineDirective({
    name: "tag",
    forms: ["leaf", "text"],
    render(d) {
      heard.push(`render ${label(d)}`);
      const dom = document.createElement(d.form === "text" ? "span" : "div");
      dom.className = "app-tag";
      dom.textContent = label(d);
      return dom;
    },
    update(dom, d) {
      heard.push(`update ${label(d)}`);
      dom.textContent = label(d);
      return true;
    },
    destroy(dom) {
      heard.push(`destroy ${dom.textContent ?? ""}`);
    },
  });
}

describe("directives and marks on lines drawn later", () => {
  // Any editor drawing the tag draws it the same; this one's own drawings
  // go unheard.
  const tags = { directives: [tag()] };
  const widgets = (view: EditorView) => [...view.dom.querySelectorAll(".app-tag")];
  const staleOn = (view: EditorView, offset: number) => staleAt(staleOf(view), posAt(view.state.doc, offset));

  test("a directive far below a fence keeps its widget until a piece draws its line", () => {
    const at = lineWith(NOTE, "## Week", 4);
    const text = `${NOTE.slice(0, at)}::tag[far]\n\n${NOTE.slice(at)}`;
    const heard: string[] = [];
    editor = makeEditor(text, { from: 0, to: 0 }, {}, { directives: [tag(heard)] });
    const { view } = editor;
    expect(heard).toEqual(["render far"]);
    const [first] = widgets(view);
    const top = lineWith(text, "Planning");

    // A short change near the top leaves it as it is.
    select(view, { from: top, to: top });
    type(view, "x");
    expect(heard).toEqual(["render far"]);
    expect(widgets(view)).toEqual([first]);

    // A fence opened near the top takes it into the code. Its line is
    // stale, so it shows its widget until a piece draws the line as code.
    select(view, { from: top, to: top });
    type(view, "~~~\n");
    expect(staleOn(view, at + 6), "its line is stale").toBe(true);
    expect(heard).toEqual(["render far"]);
    expect(widgets(view)).toEqual([first]);
    checkFresh(editor, "opened", tags);
    drawAll(view);
    expect(heard).toEqual(["render far", "destroy far"]);
    expect(widgets(view)).toHaveLength(0);
    checkEditor(editor, "opened and drawn");
    checkFresh(editor, "opened and drawn", tags);

    // Taking the fence off gives it back, drawn once when its line is.
    for (let count = 0; count < 4; count++) press(view, "Backspace");
    expect(staleOn(view, at + 7), "its line is stale").toBe(true);
    expect(widgets(view)).toHaveLength(0);
    checkFresh(editor, "closed", tags);
    drawAll(view);
    expect(heard).toEqual(["render far", "destroy far", "render far"]);
    expect(widgets(view)).toHaveLength(1);
    checkEditor(editor, "closed and drawn");
    checkFresh(editor, "closed and drawn", tags);

    // Opened and closed again before any piece is drawn, it left the text
    // and came back: the old widget goes and a new one is drawn, once each,
    // as when every line draws at once.
    select(view, { from: top, to: top });
    type(view, "~~~\n");
    for (let count = 0; count < 4; count++) press(view, "Backspace");
    checkFresh(editor, "opened and closed", tags);
    drawAll(view);
    expect(heard.slice(3).sort()).toEqual(["destroy far", "render far"]);
    expect(widgets(view)).toHaveLength(1);
    checkEditor(editor, "opened, closed and drawn");
    checkFresh(editor, "opened, closed and drawn", tags);
  });

  test("a stale line in a block read again keeps its directive's widget, and brings it up to date once", () => {
    const body = Array.from({ length: 12 }, (_, line) => `Line ${line} of a paragraph that runs on`).join("\n");
    const text = `Intro\n\n:tag[deep] opens it\n${body}\n\nAfter\n`;
    const heard: string[] = [];
    editor = makeEditor(text, { from: 0, to: 0 }, {}, { directives: [tag(heard)] });
    const { view } = editor;
    expect(heard).toEqual(["render deep"]);
    const [first] = widgets(view);
    const paragraph = () => quietmarkKey.getState(view.state)!.blocks[1];

    // A character put at the paragraph's end, away from the caret, reads
    // the whole paragraph again: a long change. The lines near it draw, and
    // the directive's line is left stale, showing its old widget.
    const end = text.indexOf("\n\nAfter");
    view.dispatch(view.state.tr.insertText("!", posAt(view.state.doc, end)));
    expect(paragraph()).toBeInstanceOf(LaterBlock);
    const tagAt = text.indexOf(":tag");
    expect(staleOn(view, tagAt), "its line is stale").toBe(true);
    checkFresh(editor, "typed", tags);
    drawAll(view);
    expect(heard, "the same widget, not drawn again").toEqual(["render deep"]);
    expect(widgets(view)).toEqual([first]);
    checkEditor(editor, "typed and drawn");
    checkFresh(editor, "typed and drawn", tags);

    // What it reads changes: the same widget hears of it once.
    const label = text.indexOf("deep") + 4;
    view.dispatch(view.state.tr.insertText("er", posAt(view.state.doc, label)));
    expect(paragraph()).toBeInstanceOf(LaterBlock);
    drawAll(view);
    expect(heard).toEqual(["render deep", "update deeper"]);
    expect(widgets(view)).toEqual([first]);
    checkEditor(editor, "changed and drawn");
    checkFresh(editor, "changed and drawn", tags);

    // Taken out of the text, it goes once.
    const doc = view.state.doc;
    view.dispatch(view.state.tr.delete(posAt(doc, tagAt), posAt(doc, tagAt + ":tag[deeper]".length)));
    drawAll(view);
    expect(heard).toEqual(["render deep", "update deeper", "destroy deeper"]);
    expect(widgets(view)).toHaveLength(0);
    checkEditor(editor, "removed and drawn");
  });

  test("a block only a piece draws keeps its directive's widget", () => {
    const body = Array.from({ length: 8 }, (_, line) => `Line ${line} of a paragraph that runs on`).join("\n");
    const text = `[d]: https://example.com/doc\n\n${NOTE}See [the doc][d] and :tag[deep]\n${body}\n`;
    const heard: string[] = [];
    editor = makeEditor(text, { from: 0, to: 0 }, {}, { directives: [tag(heard)] });
    const { view } = editor;
    expect(heard).toEqual(["render deep"]);
    const [first] = widgets(view);
    const last = () => quietmarkKey.getState(view.state)!.blocks.at(-1);

    // The definition at the top takes another label, so the link far below
    // reads differently: a long change, which the core reads again in the
    // paragraph. Nothing near the change is in it, so it isn't drawn yet.
    const doc = view.state.doc;
    view.dispatch(view.state.tr.insertText("e", posAt(doc, 1), posAt(doc, 2)));
    const later = last();
    expect(later).toBeInstanceOf(LaterBlock);
    expect((later as LaterBlock).drawn, "not drawn yet").toBe(false);
    expect(staleOn(view, text.indexOf(":tag")), "its line is stale").toBe(true);
    expect(heard).toEqual(["render deep"]);
    checkFresh(editor, "changed", tags);
    drawAll(view);
    expect((later as LaterBlock).drawn, "drawn by a piece").toBe(true);
    expect(heard, "the same widget, not drawn again").toEqual(["render deep"]);
    expect(widgets(view)).toEqual([first]);
    checkEditor(editor, "changed and drawn");
    checkFresh(editor, "changed and drawn", tags);
  });

  test("marks on stale lines keep their look, and new ones show at once", () => {
    const styles = { pill: { background: "rgb(230, 230, 255)", radius: 6 } };
    const near = (word: string) => NOTE.indexOf(word, lineWith(NOTE, "## Week", 4));
    const markOn = (id: string, word: string): Mark => ({
      id,
      kind: "pill",
      range: { from: near(word), to: near(word) + word.length },
    });
    editor = makeEditor(NOTE, { from: 0, to: 0 }, {}, { marks: [markOn("sum", "summary")], markStyles: styles });
    const { view } = editor;
    const extra = () => ({ markStyles: styles, marks: [...quietmarkKey.getState(view.state)!.marks] });
    const shownMark = (id: string) => view.dom.querySelector<HTMLElement>(`[data-mark="${id}"]`);
    const style = shownMark("sum")?.getAttribute("style");
    expect(style).toContain("background-color");

    // A fence opened near the top leaves the mark's line stale, showing it
    // as it was, where the mark now is.
    const top = lineWith(NOTE, "Planning");
    select(view, { from: top, to: top });
    type(view, "~~~\n");
    const [sum] = quietmarkKey.getState(view.state)!.marks;
    expect(sum?.range.from).toBe(near("summary") + 4);
    expect(staleOn(view, sum!.range.from), "its line is stale").toBe(true);
    expect(shownMark("sum")?.getAttribute("style")).toBe(style);
    expect(shownMark("sum")?.textContent).toBe("summary");
    checkEditor(editor, "opened");
    checkFresh(editor, "opened", extra());

    // A mark set on another stale line shows at once, styled; the lines
    // around it stay stale.
    const invites: Mark = { id: "inv", kind: "pill", range: { from: near("invites") + 4, to: near("invites") + 11 } };
    view.dispatch(view.state.tr.setMeta(quietmarkKey, { marks: [sum!, invites] }));
    expect(shownMark("inv")?.getAttribute("style")).toBe(style);
    expect(shownMark("inv")?.textContent).toBe("invites");
    expect(staleOf(view).spans.length, "lines are still left to draw").toBeGreaterThan(0);
    checkEditor(editor, "marked");
    checkFresh(editor, "marked", extra());

    // One taken away goes at once.
    view.dispatch(view.state.tr.setMeta(quietmarkKey, { marks: [invites] }));
    expect(shownMark("sum")).toBeNull();
    checkEditor(editor, "unmarked");
    checkFresh(editor, "unmarked", extra());

    drawAll(view);
    expect(shownMark("inv")?.getAttribute("style")).toBe(style);
    checkEditor(editor, "drawn");
    checkFresh(editor, "drawn", extra());
  });
});

/** A small generator of numbers from a seed, so a failure can be run again. */
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = state;
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

describe("fences toggled at random, drawn at any pace", () => {
  const seeds = Array.from({ length: 24 }, (_, index) => index + 1);
  test.each(seeds)("seed %i", (seed) => {
    const next = random(seed);
    const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)] as T;
    editor = makeEditor(NOTE, { from: 0, to: 0 });
    const { view } = editor;
    const lineStart = () => {
      const text = textOf(view.state.doc);
      const starts = [0];
      for (let index = 0; index < text.length; index++) if (text[index] === "\n") starts.push(index + 1);
      return pick(starts);
    };
    const offset = () => Math.floor(next() * (textOf(view.state.doc).length + 1));
    const actions: Array<() => string> = [
      () => {
        const at = lineStart();
        select(view, { from: at, to: at });
        const fence = pick(["```", "~~~", "```js", "$$"]);
        type(view, next() < 0.5 ? `${fence}\n` : fence);
        return `fence at ${at}`;
      },
      () => {
        const from = offset();
        const to = Math.min(textOf(view.state.doc).length, from + 1 + Math.floor(next() * 6));
        select(view, { from, to });
        press(view, "Backspace");
        return `delete ${from}-${to}`;
      },
      () => {
        const at = offset();
        select(view, { from: at, to: at });
        type(view, pick(["a", " ", "~", "`", "#", "> ", "- "]));
        return `type at ${at}`;
      },
      () => {
        const at = offset();
        select(view, { from: at, to: at });
        press(view, "Enter");
        return `enter at ${at}`;
      },
      () => {
        undo(view.state, view.dispatch);
        return "undo";
      },
      () => {
        drawPiece(view);
        return "piece";
      },
      () => {
        drawPiece(view);
        drawPiece(view);
        drawPiece(view);
        return "pieces";
      },
      () => {
        drawAll(view);
        return "all";
      },
    ];
    const done: string[] = [];
    for (let step = 0; step < 30; step++) {
      done.push(pick(actions)());
      checkFresh(editor, `seed ${seed}: ${done.join(", ")}`);
    }
    drawAll(view);
    checkEditor(editor, `seed ${seed} drawn`);
    checkFresh(editor, `seed ${seed} drawn`);
  }, SLOW);
});

describe("the plugin draws on its own", () => {
  test("stale lines draw once the typing rests", async () => {
    editor = makeEditor(NOTE, { from: 0, to: 0 });
    const { view } = editor;
    type(view, "```\n");
    expect(staleOf(view).spans.length).toBeGreaterThan(0);
    const until = Date.now() + 5000;
    while (staleOf(view).spans.length > 0 && Date.now() < until) await new Promise((done) => setTimeout(done, 20));
    expect(staleOf(view).spans).toHaveLength(0);
    checkEditor(editor, "rested");
    checkFresh(editor, "rested");
  });

  test("an app that drops the plugin's transactions doesn't keep it busy", async () => {
    const doc = docOf(NOTE);
    const place = document.createElement("div");
    document.body.append(place);
    let asked = 0;
    const view: EditorView = new EditorView(place, {
      state: EditorState.create({ schema, doc, plugins: [quietmark()] }),
      dispatchTransaction: (tr) => {
        if (tr.getMeta(freshenKey)) asked++;
        else view.updateState(view.state.apply(tr));
      },
    });
    try {
      view.dispatch(view.state.tr.insertText("```\n", 1));
      expect(staleOf(view).spans.length).toBeGreaterThan(0);
      await new Promise((done) => setTimeout(done, 400));
      expect(asked).toBeGreaterThan(0);
      const once = asked;
      await new Promise((done) => setTimeout(done, 200));
      expect(asked).toBe(once);
    } finally {
      view.destroy();
      place.remove();
    }
  });
});
