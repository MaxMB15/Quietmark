// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

import { describe, expect, test } from "vitest";
import "./setup.js";
import {
  Document,
  applyEdit,
  isReady,
  key,
  look,
  messageOptions,
  noteOptions,
  shows,
  toggleTask,
  view,
  type Directive,
  type Glyph,
  type Look,
} from "../src/index.js";

describe("offsets", () => {
  test("count UTF-16 units across wide characters", () => {
    // "😀" is two units, so the bold text starts at 5.
    const text = "é 😀 **b**";
    const strong = look(text).spans.find((span) => span.style === "strong");
    expect(strong?.range).toEqual({ from: 7, to: 8 });
    expect(text.slice(7, 8)).toBe("b");
  });

  test("count a block's look from its own start", () => {
    const text = "😀 one\n\n**two** and `three`";
    const doc = new Document(text);
    for (const block of doc.blocks()) {
      for (const span of block.look.spans) {
        const from = block.range.from + span.range.from;
        const to = block.range.from + span.range.to;
        if (span.style === "strong") expect(text.slice(from, to)).toBe("two");
        if (span.style === "code") expect(text.slice(from, to)).toBe("three");
      }
    }
    doc.free();
  });

  test("map an edit's selection into the text after it", () => {
    const text = "- 😀 milk";
    const edit = key(text, { from: text.length, to: text.length }, "Enter");
    expect(edit).toBeDefined();
    const after = applyEdit(text, edit!);
    expect(after).toBe("- 😀 milk\n- ");
    expect(edit!.selection).toEqual({ from: after.length, to: after.length });
  });
});

describe("Document", () => {
  test("is ready after initSync", () => {
    expect(isReady()).toBe(true);
  });

  test("keeps its text in step with every change", () => {
    const doc = new Document("- [ ] milk");
    expect(doc.text).toBe("- [ ] milk");
    doc.replace({ from: 10, to: 10 }, " ✓");
    expect(doc.text).toBe("- [ ] milk ✓");
    const tick = doc.toggleTask(4);
    expect(tick?.changes).toEqual([{ range: { from: 3, to: 4 }, insert: "x" }]);
    doc.apply(tick!);
    expect(doc.text).toBe("- [x] milk ✓");
    doc.setText("plain");
    expect(doc.text).toBe("plain");
    doc.free();
  });

  test("names the changed blocks", () => {
    const doc = new Document("one\n\ntwo");
    const changed = doc.replace({ from: 0, to: 3 }, "ONE");
    expect(changed.at + changed.added).toBeLessThanOrEqual(doc.blockCount);
    expect(doc.blocks().map((block) => block.range)).not.toHaveLength(0);
    doc.free();
  });

  test("changes nothing for a range past the end", () => {
    const doc = new Document("abc");
    expect(doc.replace({ from: 2, to: 9 }, "x")).toEqual({ at: 0, removed: 0, added: 0, reread: [] });
    expect(doc.text).toBe("abc");
    doc.free();
  });

  test("refuses an edit whose changes run out of order", () => {
    const doc = new Document("abc");
    expect(() =>
      doc.apply({
        changes: [
          { range: { from: 2, to: 3 }, insert: "" },
          { range: { from: 0, to: 1 }, insert: "" },
        ],
        selection: { from: 0, to: 0 },
      }),
    ).toThrow(/overlaps|backwards/);
    expect(doc.text).toBe("abc");
    doc.free();
  });

  test("refuses an unknown key", () => {
    const doc = new Document("abc");
    expect(() => doc.key({ from: 0, to: 0 }, "Escape" as never)).toThrow(/unknown key/);
    doc.free();
  });
});

describe("options", () => {
  test("fill a field left out from the note preset", () => {
    const doc = new Document("", { math: false });
    expect(doc.options).toEqual({ ...noteOptions(), math: false });
    doc.free();
  });

  test("presets match the core's", () => {
    expect(noteOptions()).toEqual({
      foldLines: true,
      bullets: true,
      tasks: true,
      math: true,
      images: true,
      html: true,
      blocks: [{ fence: "mermaid" }],
      directives: [],
      maxBlock: 50_000,
    });
    expect(messageOptions().bullets).toBe(false);
    expect(messageOptions().maxBlock).toBe(50_000);
  });

  test("register a directive the app draws", () => {
    const text = ":::cloze\nhidden\n:::\n\nafter";
    const drawn = look(text, { blocks: [{ directive: "cloze" }] }).markers.flatMap((marker) =>
      marker.glyph?.kind === "block" ? [marker.glyph.block] : [],
    );
    expect(drawn).toMatchObject([{ kind: "directive", name: "cloze", first: 0, last: 2 }]);
  });
});

describe("markers", () => {
  test("a task box hides while the caret is off it", () => {
    const text = "- [ ] milk\n\nafter";
    const box = look(text).markers.find((marker) => marker.glyph?.kind === "taskBox");
    expect(box?.glyph).toEqual({ kind: "taskBox", checked: false } satisfies Glyph);
    expect(shows(box!, { from: text.length, to: text.length })).toBe(false);
    expect(shows(box!, { from: 3, to: 3 })).toBe(true);
  });

  test("toggleTask on a line with no task does nothing", () => {
    expect(toggleTask("plain", 2)).toBeUndefined();
  });
});

function directives(drawn: Look): Directive[] {
  return drawn.markers.flatMap((marker) => {
    const glyph = marker.glyph;
    if (glyph?.kind === "directive") return [glyph.directive];
    if (glyph?.kind === "block" && glyph.block.kind === "directive") return [glyph.block.directive];
    return [];
  });
}

describe("directives", () => {
  test("a text directive counts in UTF-16, with null for what it lacks", () => {
    // "😀" is two units, so the directive starts at 3.
    const text = "😀 :abbr[HT]{#x .a k=v} and :br";
    const found = directives(
      look(text, { directives: [{ name: "abbr", forms: ["text"] }, { name: "br", forms: ["text"] }] }),
    );
    expect(found).toMatchObject([
      {
        name: "abbr",
        form: "text",
        range: { from: 3, to: 23 },
        label: { text: "HT", range: { from: 9, to: 11 } },
        attributes: { id: "x", classes: ["a"], pairs: [["k", "v"]] },
        rawAttributes: "{#x .a k=v}",
        body: null,
      },
      { name: "br", range: { from: 28, to: 31 }, label: null, attributes: { id: null }, body: null },
    ]);
    expect(text.slice(3, 23)).toBe(":abbr[HT]{#x .a k=v}");
  });

  test("a container keeps its body and a leaf its line", () => {
    const text = ":::note[Hi]\nbody\n:::\n\n::toc\n\nafter";
    const found = directives(
      new Document(text, {
        directives: [
          { name: "note", forms: ["container"] },
          { name: "toc", forms: ["leaf"] },
        ],
      }).look(),
    );
    expect(found).toMatchObject([
      { name: "note", form: "container", range: { from: 0, to: 20 }, label: { text: "Hi" } },
      { name: "toc", form: "leaf", label: null },
    ]);
    expect(found[0]?.body).not.toBeNull();
    expect(text.slice(found[1]!.range.from, found[1]!.range.to).trim()).toBe("::toc");
  });

  test("a name drawn in no form stays text", () => {
    expect(directives(look(":abbr[x] ::abbr", { directives: [] }))).toEqual([]);
  });
});

describe("marks", () => {
  test("insertMark puts a mark in place of the selection, in UTF-16", () => {
    const doc = new Document("😀 see  now");
    doc.insertMark({ from: 7, to: 7 }, { id: "f", kind: "file", text: "@*x*" });
    expect(doc.text).toBe("😀 see @*x* now");
    expect(doc.marks).toEqual([{ id: "f", kind: "file", range: { from: 7, to: 11 } }]);
    // The stars in the mark style nothing, where the text alone hides them.
    expect(doc.view({ from: 0, to: 0 })).toBe("‸😀 see @*x* now");
    expect(view(doc.text, { from: 0, to: 0 })).toBe("‸😀 see @x now");
    doc.free();
  });

  test("a mark moves with text before it and snaps the caret", () => {
    const doc = new Document("😀 a @main.rs b");
    doc.setMarks([{ id: "m", kind: "file", range: { from: 5, to: 13 } }]);
    expect(doc.snap({ from: 7, to: 7 })).toEqual({ from: 5, to: 5 });
    expect(doc.snap({ from: 11, to: 11 })).toEqual({ from: 13, to: 13 });
    expect(doc.widen({ from: 6, to: 6 })).toEqual({ from: 5, to: 13 });
    doc.replace({ from: 0, to: 2 }, "");
    expect(doc.marks).toEqual([{ id: "m", kind: "file", range: { from: 3, to: 11 } }]);
    doc.free();
  });

  test("Backspace at a mark's end takes all of it", () => {
    const doc = new Document("see @main.rs now");
    doc.setMarks([{ id: "m", kind: "file", range: { from: 4, to: 12 } }]);
    const edit = doc.key({ from: 12, to: 12 }, "Backspace");
    expect(edit).toEqual({ changes: [{ range: { from: 4, to: 12 }, insert: "" }], selection: { from: 4, to: 4 } });
    doc.apply(edit!);
    expect(doc.text).toBe("see  now");
    expect(doc.marks).toEqual([]);
    doc.free();
  });

  test("a document opened with marks reads as one given them after", () => {
    const text = "😀 a *@main.rs* b\n\n```\nc";
    const marks = [
      { id: "m", kind: "file", range: { from: 5, to: 15 } },
      { id: "fence", kind: "file", range: { from: 19, to: 22 } },
    ];
    const opened = new Document(text, undefined, marks);
    const set = new Document(text);
    set.setMarks(marks);
    expect(opened.marks).toEqual(marks);
    expect(opened.blocks()).toEqual(set.blocks());
    expect(opened.look()).toEqual(set.look());
    // The masked fence opens nothing, so `c` reads apart from it.
    expect(opened.blockCount).toBe(2);
    expect(opened.view({ from: 0, to: 0 })).toBe(set.view({ from: 0, to: 0 }));
    opened.free();
    set.free();
  });

  test("setting marks names each block a mark came or went on", () => {
    // A mark over a plain word reads as the word did, but its block is
    // named all the same.
    const doc = new Document("😀 a\n\nb\n\nc\n\nd");
    const mark = (id: string, from: number) => ({ id, kind: "file", range: { from, to: from + 1 } });
    const only = (reread: number[]) => ({ at: 0, removed: 0, added: 0, reread });
    expect(doc.setMarks([mark("a", 3), mark("d", 12)])).toEqual(only([0, 3]));
    expect(doc.setMarks([mark("d", 12)])).toEqual(only([0]));
    expect(doc.setMarks([mark("b", 6), mark("d", 12)])).toEqual(only([1]));
    expect(doc.setMarks([mark("b", 6), mark("d", 12)])).toEqual(only([]));
    expect(doc.setMarks([])).toEqual(only([1, 3]));
    doc.free();
  });

  test("a replace that reaches into a mark takes the whole mark", () => {
    const doc = new Document("see @main.rs now");
    doc.setMarks([{ id: "m", kind: "file", range: { from: 4, to: 12 } }]);
    doc.replace({ from: 2, to: 6 }, "x");
    expect(doc.text).toBe("sex now");
    expect(doc.marks).toEqual([]);
    doc.free();
  });
});
