// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

//! What a key does where the Markdown gives it a meaning. The parse says
//! which list item, task or quote holds the caret, and the edit changes
//! only the bytes it must: no renumbering, re-padding or reformatting.

mod backspace;
mod doc;
mod enter;
mod indent;
mod prefix;
mod toggle;

use crate::Range;
use doc::Doc;

/// A key that means something in Markdown. Typing a character is never one:
/// it inserts what was typed, and the look does the rest.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Key {
    Enter,
    Tab,
    ShiftTab,
    Backspace,
    /// Deletes forward. Only a [`crate::Mark`] gives it a meaning.
    Delete,
    /// The arrows, which step over a [`crate::Mark`] in one press.
    Left,
    Right,
}

/// One replacement, by its range in the text before the edit.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Change {
    pub range: Range,
    pub insert: String,
}

/// What a key does: changes that don't overlap, in text order, and where
/// the selection goes in the text after them.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Edit {
    pub changes: Vec<Change>,
    pub selection: Range,
}

impl Edit {
    /// The text after the edit.
    pub fn apply(&self, text: &str) -> String {
        let mut out = String::with_capacity(text.len() + 16);
        let mut at = 0;
        for change in &self.changes {
            out.push_str(&text[at..change.range.from]);
            out.push_str(&change.insert);
            at = change.range.to;
        }
        out.push_str(&text[at..]);
        out
    }
}

/// What `key` does with the selection at `selection`, or `None` where the
/// Markdown gives it no meaning and the view does what it always does. A
/// selection that runs backwards or splits a character gets `None` too.
pub fn key(text: &str, selection: Range, key: Key) -> Option<Edit> {
    let valid = selection.from <= selection.to
        && text.is_char_boundary(selection.from)
        && text.is_char_boundary(selection.to);
    // Backspace with a selection deletes it, as it does in any text box.
    let marks_only = matches!(key, Key::Delete | Key::Left | Key::Right);
    if !valid || marks_only || (key == Key::Backspace && !selection.is_empty()) {
        return None;
    }
    let doc = Doc::new(text)?;
    match key {
        Key::Enter => enter::enter(&doc, selection),
        Key::Tab => indent::indent(&doc, selection, false),
        Key::ShiftTab => indent::indent(&doc, selection, true),
        Key::Backspace => backspace::backspace(&doc, selection.from),
        Key::Delete | Key::Left | Key::Right => None,
    }
}

/// Ticks or unticks the task on the line holding `at`, changing only the
/// character in its box.
pub fn toggle_task(text: &str, at: usize) -> Option<Edit> {
    if !text.is_char_boundary(at) {
        return None;
    }
    toggle::toggle(&Doc::new(text)?, at)
}

/// Whether the parser can't read `text`, so no key does anything in it.
#[cfg(test)]
pub(crate) fn unreadable(text: &str) -> bool {
    Doc::new(text).is_none()
}

#[cfg(test)]
mod tests;
