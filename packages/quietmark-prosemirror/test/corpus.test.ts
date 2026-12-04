// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// Runs the whole corpus through a ProseMirror editor. Keys go through the
// editor's own key handling, each `view` fence is compared with what the
// page shows, and after every step the editor must still hold the text
// byte for byte and draw what the core reads. A case pending for the web
// is skipped, and marks are left to such cases until the editor has them.

import { describe, expect, test } from "vitest";
import { type Key, messageOptions, noteOptions, type Options } from "quietmark";
import { quietmarkKey } from "../src/index.js";
import {
  carets,
  corpusCases,
  readOptions,
  showDirectives,
  withCarets,
  type Case,
} from "../../quietmark/test/corpus.js";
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
      } else if (!editor) {
        throw new Error(`${where}: a ${step.kind} fence before the case's text`);
      } else if (step.kind === "view") {
        expect(shown(editor.view), where).toBe(step.body);
      } else if (step.kind === "expect") {
        const { text, selection } = textAndSelection(editor.view);
        expect(withCarets(text, selection), where).toBe(step.body);
      } else if (step.kind === "directives") {
        const core = quietmarkKey.getState(editor.view.state)?.core;
        if (!core) throw new Error(`${where}: no quietmark state`);
        expect(showDirectives(core.text, core.look()), where).toBe(step.body);
      } else if (step.kind === "marks") {
        throw new Error(`${where}: the editor has no marks yet; mark the case pending for the web`);
      } else if (step.kind === "keys") {
        for (const raw of step.body.split("\n")) {
          const line = raw.trimEnd();
          if (!line.trim()) continue;
          if (line.startsWith("type ")) {
            let typed = line.slice(5);
            if (typed.length >= 2 && typed.startsWith('"') && typed.endsWith('"')) typed = typed.slice(1, -1);
            type(editor.view, typed);
          } else if (line.startsWith("mark ")) {
            throw new Error(`${where}: the editor can't insert a mark yet; mark the case pending for the web`);
          } else if (line === "Toggle") {
            toggle(editor.view);
          } else {
            const pressed = KEYS[line];
            if (!pressed) throw new Error(`${where}: a key it doesn't know: ${line}`);
            press(editor.view, pressed);
          }
          checkEditor(editor, `${where} after ${line}`);
        }
      }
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
    const name = `${item.file}: ${item.name}`;
    if (item.pending.includes("web")) test.skip(name, () => run(item));
    else test(name, () => run(item));
  }
});
