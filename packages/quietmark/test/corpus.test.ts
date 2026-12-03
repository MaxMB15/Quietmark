// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// Runs the whole corpus through the binding: views through `view`, and keys
// through a `Document` that must keep the same text as the case, byte for
// byte, after every step.

import { describe, expect, test } from "vitest";
import "./setup.js";
import { Document, messageOptions, noteOptions, view, type Key, type Range } from "../src/index.js";
import { carets, corpusCases, readOptions, withCarets, type Case } from "./corpus.js";

const presets = () => ({ note: noteOptions(), message: messageOptions() });

/** What a plain text box does with a key the core leaves alone. */
function plain(text: string, selection: Range, key: Key): { range: Range; insert: string } | undefined {
  switch (key) {
    case "Enter":
      return { range: selection, insert: "\n" };
    case "Tab":
      return { range: selection, insert: "\t" };
    case "ShiftTab":
      return undefined;
    case "Backspace": {
      if (selection.from !== selection.to) return { range: selection, insert: "" };
      if (selection.from === 0) return undefined;
      // A surrogate pair is one character, two units.
      const low = text.charCodeAt(selection.from - 1);
      const width = low >= 0xdc00 && low <= 0xdfff && selection.from >= 2 ? 2 : 1;
      return { range: { from: selection.from - width, to: selection.from }, insert: "" };
    }
  }
}

const KEYS: Record<string, Key> = {
  Enter: "Enter",
  Tab: "Tab",
  "Shift-Tab": "ShiftTab",
  Backspace: "Backspace",
};

function run(item: Case): void {
  let options = noteOptions();
  let doc: Document | undefined;
  let selection: Range = { from: 0, to: 0 };
  const replace = (range: Range, insert: string) => {
    doc?.replace(range, insert);
    selection = { from: range.from + insert.length, to: range.from + insert.length };
  };
  try {
    for (const step of item.steps) {
      const where = `corpus/${item.file}:${step.line}`;
      if (step.kind === "options") {
        options = readOptions(step.body, presets());
        doc?.setOptions(options);
      } else if (step.kind === "text") {
        const marked = carets(step.body);
        doc?.free();
        doc = new Document(marked.text, options);
        selection = marked.selection;
        expect(doc.text, where).toBe(marked.text);
      } else if (!doc) {
        throw new Error(`${where}: a ${step.kind} fence before the case's text`);
      } else if (step.kind === "view") {
        expect(view(doc.text, selection, options), where).toBe(step.body);
      } else if (step.kind === "expect") {
        expect(withCarets(doc.text, selection), where).toBe(step.body);
      } else if (step.kind === "keys") {
        for (const raw of step.body.split("\n")) {
          const line = raw.trimEnd();
          if (!line.trim()) continue;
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
            if (fallback) replace(fallback.range, fallback.insert);
          }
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
    test(`${item.file}: ${item.name}`, () => run(item));
  }
});
