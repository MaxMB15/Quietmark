// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// Runs the whole corpus through a ProseMirror editor. Keys go through the
// editor's own key handling, each `view` fence is compared with what the
// page shows, and after every step the editor must still hold the text
// byte for byte and draw what the core reads. Each line of a `keys` fence
// is one undo step, and `Undo` and `Redo` go through the editor's history.

import { describe, expect, test } from "vitest";
import { closeHistory, redo, undo } from "prosemirror-history";
import { type Key, messageOptions, noteOptions, type Options } from "@quietmark/core";
import { insertMark, quietmarkKey, setMarks } from "../src/index.js";
import {
  carets,
  corpusCases,
  readMarkKey,
  readMarks,
  readOptions,
  showDirectives,
  showMarks,
  withCarets,
  type Case,
} from "../../core/test/corpus.js";
import { checkEditor, type Editor, makeEditor, press, shown, textAndSelection, toggle, type } from "./editor.js";

const presets = () => ({ note: noteOptions(), message: messageOptions() });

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
  let options: Options = noteOptions();
  let editor: Editor | undefined;
  // Whether a step since the text has done anything, after which a `marks`
  // fence says what the marks are rather than setting them.
  let stepped = false;
  try {
    for (const step of item.steps) {
      const where = `corpus/${item.file}:${step.line}`;
      if (step.kind === "options") {
        options = readOptions(step.body, presets());
        if (editor) {
          editor.options = options;
          editor.view.dispatch(editor.view.state.tr.setMeta(quietmarkKey, { options }));
        }
      } else if (step.kind === "text") {
        const marked = carets(step.body);
        editor?.destroy();
        editor = makeEditor(marked.text, marked.selection, options);
        stepped = false;
      } else if (!editor) {
        throw new Error(`${where}: a ${step.kind} fence before the case's text`);
      } else if (step.kind === "marks") {
        const { text } = textAndSelection(editor.view);
        if (stepped) {
          const drawn = quietmarkKey.getState(editor.view.state);
          expect(showMarks(text, drawn?.marks ?? []), where).toBe(step.body);
        } else {
          setMarks(readMarks(text, step.body))(editor.view.state, editor.view.dispatch);
        }
      } else if (step.kind === "view") {
        expect(shown(editor.view), where).toBe(step.body);
      } else if (step.kind === "directives") {
        // What the core the editor keeps reads, wherever the selection is.
        const drawn = quietmarkKey.getState(editor.view.state);
        if (!drawn) throw new Error("no quietmark state");
        expect(showDirectives(drawn.core.text, drawn.core.look()), where).toBe(step.body);
      } else if (step.kind === "expect") {
        const { text, selection } = textAndSelection(editor.view);
        expect(withCarets(text, selection), where).toBe(step.body);
      } else if (step.kind === "keys") {
        for (const raw of step.body.split("\n")) {
          const line = raw.trimEnd();
          if (!line.trim()) continue;
          const { view } = editor;
          const inserted = readMarkKey(line);
          // Each line is an undo step of its own, whatever came before it.
          if (line !== "Undo" && line !== "Redo") view.dispatch(closeHistory(view.state.tr));
          if (line === "Undo") {
            undo(view.state, view.dispatch);
          } else if (line === "Redo") {
            redo(view.state, view.dispatch);
          } else if (inserted) {
            insertMark(inserted)(view.state, view.dispatch);
          } else if (line.startsWith("type ")) {
            let typed = line.slice(5);
            if (typed.length >= 2 && typed.startsWith('"') && typed.endsWith('"')) typed = typed.slice(1, -1);
            type(view, typed);
          } else if (line === "Toggle") {
            toggle(view);
          } else {
            const pressed = KEYS[line];
            if (!pressed) throw new Error(`${where}: a key it doesn't know: ${line}`);
            press(view, pressed);
          }
          checkEditor(editor, `${where} after ${line}`);
        }
      }
      if (step.kind !== "options" && step.kind !== "text") stepped = true;
      if (editor) checkEditor(editor, where);
    }
  } finally {
    editor?.destroy();
  }
}

const cases = corpusCases();

describe("corpus through the editor", () => {
  test("has cases", () => {
    expect(cases.length).toBeGreaterThan(50);
  });
  for (const item of cases) {
    test.skipIf(item.pending.includes("web"))(`${item.file}: ${item.name}`, () => run(item));
  }
});
