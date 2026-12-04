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
  type Glyph,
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
