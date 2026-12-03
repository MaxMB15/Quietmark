// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

use crate::Range;

/// A key that means something in Markdown. Typing a character is never one:
/// it inserts what was typed, and the look does the rest.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Key {
    Enter,
    Tab,
    ShiftTab,
    Backspace,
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
/// Markdown gives it no meaning and the view does what it always does.
pub fn key(text: &str, selection: Range, key: Key) -> Option<Edit> {
    let _ = (text, selection, key);
    None
}

/// Ticks or unticks the task on the line holding `at`, changing only the
/// character in its box.
pub fn toggle_task(text: &str, at: usize) -> Option<Edit> {
    let _ = (text, at);
    None
}

#[cfg(test)]
mod tests {
    use super::{Change, Edit};
    use crate::Range;

    #[test]
    fn applies_changes_in_order() {
        let edit = Edit {
            changes: vec![
                Change {
                    range: Range::new(0, 0),
                    insert: "  ".into(),
                },
                Change {
                    range: Range::new(7, 8),
                    insert: "x".into(),
                },
            ],
            selection: Range::caret(0),
        };
        assert_eq!(edit.apply("- milk\n- eggs"), "  - milk\nx eggs");
    }
}
