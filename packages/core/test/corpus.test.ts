// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// Runs the whole corpus through the binding: views and keys through a
// `Document` that must keep the same text as the case, byte for byte, after
// every step, and views through the free `view` too while there are no
// marks.

import { describe, expect, test } from "vitest";
import "./setup.js";
import { Document, messageOptions, noteOptions, view, type Key, type Range } from "../src/index.js";
import {
  carets,
  corpusCases,
  readMarks,
  readOptions,
  showDirectives,
  showMarks,
  withCarets,
  type Case,
} from "./corpus.js";

const presets = () => ({ note: noteOptions(), message: messageOptions() });

/** How many units the character before `at` takes: two for a surrogate pair. */
function before(text: string, at: number): number {
  const low = text.charCodeAt(at - 1);
  return low >= 0xdc00 && low <= 0xdfff && at >= 2 ? 2 : 1;
}

/** How many units the character at `at` takes. */
function after(text: string, at: number): number {
  const high = text.charCodeAt(at);
  return high >= 0xd800 && high <= 0xdbff && at + 1 < text.length ? 2 : 1;
}

/**
 * What a plain text box does with a key the core leaves alone: a change to
 * make, or where the caret goes.
 */
function plain(
  text: string,
  selection: Range,
  key: Key,
): { range: Range; insert: string } | { caret: number } | undefined {
  const { from, to } = selection;
  const caret = (at: number) => ({ caret: at });
  switch (key) {
    case "Enter":
      return { range: selection, insert: "\n" };
    case "Tab":
      return { range: selection, insert: "\t" };
    case "ShiftTab":
      return undefined;
    case "Backspace":
    case "Delete":
      if (from !== to) return { range: selection, insert: "" };
      if (key === "Backspace") {
        return from === 0 ? undefined : { range: { from: from - before(text, from), to: from }, insert: "" };
      }
      return to === text.length ? undefined : { range: { from: to, to: to + after(text, to) }, insert: "" };
    case "Left":
      if (from !== to || from === 0) return caret(from);
      return caret(from - before(text, from));
    case "Right":
      if (from !== to || to === text.length) return caret(to);
      return caret(to + after(text, to));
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

const unquote = (typed: string) =>
  typed.length >= 2 && typed.startsWith('"') && typed.endsWith('"') ? typed.slice(1, -1) : typed;

function run(item: Case): void {
  let options = noteOptions();
  let doc: Document | undefined;
  let selection: Range = { from: 0, to: 0 };
  // Whether a step since the text has run, after which a `marks` fence
  // says what the marks are rather than setting them.
  let stepped = false;
  // A change takes in every mark it reaches into, so the caret lands past
  // the widened range's start.
  const replace = (doc: Document, range: Range, insert: string) => {
    const widened = doc.widen(range);
    doc.replace(widened, insert);
    selection = { from: widened.from + insert.length, to: widened.from + insert.length };
  };
  const press = (doc: Document, line: string, where: string) => {
    if (line.startsWith("mark ")) {
      const match = /^mark (\S+) (\S+) (.+)$/.exec(line);
      if (!match) throw new Error(`${where}: a mark to insert it can't read: ${line}`);
      const [, id = "", kind = "", text = ""] = match;
      const inserted = unquote(text);
      const widened = doc.widen(selection);
      doc.insertMark(selection, { id, kind, text: inserted });
      selection = { from: widened.from + inserted.length, to: widened.from + inserted.length };
      return;
    }
    if (line.startsWith("type ")) {
      for (const char of unquote(line.slice(5))) replace(doc, selection, char);
      return;
    }
    if (line === "Toggle") {
      const edit = doc.toggleTask(selection.from);
      if (edit) {
        doc.apply(edit);
        selection = edit.selection;
      }
      return;
    }
    const pressed = KEYS[line];
    if (!pressed) throw new Error(`${where}: a key it doesn't know: ${line}`);
    const edit = doc.key(selection, pressed);
    if (edit) {
      doc.apply(edit);
      selection = edit.selection;
      return;
    }
    const fallback = plain(doc.text, selection, pressed);
    if (fallback && "caret" in fallback) selection = { from: fallback.caret, to: fallback.caret };
    else if (fallback) replace(doc, fallback.range, fallback.insert);
  };
  try {
    for (const step of item.steps) {
      const where = `corpus/${item.file}:${step.line}`;
      if (step.kind === "options") {
        options = readOptions(step.body, presets());
        doc?.setOptions(options);
        continue;
      }
      if (step.kind === "text") {
        const marked = carets(step.body);
        doc?.free();
        doc = new Document(marked.text, options);
        selection = marked.selection;
        stepped = false;
        expect(doc.text, where).toBe(marked.text);
        continue;
      }
      if (!doc) throw new Error(`${where}: a ${step.kind} fence before the case's text`);
      const setting = step.kind === "marks" && !stepped;
      stepped = true;
      if (setting) {
        doc.setMarks(readMarks(doc.text, step.body));
        selection = doc.snap(selection);
      } else if (step.kind === "marks") {
        expect(showMarks(doc.text, doc.marks), where).toBe(step.body);
      } else if (step.kind === "view") {
        expect(doc.view(selection), where).toBe(step.body);
        if (doc.marks.length === 0) expect(view(doc.text, selection, options), where).toBe(step.body);
      } else if (step.kind === "directives") {
        expect(showDirectives(doc.text, doc.look()), where).toBe(step.body);
      } else if (step.kind === "expect") {
        expect(withCarets(doc.text, selection), where).toBe(step.body);
      } else if (step.kind === "keys") {
        for (const raw of step.body.split("\n")) {
          const line = raw.trimEnd();
          if (line.trim()) press(doc, line, where);
        }
      }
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
    // The binding is the core, so it runs every case, pending for a view or
    // not, but one only a view can run: the core keeps no undo history.
    test.skipIf(item.viewsOnly)(`${item.file}: ${item.name}`, () => run(item));
  }
});
