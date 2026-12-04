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
import { quietmark, quietmarkKey, selectionOf } from "../src/index.js";
import { docOf, posAt, schema, textOf } from "../src/schema.js";
import { freshenKey, nextPiece, pacing, type Stale } from "../src/stale.js";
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
 * An element's HTML with each class list in order. The view adds and takes
 * off classes on a line it keeps, so their order differs from a fresh one's.
 */
function html(element: Element | undefined): string | undefined {
  if (!element) return undefined;
  const copy = element.cloneNode(true) as Element;
  for (const each of [copy, ...copy.querySelectorAll("[class]")]) {
    const classes = each.getAttribute("class");
    if (classes !== null) each.setAttribute("class", classes.split(/\s+/).filter(Boolean).sort().join(" "));
  }
  return copy.outerHTML;
}

/**
 * Checks the stale lines are whole lines, in order, with their pieces on
 * them, and that every other line shows what a fresh editor shows.
 */
function checkFresh(editor: Editor, where: string): void {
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

  const fresh = makeEditor(textOf(doc), selectionOf(view.state), editor.options);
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
  });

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
  });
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
