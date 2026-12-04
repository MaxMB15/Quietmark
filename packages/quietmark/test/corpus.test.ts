// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// Runs the whole corpus through the binding: views through `view`, and keys
// through a `Document` that must keep the same text as the case, byte for
// byte, after every step. The document keeps the marks, and each edit
// widens over the marks it touches, as a view's must.

import { describe, expect, test } from "vitest";
import "./setup.js";
import { Document, messageOptions, noteOptions, view, type Key, type Range } from "../src/index.js";
import {
  carets,
  corpusCases,
  markedView,
  readMarkKey,
  readMarks,
  readOptions,
  showDirectives,
  showMarks,
  withCarets,
  type Case,
} from "./corpus.js";

const presets = () => ({ note: noteOptions(), message: messageOptions() });

/** How many units the character before `at` takes: a surrogate pair is two. */
function widthBefore(text: string, at: number): number {
  const low = text.charCodeAt(at - 1);
  return low >= 0xdc00 && low <= 0xdfff && at >= 2 ? 2 : 1;
}

/** How many units the character at `at` takes. */
function widthAt(text: string, at: number): number {
  return (text.codePointAt(at) ?? 0) > 0xffff ? 2 : 1;
}

/**
 * What a plain text box does with a key the core leaves alone: an edit, or
 * where the caret moves to.
 */
function plain(text: string, selection: Range, key: Key): { range: Range; insert: string } | Range | undefined {
  const { from, to } = selection;
  switch (key) {
    case "Enter":
      return { range: selection, insert: "\n" };
    case "Tab":
      return { range: selection, insert: "\t" };
    case "ShiftTab":
      return undefined;
    case "Backspace":
      if (from !== to) return { range: selection, insert: "" };
      if (from === 0) return undefined;
      return { range: { from: from - widthBefore(text, from), to: from }, insert: "" };
    case "Delete":
      if (from !== to) return { range: selection, insert: "" };
      if (to === text.length) return undefined;
      return { range: { from: to, to: to + widthAt(text, to) }, insert: "" };
    case "Left": {
      const at = from !== to || from === 0 ? from : from - widthBefore(text, from);
      return { from: at, to: at };
    }
    case "Right": {
      const at = from !== to || to === text.length ? to : to + widthAt(text, to);
      return { from: at, to: at };
    }
  }
}

const KEYS: Record<string, Key> = {
  Enter: "Enter",
  Tab: "Tab",
  "Shift-Tab": "ShiftTab",
  Backspace: "Backspace",
  Delete: "Delete",
  Left: "Left",
  Right: "Right",
};

function run(item: Case): void {
  let options = noteOptions();
  let doc: Document | undefined;
  let selection: Range = { from: 0, to: 0 };
  // Whether a step since the text has done anything, after which a `marks`
  // fence says what the marks are rather than setting them.
  let stepped = false;
  // An edit takes the whole of each mark it reaches into.
  const replace = (range: Range, insert: string) => {
    if (!doc) return;
    const widened = doc.widen(range);
    doc.replace(widened, insert);
    selection = { from: widened.from + insert.length, to: widened.from + insert.length };
  };
  try {
    for (const step of item.steps) {
      const where = `corpus/${item.file}:${step.line}`;
      if (step.kind === "options") {
        options = readOptions(step.body, presets());
        doc?.setOptions(options);
        continue;
      } else if (step.kind === "text") {
        const marked = carets(step.body);
        doc?.free();
        doc = new Document(marked.text, options);
        selection = marked.selection;
        stepped = false;
        expect(doc.text, where).toBe(marked.text);
        continue;
      } else if (!doc) {
        throw new Error(`${where}: a ${step.kind} fence before the case's text`);
      } else if (step.kind === "marks" && !stepped) {
        doc.setMarks(readMarks(doc.text, step.body));
        selection = doc.snap(selection);
      } else if (step.kind === "marks") {
        expect(showMarks(doc.text, doc.marks), where).toBe(step.body);
      } else if (step.kind === "view") {
        const text = doc.text;
        const shown = markedView(text, selection, doc.marks, (masked, at) => view(masked, at, options));
        expect(shown, where).toBe(step.body);
      } else if (step.kind === "directives") {
        expect(showDirectives(doc.text, doc.look()), where).toBe(step.body);
      } else if (step.kind === "expect") {
        expect(withCarets(doc.text, selection), where).toBe(step.body);
      } else if (step.kind === "keys") {
        for (const raw of step.body.split("\n")) {
          const line = raw.trimEnd();
          if (!line.trim()) continue;
          const inserted = readMarkKey(line);
          if (inserted) {
            // The text goes in place of the selection, widened over the
            // marks it reaches, and the new mark over it.
            const { id, kind, text } = inserted;
            replace(selection, text);
            const range = { from: selection.from - text.length, to: selection.from };
            doc.setMarks([...doc.marks, { id, kind, range }].sort((a, b) => a.range.from - b.range.from));
            continue;
          }
          if (line.startsWith("type ")) {
            let typed = line.slice(5);
            if (typed.length >= 2 && typed.startsWith('"') && typed.endsWith('"')) {
              typed = typed.slice(1, -1);
            }
            for (const char of typed) replace(selection, char);
            continue;
          }
          if (line === "Toggle") {
            const edit = doc.toggleTask(selection.from);
            if (edit) {
              doc.apply(edit);
              selection = edit.selection;
            }
            continue;
          }
          const pressed = KEYS[line];
          if (!pressed) throw new Error(`${where}: a key it doesn't know: ${line}`);
          const edit = doc.key(selection, pressed);
          if (edit) {
            doc.apply(edit);
            selection = edit.selection;
          } else {
            const fallback = plain(doc.text, selection, pressed);
            if (fallback && "range" in fallback) replace(fallback.range, fallback.insert);
            else if (fallback) selection = fallback;
          }
        }
      }
      stepped = true;
    }
  } finally {
    doc?.free();
  }
}

const cases = corpusCases();

describe("corpus", () => {
  test("has cases", () => {
    expect(cases.length).toBeGreaterThan(50);
  });
  for (const item of cases) {
    test.skipIf(item.pending.includes("web"))(`${item.file}: ${item.name}`, () => run(item));
  }
});
