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

    /// Replaces `selection` with `text` as a mark of `id` and `kind`, as a
    /// view's `insertMark` does. The selection widens over the marks it
    /// touches first, as [`Document::replace`] says, so the new mark starts
    /// at [`Document::widen`]'s start and a caret after it goes there plus
    /// the text's length. Empty text, or a selection off the text, changes
    /// nothing.
    pub fn insert_mark(&mut self, selection: Range, id: &str, kind: &str, text: &str) -> Changed {
        if text.is_empty() || !self.valid(selection) {
            return Changed::default();
        }
        let range = self.widen(selection);
        let mut marks = self.mapped_marks(&[(range, text.len())]);
        let at = marks.partition_point(|mark| mark.range.from < range.from);
        marks.insert(
            at,
            Mark {
                id: id.to_owned(),
                range: Range::new(range.from, range.from + text.len()),
                kind: kind.to_owned(),
            },
        );
        self.splice(range, text, marks)
    }

    /// The marks after changes that each replace a range, already widened
    /// as [`Document::widen`] says and in order, with so many bytes: the
    /// ones a change touches go, and the rest move by what changed before
    /// them.
    pub(super) fn mapped_marks(&self, changes: &[(Range, usize)]) -> Vec<Mark> {
        let mut marks = Vec::with_capacity(self.marks.len());
        let mut changes = changes.iter().peekable();
        let mut shift: isize = 0;
        for mark in &self.marks {
            while let Some((range, inserted)) =
                changes.next_if(|(range, _)| range.to <= mark.range.from)
            {
                // A change that ends where the mark starts, such as text
                // typed at its start, is before it.
                shift += *inserted as isize - range.len() as isize;
            }
            let touched = changes
                .peek()
                .is_some_and(|(range, _)| range.from < mark.range.to);
            if touched {
                continue;
            }
            let moved = |at: usize| at.wrapping_add_signed(shift);
            marks.push(Mark {
                range: Range::new(moved(mark.range.from), moved(mark.range.to)),
                ..mark.clone()
            });
        }
        marks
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
    mask_part(text, 0, marks)
}

/// `part`, which starts at `at` in a text with `marks`, with each byte of
/// each mark but a line break masked.
pub(super) fn mask_part(part: &str, at: usize, marks: &[Mark]) -> String {
    let end = at + part.len();
    let mut bytes = part.as_bytes().to_vec();
    let first = marks.partition_point(|mark| mark.range.to <= at);
    for mark in marks[first..]
        .iter()
        .take_while(|mark| mark.range.from < end)
    {
        let from = mark.range.from.max(at) - at;
        let to = mark.range.to.min(end) - at;
        for byte in &mut bytes[from..to] {
            if !matches!(*byte, b'\n' | b'\r') {
                *byte = MASK;
            }
        }
    }
    // Every masked byte is ASCII, and a mark covers whole characters.
    String::from_utf8(bytes).unwrap_or_else(|_| part.to_owned())
}
