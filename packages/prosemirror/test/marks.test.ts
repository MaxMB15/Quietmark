// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// Marks: ranges of text the app names, such as a pill for a person. The
// caret never stops inside one, an arrow steps over it, Backspace and Delete
// take it whole, and an edit inside one takes it away as one undo step. Undo
// brings a mark back with its text, and redo takes it again. The app hears
// each edit once, and never hears its own changes.

import { afterEach, describe, expect, test } from "vitest";
import { closeHistory, redo, undo } from "prosemirror-history";
import { TextSelection } from "prosemirror-state";
import { Step } from "prosemirror-transform";
import type { Mark, Range } from "@quietmark/core";
import {
  insertMark,
  insertText,
  MarksStep,
  pressKey,
  type QuietmarkChange,
  type QuietmarkOptions,
  quietmarkKey,
  setMarkdown,
  setMarks,
} from "../src/index.js";
import { posAt, schema } from "../src/schema.js";
import { checkEditor, type Editor, makeEditor, press, select, textAndSelection, type } from "./editor.js";

let editor: Editor | undefined;
afterEach(() => {
  editor?.destroy();
  editor = undefined;
});

const pill = (id: string, from: number, to: number): Mark => ({ id, kind: "pill", range: { from, to } });

/** Everything the app heard, in order. */
let heard: string[] = [];
let changes: QuietmarkChange[] = [];

/** An editor holding `text` with the caret at `at`, and `marks` on it. */
function open(text: string, at: number, marks: Mark[], extra: Omit<QuietmarkOptions, "options"> = {}): Editor {
  heard = [];
  changes = [];
  editor = makeEditor(text, { from: at, to: at }, {}, {
    marks,
    markStyles: { pill: { background: "rgb(230, 230, 255)", foreground: "rgb(20, 20, 90)", radius: 6 } },
    onChange: (change) => {
      heard.push(`change ${JSON.stringify(change.text)}`);
      changes.push(change);
    },
    onSelectionChange: (selection) => heard.push(`selection ${selection.from}-${selection.to}`),
    ...extra,
  });
  checkEditor(editor, "opened");
  return editor;
}

const marksOf = (): readonly Mark[] => quietmarkKey.getState(editor!.view.state)!.marks;
const all = (selector: string) => [...(editor?.view.dom.querySelectorAll<HTMLElement>(selector) ?? [])];
const at = (from: number, to = from): ReturnType<typeof textAndSelection> => ({
  text: textAndSelection(editor!.view).text,
  selection: { from, to },
});

// "Hello Ada, bye" with Ada marked.
const TEXT = "Hello Ada, bye";
const ADA = pill("ada", 6, 9);

describe("drawing", () => {
  test("a mark is drawn with its kind's style", () => {
    open(TEXT, 14, [ADA]);
    const [dom] = all(".qm-mark");
    expect(all(".qm-mark")).toHaveLength(1);
    expect(dom?.textContent).toBe("Ada");
    expect(dom?.classList.contains("qm-mark-pill")).toBe(true);
    expect(dom?.dataset.mark).toBe("ada");
    expect(dom?.dataset.markKind).toBe("pill");
    expect(dom?.style.backgroundColor).toBe("rgb(230, 230, 255)");
    expect(dom?.style.color).toBe("rgb(20, 20, 90)");
    expect(dom?.style.borderRadius).toBe("6px");
  });

  test("a kind with no style still draws, by its class", () => {
    open(TEXT, 14, [{ id: "x", kind: "tag name", range: { from: 0, to: 5 } }]);
    const [dom] = all(".qm-mark");
    expect(dom?.className).toContain("qm-mark-tag_name");
    expect(dom?.getAttribute("style")).toBeNull();
  });

  test("a mark across lines and markup draws on each part", () => {
    open("**Hello**\nAda bye", 17, [pill("both", 2, 13)]);
    expect(all(".qm-mark").map((dom) => dom.textContent).join("|")).toBe("Hello**|Ada");
  });

  test("marks move with the text before them", () => {
    const { view } = open(TEXT, 0, [ADA]);
    type(view, "Oh, ");
    checkEditor(editor!, "typed");
    expect(marksOf()).toEqual([pill("ada", 10, 13)]);
    expect(all(".qm-mark")[0]?.textContent).toBe("Ada");
  });

  test("typing just past a mark, or just before it, doesn't grow it", () => {
    const { view } = open(TEXT, 9, [ADA]);
    type(view, "!");
    select(view, { from: 6, to: 6 });
    type(view, "@");
    checkEditor(editor!, "typed");
    expect(textAndSelection(view).text).toBe("Hello @Ada!, bye");
    expect(marksOf()).toEqual([pill("ada", 7, 10)]);
  });
});

describe("the caret", () => {
  test("never stops inside a mark: it goes to the nearer end, the far one on a tie", () => {
    const { view } = open("Hello Adam, bye", 15, [pill("adam", 6, 10)]);
    select(view, { from: 7, to: 7 });
    expect(textAndSelection(view)).toEqual(at(6));
    select(view, { from: 9, to: 9 });
    expect(textAndSelection(view)).toEqual(at(10));
    select(view, { from: 8, to: 8 });
    expect(textAndSelection(view)).toEqual(at(10));
  });

  test("a selection's ends each leave the mark, keeping its direction", () => {
    const { view } = open(TEXT, 14, [ADA]);
    select(view, { from: 2, to: 8 });
    expect(textAndSelection(view)).toEqual(at(2, 9));
    const { doc } = view.state;
    view.dispatch(view.state.tr.setSelection(TextSelection.create(doc, posAt(doc, 12), posAt(doc, 7))));
    const { anchor, head } = view.state.selection;
    expect([anchor, head]).toEqual([posAt(view.state.doc, 12), posAt(view.state.doc, 6)]);
  });

  test("Left and Right step over a mark", () => {
    const { view } = open(TEXT, 9, [ADA]);
    press(view, "Left");
    expect(textAndSelection(view)).toEqual(at(6));
    press(view, "Left");
    expect(textAndSelection(view)).toEqual(at(5));
    press(view, "Right");
    press(view, "Right");
    expect(textAndSelection(view)).toEqual(at(9));
    press(view, "Right");
    expect(textAndSelection(view)).toEqual(at(10));
  });

  test("Shift with an arrow takes a mark into the selection whole", () => {
    const { view } = open(TEXT, 9, [ADA]);
    press(view, "Left", true);
    expect(view.state.selection.anchor).toBe(posAt(view.state.doc, 9));
    expect(view.state.selection.head).toBe(posAt(view.state.doc, 6));
    press(view, "Left", true);
    expect(textAndSelection(view)).toEqual(at(5, 9));
    select(view, { from: 5, to: 5 });
    press(view, "Right", true);
    press(view, "Right", true);
    expect(textAndSelection(view)).toEqual(at(5, 9));
  });
});

describe("deleting", () => {
  test("Backspace just past a mark takes it whole", () => {
    const { view } = open(TEXT, 9, [ADA]);
    press(view, "Backspace");
    checkEditor(editor!, "deleted");
    expect(textAndSelection(view)).toEqual({ text: "Hello , bye", selection: { from: 6, to: 6 } });
    expect(marksOf()).toEqual([]);
    expect(changes).toEqual([{ text: "Hello , bye", marks: [] }]);
  });

  test("Delete just before a mark takes it whole", () => {
    const { view } = open(TEXT, 6, [ADA]);
    press(view, "Delete");
    checkEditor(editor!, "deleted");
    expect(textAndSelection(view)).toEqual({ text: "Hello , bye", selection: { from: 6, to: 6 } });
    expect(marksOf()).toEqual([]);
  });

  test("Backspace and Delete elsewhere take a character", () => {
    const { view } = open(TEXT, 14, [ADA]);
    press(view, "Backspace");
    select(view, { from: 0, to: 0 });
    press(view, "Delete");
    checkEditor(editor!, "deleted");
    expect(textAndSelection(view).text).toBe("ello Ada, by");
    expect(marksOf()).toEqual([pill("ada", 5, 8)]);
  });

  test("a selection over a mark takes it with the rest", () => {
    const { view } = open(TEXT, 14, [ADA, pill("bye", 11, 14)]);
    select(view, { from: 4, to: 10 });
    press(view, "Backspace");
    checkEditor(editor!, "deleted");
    expect(textAndSelection(view).text).toBe("Hell bye");
    expect(marksOf()).toEqual([pill("bye", 5, 8)]);
  });

  test("an edit inside a mark takes the mark away, as one undo step", () => {
    const { view } = open(TEXT, 14, [ADA]);
    // As an input method or a drop might, past the selection.
    view.dispatch(view.state.tr.insertText("X", posAt(view.state.doc, 7)));
    checkEditor(editor!, "edited inside");
    expect(textAndSelection(view).text).toBe("Hello X, bye");
    expect(marksOf()).toEqual([]);
    expect(changes).toEqual([{ text: "Hello X, bye", marks: [] }]);
    expect(undo(view.state, view.dispatch)).toBe(true);
    checkEditor(editor!, "undone");
    expect(textAndSelection(view).text).toBe(TEXT);
    expect(marksOf()).toEqual([ADA]);
    expect(redo(view.state, view.dispatch)).toBe(true);
    checkEditor(editor!, "redone");
    expect(textAndSelection(view).text).toBe("Hello X, bye");
    expect(marksOf()).toEqual([]);
  });

  test("typing over a selection that reaches into a mark takes the mark", () => {
    const { view } = open(TEXT, 14, [ADA]);
    // The selection snaps out of the mark, so it holds all of it.
    select(view, { from: 3, to: 7 });
    expect(textAndSelection(view).selection).toEqual({ from: 3, to: 6 });
    view.dispatch(view.state.tr.insertText("p", posAt(view.state.doc, 3), posAt(view.state.doc, 8)));
    checkEditor(editor!, "typed over");
    expect(textAndSelection(view).text).toBe("Help, bye");
    expect(marksOf()).toEqual([]);
  });
});

describe("the app's commands", () => {
  test("insertMark types a mark over the selection, and the caret goes past it", () => {
    const { view } = open("Hi @ad", 6, []);
    select(view, { from: 3, to: 6 });
    heard = [];
    expect(insertMark({ id: "ada", kind: "pill", text: "Ada" })(view.state, view.dispatch)).toBe(true);
    checkEditor(editor!, "inserted");
    expect(textAndSelection(view)).toEqual({ text: "Hi Ada", selection: { from: 6, to: 6 } });
    expect(marksOf()).toEqual([pill("ada", 3, 6)]);
    expect(heard).toEqual(['change "Hi Ada"', "selection 6-6"]);
    expect(changes.at(-1)?.marks).toEqual([pill("ada", 3, 6)]);
    // One undo step takes it back.
    expect(undo(view.state, view.dispatch)).toBe(true);
    expect(textAndSelection(view).text).toBe("Hi @ad");
    expect(marksOf()).toEqual([]);
  });

  test("insertMark next to a mark keeps both", () => {
    const { view } = open(TEXT, 9, [ADA]);
    insertMark({ id: "bob", kind: "pill", text: "Bob" })(view.state, view.dispatch);
    checkEditor(editor!, "inserted");
    expect(textAndSelection(view).text).toBe("Hello AdaBob, bye");
    expect(marksOf()).toEqual([ADA, pill("bob", 9, 12)]);
  });

  test("insertMark reads again only the line it lands in", () => {
    const lines = Array.from({ length: 40 }, (_, index) => `Line ${index} with **bold** text`);
    const text = lines.join("\n\n");
    const where = text.indexOf("Line 20") + 4;
    const { view } = open(text, where, [pill("first", 0, 4)]);
    const before = quietmarkKey.getState(view.state)!.blocks;
    insertMark({ id: "ada", kind: "pill", text: "Ada" })(view.state, view.dispatch);
    checkEditor(editor!, "inserted");
    expect(marksOf()).toEqual([pill("first", 0, 4), pill("ada", where, where + 3)]);
    const after = quietmarkKey.getState(view.state)!.blocks;
    expect(after).toHaveLength(before.length);
    // The blocks before it keep their drawing, and the ones after it move along.
    const changed = after.flatMap((block, index) => (block === before[index] ? [] : [index]));
    const moved = changed.filter((index) => after[index]!.from !== before[index]!.from);
    const redrawn = changed.filter((index) => !moved.includes(index));
    expect(redrawn).toHaveLength(1);
    expect(changed.every((index) => index >= redrawn[0]!)).toBe(true);
    expect(all(".qm-mark").map((dom) => dom.textContent)).toEqual(["Line", "Ada"]);
  });

  test("setMarks reads again only the lines whose marks change", () => {
    const lines = Array.from({ length: 40 }, (_, index) => `Line ${index} with **bold** text`);
    const text = lines.join("\n\n");
    const at = text.indexOf("Line 20");
    const first = pill("first", 0, 4);
    const { view } = open(text, 0, [first]);
    const redrawn = (marks: Mark[]) => {
      const before = quietmarkKey.getState(view.state)!.blocks;
      setMarks(marks)(view.state, view.dispatch);
      checkEditor(editor!, "set");
      const after = quietmarkKey.getState(view.state)!.blocks;
      expect(after).toHaveLength(before.length);
      return after.flatMap((block, index) =>
        block === before[index] ? [] : [text.slice(block.look.range.from, block.look.range.to)],
      );
    };
    expect(redrawn([first, pill("twenty", at, at + 4)])).toEqual(["Line 20 with **bold** text"]);
    expect(marksOf()).toEqual([first, pill("twenty", at, at + 4)]);
    expect(redrawn([])).toEqual(["Line 0 with **bold** text", "Line 20 with **bold** text"]);
    expect(all(".qm-mark")).toHaveLength(0);
  });

  test("insertMark with no text does nothing", () => {
    const { view } = open(TEXT, 9, [ADA]);
    expect(insertMark({ id: "x", kind: "pill", text: "" })(view.state, view.dispatch)).toBe(false);
    expect(textAndSelection(view).text).toBe(TEXT);
  });

  test("setMarks puts marks on the text the app's way, and the app doesn't hear it", () => {
    const { view } = open(TEXT, 14, []);
    expect(setMarks([ADA, pill("bye", 11, 14)])(view.state, view.dispatch)).toBe(true);
    checkEditor(editor!, "set");
    expect(marksOf()).toEqual([ADA, pill("bye", 11, 14)]);
    expect(all(".qm-mark").map((dom) => dom.textContent)).toEqual(["Ada", "bye"]);
    // Overlapping and empty ones are dropped.
    setMarks([ADA, pill("over", 7, 12), pill("empty", 2, 2)])(view.state, view.dispatch);
    expect(marksOf()).toEqual([ADA]);
    setMarks([])(view.state, view.dispatch);
    expect(all(".qm-mark")).toHaveLength(0);
    expect(heard).toEqual([]);
  });

  test("setMarks moves a caret that ends up inside a mark", () => {
    const { view } = open(TEXT, 7, []);
    setMarks([ADA])(view.state, view.dispatch);
    expect(textAndSelection(view).selection).toEqual({ from: 6, to: 6 });
    // The app moved it, so it doesn't hear of it.
    expect(heard).toEqual([]);
  });

  test("setMarkdown sets text and marks together, quietly", () => {
    const { view } = open(TEXT, 14, [ADA]);
    setMarkdown("Bye Bob", [pill("bob", 4, 7)])(view.state, view.dispatch);
    checkEditor(editor!, "set");
    expect(marksOf()).toEqual([pill("bob", 4, 7)]);
    setMarkdown("plain")(view.state, view.dispatch);
    expect(marksOf()).toEqual([]);
    expect(heard).toEqual([]);
  });
});

describe("undo and redo", () => {
  /** Undoes or redoes, and checks the editor after. */
  const step = (command: typeof undo, where: string) => {
    expect(command(editor!.view.state, editor!.view.dispatch), where).toBe(true);
    checkEditor(editor!, where);
  };
  const drawn = () => all(".qm-mark").map((dom) => `${dom.dataset.markKind}:${dom.dataset.mark}:${dom.textContent}`);

  test("Backspace's mark comes back with its text, the same id and kind", () => {
    const { view } = open(TEXT, 9, [ADA]);
    press(view, "Backspace");
    expect(marksOf()).toEqual([]);
    step(undo, "undone");
    expect(textAndSelection(view)).toEqual(at(9));
    expect(textAndSelection(view).text).toBe(TEXT);
    expect(marksOf()).toEqual([ADA]);
    expect(drawn()).toEqual(["pill:ada:Ada"]);
    step(redo, "redone");
    expect(textAndSelection(view)).toEqual({ text: "Hello , bye", selection: { from: 6, to: 6 } });
    expect(marksOf()).toEqual([]);
    expect(drawn()).toEqual([]);
    step(undo, "undone again");
    expect(marksOf()).toEqual([ADA]);
  });

  test("Delete's mark comes back, and goes again", () => {
    const { view } = open(TEXT, 6, [ADA]);
    press(view, "Delete");
    step(undo, "undone");
    expect(textAndSelection(view).text).toBe(TEXT);
    expect(marksOf()).toEqual([ADA]);
    step(redo, "redone");
    expect(textAndSelection(view).text).toBe("Hello , bye");
    expect(marksOf()).toEqual([]);
  });

  test("an edit inside a mark, with its trim, undoes to the mark", () => {
    const { view } = open(TEXT, 14, [pill("x", 0, 5), ADA, pill("bye", 11, 14)]);
    view.dispatch(view.state.tr.insertText("X", posAt(view.state.doc, 7)));
    expect(marksOf()).toEqual([pill("x", 0, 5), pill("bye", 9, 12)]);
    step(undo, "undone");
    expect(textAndSelection(view).text).toBe(TEXT);
    expect(marksOf()).toEqual([pill("x", 0, 5), ADA, pill("bye", 11, 14)]);
    step(redo, "redone");
    expect(textAndSelection(view).text).toBe("Hello X, bye");
    expect(marksOf()).toEqual([pill("x", 0, 5), pill("bye", 9, 12)]);
  });

  test("a delete that reaches into a mark undoes to the mark", () => {
    const { view } = open(TEXT, 14, [ADA]);
    // Past the selection, as a drop might: "o Ad" goes, and the trim takes "a".
    view.dispatch(view.state.tr.delete(posAt(view.state.doc, 4), posAt(view.state.doc, 8)));
    expect(textAndSelection(view).text).toBe("Hell, bye");
    step(undo, "undone");
    expect(textAndSelection(view).text).toBe(TEXT);
    expect(marksOf()).toEqual([ADA]);
    step(redo, "redone");
    expect(textAndSelection(view).text).toBe("Hell, bye");
    expect(marksOf()).toEqual([]);
  });

  test("a selection over marks undoes to all of them", () => {
    const { view } = open(TEXT, 14, [ADA, pill("bye", 11, 14)]);
    select(view, { from: 4, to: 13 });
    expect(textAndSelection(view).selection).toEqual({ from: 4, to: 14 });
    press(view, "Backspace");
    expect(textAndSelection(view).text).toBe("Hell");
    step(undo, "undone");
    expect(textAndSelection(view)).toEqual(at(4, 14));
    expect(marksOf()).toEqual([ADA, pill("bye", 11, 14)]);
    step(redo, "redone");
    expect(textAndSelection(view).text).toBe("Hell");
    expect(marksOf()).toEqual([]);
  });

  test("a line taken with its mark comes back on its line", () => {
    const { view } = open("one\nHi Ada\nthree", 16, [pill("ada", 7, 10), pill("one", 0, 3)]);
    view.dispatch(view.state.tr.delete(posAt(view.state.doc, 4), posAt(view.state.doc, 11)));
    expect(textAndSelection(view).text).toBe("one\nthree");
    expect(marksOf()).toEqual([pill("one", 0, 3)]);
    step(undo, "undone");
    expect(textAndSelection(view).text).toBe("one\nHi Ada\nthree");
    expect(marksOf()).toEqual([pill("one", 0, 3), pill("ada", 7, 10)]);
    step(redo, "redone");
    expect(marksOf()).toEqual([pill("one", 0, 3)]);
  });

  test("insertMark undoes to the text it replaced, and redoes to the same mark", () => {
    const { view } = open("Hi @ad", 6, []);
    select(view, { from: 3, to: 6 });
    insertMark({ id: "ada", kind: "pill", text: "Ada" })(view.state, view.dispatch);
    step(undo, "undone");
    expect(textAndSelection(view).text).toBe("Hi @ad");
    expect(marksOf()).toEqual([]);
    step(redo, "redone");
    expect(textAndSelection(view)).toEqual({ text: "Hi Ada", selection: { from: 6, to: 6 } });
    expect(marksOf()).toEqual([pill("ada", 3, 6)]);
    expect(drawn()).toEqual(["pill:ada:Ada"]);
  });

  test("insertMark over a mark undoes to the mark it replaced", () => {
    const { view } = open(TEXT, 14, [ADA]);
    select(view, { from: 6, to: 9 });
    insertMark({ id: "bob", kind: "person", text: "Bob" })(view.state, view.dispatch);
    expect(marksOf()).toEqual([{ id: "bob", kind: "person", range: { from: 6, to: 9 } }]);
    step(undo, "undone");
    expect(textAndSelection(view).text).toBe(TEXT);
    expect(marksOf()).toEqual([ADA]);
    step(redo, "redone");
    expect(textAndSelection(view).text).toBe("Hello Bob, bye");
    expect(marksOf()).toEqual([{ id: "bob", kind: "person", range: { from: 6, to: 9 } }]);
  });

  test("each step undoes in turn: a mark inserted, then deleted", () => {
    const { view } = open("Hi ", 3, []);
    insertMark({ id: "ada", kind: "pill", text: "Ada" })(view.state, view.dispatch);
    view.dispatch(closeHistory(view.state.tr));
    press(view, "Backspace");
    expect(textAndSelection(view).text).toBe("Hi ");
    step(undo, "deleting undone");
    expect(textAndSelection(view).text).toBe("Hi Ada");
    expect(marksOf()).toEqual([pill("ada", 3, 6)]);
    step(undo, "inserting undone");
    expect(textAndSelection(view).text).toBe("Hi ");
    expect(marksOf()).toEqual([]);
    step(redo, "inserting redone");
    expect(marksOf()).toEqual([pill("ada", 3, 6)]);
    step(redo, "deleting redone");
    expect(textAndSelection(view).text).toBe("Hi ");
    expect(marksOf()).toEqual([]);
  });

  test("typing after a mark was taken undoes in one step with it", () => {
    const { view } = open(TEXT, 9, [ADA]);
    press(view, "Backspace");
    type(view, "Bo");
    expect(textAndSelection(view).text).toBe("Hello Bo, bye");
    step(undo, "undone");
    expect(textAndSelection(view).text).toBe(TEXT);
    expect(marksOf()).toEqual([ADA]);
    step(redo, "redone");
    expect(textAndSelection(view).text).toBe("Hello Bo, bye");
    expect(marksOf()).toEqual([]);
  });

  test("setMarkdown undoes to the text and marks before it", () => {
    const { view } = open(TEXT, 14, [ADA]);
    setMarkdown("Bye Bob", [pill("bob", 4, 7)])(view.state, view.dispatch);
    step(undo, "undone");
    expect(textAndSelection(view).text).toBe(TEXT);
    expect(marksOf()).toEqual([ADA]);
    step(redo, "redone");
    expect(textAndSelection(view).text).toBe("Bye Bob");
    expect(marksOf()).toEqual([pill("bob", 4, 7)]);
  });

  test("setMarks is not an undo step: undo takes back the edit before it", () => {
    const { view } = open(TEXT, 14, []);
    setMarks([ADA])(view.state, view.dispatch);
    // Nothing to undo yet: the app's marks aren't the user's edit.
    expect(undo(view.state, view.dispatch)).toBe(false);
    expect(marksOf()).toEqual([ADA]);
    type(view, "!");
    setMarks([ADA, pill("bye", 11, 14)])(view.state, view.dispatch);
    step(undo, "undone");
    expect(textAndSelection(view).text).toBe(TEXT);
    expect(marksOf()).toEqual([ADA, pill("bye", 11, 14)]);
    step(redo, "redone");
    expect(textAndSelection(view).text).toBe(`${TEXT}!`);
    expect(marksOf()).toEqual([ADA, pill("bye", 11, 14)]);
  });

  test("redo brings back a mark the app set on text an undo took", () => {
    const { view } = open("Hi ", 3, []);
    type(view, "Ada");
    setMarks([pill("ada", 3, 6)])(view.state, view.dispatch);
    step(undo, "undone");
    expect(textAndSelection(view).text).toBe("Hi ");
    expect(marksOf()).toEqual([]);
    step(redo, "redone");
    expect(textAndSelection(view).text).toBe("Hi Ada");
    expect(marksOf()).toEqual([pill("ada", 3, 6)]);
  });

  test("the app hears an undo that brings a mark back like an edit", () => {
    const { view } = open(TEXT, 9, [ADA]);
    press(view, "Backspace");
    heard = [];
    undo(view.state, view.dispatch);
    expect(heard).toEqual([`change ${JSON.stringify(TEXT)}`, "selection 9-9"]);
    expect(changes.at(-1)).toEqual({ text: TEXT, marks: [ADA] });
    heard = [];
    redo(view.state, view.dispatch);
    expect(heard).toEqual(['change "Hello , bye"', "selection 6-6"]);
    expect(changes.at(-1)).toEqual({ text: "Hello , bye", marks: [] });
  });

  test("the step changes no text, and reads back from JSON", () => {
    const { view } = open(TEXT, 9, [ADA]);
    let found: MarksStep | undefined;
    pressKey("Backspace")(view.state, (tr) => {
      const { state, transactions } = view.state.applyTransaction(tr);
      const steps = transactions.flatMap((each) => each.steps);
      found = steps.find((each): each is MarksStep => each instanceof MarksStep);
      view.updateState(state);
    });
    expect(textAndSelection(view).text).toBe("Hello , bye");
    expect(found).toBeDefined();
    expect(found!.removed.map((each) => [each.id, each.kind, each.text])).toEqual([["ada", "pill", "Ada"]]);
    expect(found!.apply(view.state.doc).doc).toBe(view.state.doc);
    const again = Step.fromJSON(schema, JSON.parse(JSON.stringify(found!.toJSON())));
    expect(again).toBeInstanceOf(MarksStep);
    expect(again.toJSON()).toEqual(found!.toJSON());
    expect((again.invert(view.state.doc) as MarksStep).added).toEqual(found!.removed);
  });
});

describe("what the app hears", () => {
  test("one edit is one change, then the selection once, and moving is the selection alone", () => {
    const { view } = open(TEXT, 14, [ADA]);
    type(view, "!");
    expect(heard).toEqual(['change "Hello Ada, bye!"', "selection 15-15"]);
    heard = [];
    select(view, { from: 2, to: 2 });
    expect(heard).toEqual(["selection 2-2"]);
    heard = [];
    press(view, "Enter");
    expect(heard).toEqual(['change "He\\nllo Ada, bye!"', "selection 3-3"]);
    expect(changes.at(-1)?.marks).toEqual([pill("ada", 7, 10)]);
  });

  test("an edit that leaves the selection where it was is a change alone", () => {
    const { view } = open(TEXT, 0, [ADA]);
    view.dispatch(view.state.tr.insertText("!", posAt(view.state.doc, 14)));
    expect(heard).toEqual(['change "Hello Ada, bye!"']);
  });

  test("an edit inside a mark, with its trim, is heard once", () => {
    const { view } = open(TEXT, 14, [ADA]);
    view.dispatch(view.state.tr.insertText("X", posAt(view.state.doc, 7)));
    expect(heard).toEqual(['change "Hello X, bye"', "selection 12-12"]);
  });

  test("the caret snapping out of a mark is heard once, where it ends", () => {
    const { view } = open(TEXT, 14, [ADA]);
    select(view, { from: 7, to: 7 });
    expect(heard).toEqual(["selection 6-6"]);
  });

  test("undo is heard like an edit", () => {
    const { view } = open(TEXT, 14, [ADA]);
    type(view, "!");
    heard = [];
    undo(view.state, view.dispatch);
    expect(heard).toEqual([`change ${JSON.stringify(TEXT)}`, "selection 14-14"]);
  });

  test("the app's own changes are never heard", () => {
    const { view } = open(TEXT, 14, [ADA]);
    setMarkdown("new text")(view.state, view.dispatch);
    setMarks([pill("x", 0, 3)])(view.state, view.dispatch);
    expect(heard).toEqual([]);
    // And the next edit is heard as usual.
    insertText("!")(view.state, view.dispatch);
    expect(heard).toEqual(['change "new text!"', "selection 9-9"]);
  });

  test("an editor with no marks still reports edits", () => {
    const { view } = open("abc", 3, []);
    press(view, "Backspace");
    expect(heard).toEqual(['change "ab"', "selection 2-2"]);
    expect(changes).toEqual([{ text: "ab", marks: [] }]);
  });
});

describe("marks with the rest of the look", () => {
  test("a mark inside bold text keeps the bold's look and its own", () => {
    const { view } = open("**Hello Ada** bye", 17, [pill("ada", 8, 11)]);
    checkEditor(editor!, "opened");
    const [mark] = all(".qm-mark");
    expect(mark?.textContent).toBe("Ada");
    expect(mark?.closest(".qm-strong") ?? mark?.querySelector(".qm-strong")).not.toBeNull();
    select(view, { from: 9, to: 9 });
    expect(textAndSelection(view).selection).toEqual({ from: 8, to: 8 });
  });

  test("checks hold through a run of edits around marks", () => {
    const ranges: Range[] = [];
    // Each step, and where it leaves the caret:
    const { view } = open("one two three four", 18, [pill("two", 4, 7), pill("four", 14, 18)]);
    for (const step of [
      () => type(view, "!"), // 19
      () => press(view, "Left"), // 18, just past "four"
      () => press(view, "Backspace"), // 14, "four" gone
      () => select(view, { from: 0, to: 0 }), // 0
      () => press(view, "Enter"), // 1
      () => select(view, { from: 6, to: 6 }), // 5, out of "two"
      () => press(view, "Right"), // 8, over "two"
      () => press(view, "Right"), // 9
      () => press(view, "Left"), // 8
      () => press(view, "Left"), // 5, back over "two"
      () => press(view, "Delete"), // 5, "two" gone
    ]) {
      step();
      checkEditor(editor!, "step");
      ranges.push(textAndSelection(view).selection);
    }
    expect(ranges.map((range) => range.from)).toEqual([19, 18, 14, 0, 1, 5, 8, 9, 8, 5, 5]);
    expect(textAndSelection(view).text).toBe("\none  three !");
    expect(marksOf()).toEqual([]);
  });
});
