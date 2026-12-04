// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// Commands that go through the core. Every edit becomes a transaction, so
// undo takes it back like any typing, and the core's byte-minimal changes
// arrive as small steps the history can join.

import type { Edit, Key } from "quietmark";
import { type Command, type EditorState, TextSelection, type Transaction } from "prosemirror-state";
import { coreOf, selectionOf } from "./core.js";
import { docOf, offsetAt, posAt, sliceOf } from "./schema.js";

/**
 * The transaction for a core edit. With `select` the selection goes where
 * the edit says; without it the selection stays where it was, moved along.
 */
export function editTransaction(state: EditorState, edit: Edit, select = true): Transaction {
  const { tr } = state;
  // From the last change back, so each change's offsets still hold.
  for (let index = edit.changes.length - 1; index >= 0; index--) {
    const change = edit.changes[index];
    if (!change) continue;
    const from = posAt(tr.doc, change.range.from);
    const to = posAt(tr.doc, change.range.to);
    tr.replace(from, to, sliceOf(change.insert, state.schema));
  }
  if (select) {
    const anchor = posAt(tr.doc, edit.selection.from);
    const head = posAt(tr.doc, edit.selection.to);
    tr.setSelection(TextSelection.create(tr.doc, anchor, head));
  }
  return tr;
}

/** Types `text` over the selection, line breaks and all. */
export function insertText(text: string): Command {
  return (state, dispatch) => {
    if (dispatch) {
      const { from, to } = state.selection;
      const at = offsetAt(state.doc, from, "down") + text.length;
      const tr = state.tr.replace(from, to, sliceOf(text, state.schema));
      dispatch(tr.setSelection(TextSelection.create(tr.doc, posAt(tr.doc, at))).scrollIntoView());
    }
    return true;
  };
}

/**
 * Presses a key that means something in Markdown. Where the core gives it
 * no meaning, Enter starts a new line, Tab types a tab, Shift-Tab does
 * nothing, and Backspace, Delete and the arrows are left to the editor.
 */
export function pressKey(pressed: Key): Command {
  return (state, dispatch) => {
    const core = coreOf(state);
    if (!core) return false;
    const edit = core.key(selectionOf(state), pressed);
    if (edit) {
      dispatch?.(editTransaction(state, edit).scrollIntoView());
      return true;
    }
    switch (pressed) {
      case "Enter":
        return insertText("\n")(state, dispatch);
      case "Tab":
        return insertText("\t")(state, dispatch);
      case "ShiftTab":
        return true;
      case "Backspace":
      case "Delete":
      case "Left":
      case "Right":
        return false;
    }
  };
}

/** Ticks or clears the task on the line holding `pos`, or the selection's. */
export function toggleTask(pos?: number): Command {
  return (state, dispatch) => {
    const core = coreOf(state);
    if (!core) return false;
    const edit = core.toggleTask(offsetAt(state.doc, pos ?? state.selection.head));
    if (!edit) return false;
    dispatch?.(editTransaction(state, edit, false));
    return true;
  };
}

/** Replaces the whole text. */
export function setMarkdown(text: string): Command {
  return (state, dispatch) => {
    dispatch?.(state.tr.replaceWith(0, state.doc.content.size, docOf(text, state.schema).content));
    return true;
  };
}
