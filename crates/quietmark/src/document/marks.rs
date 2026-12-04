// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

//! Marks: ranges the app keeps whole, such as a pill that names a file.
//!
//! A mark's text is out of the Markdown: before the text reads, each of its
//! bytes reads as a byte that is neither space nor punctuation, so a `*` or
//! `[` in it styles nothing and offsets don't move. Its line breaks stay, so
//! the lines do too. Text typed at its edge lands outside it, an edit that
//! touches its inside takes the whole mark and its text, and the caret
//! steps over it.

use super::{Changed, Document};
use crate::{Change, Edit, Key, Range};

/// A range of the text the app keeps whole. The app says what it means and
/// how it looks, by its `kind`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Mark {
    pub id: String,
    pub range: Range,
    pub kind: String,
}

/// What each byte of a mark reads as. It is neither space nor punctuation,
/// so it opens, closes and continues nothing, and a mark reads as a word.
const MASK: u8 = 0x01;

impl Document {
    /// The marks, in text order.
    pub fn marks(&self) -> &[Mark] {
        &self.marks
    }

    /// Sets the marks, as an app does from what it saved. A mark that is
    /// empty, off the text, splits a character or overlaps an earlier one
    /// is left out. The text reads again if what the marks cover changed.
    pub fn set_marks(&mut self, marks: Vec<Mark>) -> Changed {
        let mut marks: Vec<Mark> = marks
            .into_iter()
            .filter(|mark| !mark.range.is_empty() && self.valid(mark.range))
            .collect();
        marks.sort_by_key(|mark| (mark.range.from, mark.range.to));
        let mut end = 0;
        marks.retain(|mark| {
            let keep = mark.range.from >= end;
            if keep {
                end = mark.range.to;
            }
            keep
        });
        let same = marks.len() == self.marks.len()
            && marks
                .iter()
                .zip(&self.marks)
                .all(|(new, old)| new.range == old.range);
        self.marks = marks;
        if same {
            return Changed::default();
        }
        self.masked = (!self.marks.is_empty()).then(|| mask(&self.text, &self.marks));
        let removed = self.blocks.len();
        self.read_all();
        Changed {
            at: 0,
            removed,
            added: self.blocks.len(),
            reread: Vec::new(),
        }
    }

    /// The selection with each end that falls inside a mark moved to the
    /// mark's nearer edge, or its end when both are as near.
    pub fn snap(&self, selection: Range) -> Range {
        let end = |at: usize| match self.inside(at) {
            Some(mark) if at - mark.range.from < mark.range.to - at => mark.range.from,
            Some(mark) => mark.range.to,
            None => at,
        };
        Range::new(end(selection.from), end(selection.to))
    }

    /// The range an edit of `range` replaces: `range` itself, widened over
    /// each mark whose inside it touches, since a mark goes whole. A view
    /// widens a change this way before it makes it, so its text and the
    /// document's stay the same.
    pub fn widen(&self, range: Range) -> Range {
        let mut widened = range;
        for mark in self.touched(range) {
            widened.from = widened.from.min(mark.range.from);
            widened.to = widened.to.max(mark.range.to);
        }
        widened
    }

    /// What Backspace, Delete or an arrow does at a mark's edge, which takes
    /// or steps over the whole mark.
    pub(super) fn mark_key(&self, selection: Range, key: Key) -> Option<Edit> {
        if !selection.is_empty() {
            return None;
        }
        let at = selection.from;
        let ending = || self.marks.iter().find(|mark| mark.range.to == at);
        let starting = || self.marks.iter().find(|mark| mark.range.from == at);
        let (mark, delete) = match key {
            Key::Backspace => (ending()?, true),
            Key::Delete => (starting()?, true),
            Key::Left => (ending()?, false),
            Key::Right => (starting()?, false),
            Key::Enter | Key::Tab | Key::ShiftTab => return None,
        };
        let range = mark.range;
        Some(if delete {
            Edit {
                changes: vec![Change {
                    range,
                    insert: String::new(),
                }],
                selection: Range::caret(range.from),
            }
        } else {
            let to = if key == Key::Left {
                range.from
            } else {
                range.to
            };
            Edit {
                changes: Vec::new(),
                selection: Range::caret(to),
            }
        })
    }

    /// Moves the marks through a change that replaces `range`, widened as
    /// [`Document::widen`] says, with `inserted` bytes: the ones after it
    /// shift, and the ones it touches go.
    pub(super) fn map_marks(&mut self, range: Range, inserted: usize) {
        if self.marks.is_empty() {
            return;
        }
        self.marks
            .retain(|mark| mark.range.to <= range.from || mark.range.from >= range.to);
        for mark in &mut self.marks {
            if mark.range.from >= range.to {
                mark.range.from = mark.range.from - range.len() + inserted;
                mark.range.to = mark.range.to - range.len() + inserted;
            }
        }
    }

    /// The mark `at` is strictly inside.
    fn inside(&self, at: usize) -> Option<&Mark> {
        self.touched(Range::caret(at)).next()
    }

    /// The marks whose inside `range` touches: those it overlaps, or the one
    /// an empty range is strictly inside.
    fn touched(&self, range: Range) -> impl Iterator<Item = &Mark> {
        let first = self
            .marks
            .partition_point(|mark| mark.range.to <= range.from);
        self.marks[first..]
            .iter()
            .take_while(move |mark| mark.range.from < range.to)
    }
}

/// `text` with each byte of each mark but a line break masked.
fn mask(text: &str, marks: &[Mark]) -> String {
    let mut bytes = text.as_bytes().to_vec();
    for mark in marks {
        for byte in &mut bytes[mark.range.from..mark.range.to] {
            if !matches!(*byte, b'\n' | b'\r') {
                *byte = MASK;
            }
        }
    }
    // Every masked byte is ASCII, and a mark covers whole characters.
    String::from_utf8(bytes).unwrap_or_else(|_| text.to_owned())
}
