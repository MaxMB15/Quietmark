// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// Commands that go through the core. Every edit becomes a transaction, so
// undo takes it back like any typing, and the core's byte-minimal changes
// arrive as small steps the history can join.

import type { Edit, Key, Mark } from "quietmark";
import { type Command, type EditorState, TextSelection, type Transaction } from "prosemirror-state";
import { coreOf, type QuietmarkMeta, quietmarkKey, selectionOf } from "./core.js";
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
 * Presses a key that means something in Markdown, or at a mark's edge.
 * Where the core gives it no meaning, Enter starts a new line, Tab types a
 * tab, Shift-Tab does nothing, and Backspace, Delete and the arrows are
 * left to the editor.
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

/**
 * Replaces the whole text, and the marks with `marks`, none by default. It
 * comes from the app, so `onChange` doesn't report it.
 */
export function setMarkdown(text: string, marks: readonly Mark[] = []): Command {
  return (state, dispatch) => {
    const tr = state.tr.replaceWith(0, state.doc.content.size, docOf(text, state.schema).content);
    dispatch?.(tr.setMeta(quietmarkKey, { quiet: true, marks } satisfies QuietmarkMeta));
    return true;
  };
}

/**
 * Replaces every mark. A mark that is empty, off the text, or overlaps an
 * earlier one is left out. It comes from the app, so no event reports it.
 */
export function setMarks(marks: readonly Mark[]): Command {
  return (state, dispatch) => {
    if (!quietmarkKey.getState(state)) return false;
    dispatch?.(state.tr.setMeta(quietmarkKey, { quiet: true, marks } satisfies QuietmarkMeta));
    return true;
  };
}

/** A mark to insert: its text, and what the app calls it. */
export interface NewMark {
  id: string;
  kind: string;
  text: string;
}

/**
 * Types a mark's text over the selection, and marks it. The caret goes
 * just past it. Like typing, it is one undo step and `onChange` reports it.
 */
export function insertMark(mark: NewMark): Command {
  return (state, dispatch) => {
    const core = coreOf(state);
    if (!core || mark.text.length === 0) return false;
    if (dispatch) {
      const range = core.widen(selectionOf(state));
      const tr = state.tr.replace(posAt(state.doc, range.from), posAt(state.doc, range.to), sliceOf(mark.text, state.schema));
      const end = range.from + mark.text.length;
      tr.setSelection(TextSelection.create(tr.doc, posAt(tr.doc, end)));
      const added: Mark = { id: mark.id, kind: mark.kind, range: { from: range.from, to: end } };
      dispatch(tr.setMeta(quietmarkKey, { mark: added } satisfies QuietmarkMeta).scrollIntoView());
    }
    return true;
  };
}
