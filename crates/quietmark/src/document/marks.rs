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

use super::{BlockLook, Changed, Document};
use crate::look::MASK;
use crate::{Change, Edit, Key, Range};

/// A range of the text the app keeps whole. The app says what it means and
/// how it looks, by its `kind`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Mark {
    pub id: String,
    pub range: Range,
    pub kind: String,
}

impl Document {
    /// The marks, in text order.
    pub fn marks(&self) -> &[Mark] {
        &self.marks
    }

    /// Sets the marks, as an app does from what it saved. A mark that is
    /// empty, off the text, splits a character or overlaps an earlier one
    /// is left out. The blocks around what the marks now cover differently
    /// read again, as an edit there would read them.
    ///
    /// Each block that a mark which came or went touches is in what this
    /// returns, even if it reads as it did, as a mark over plain words
    /// does: in the added run if it now starts or ends elsewhere, and in
    /// `reread` if not. A mark came or went unless one with the same id,
    /// range and kind was there before and is still. So a view that draws
    /// marks can redraw only the blocks this names.
    pub fn set_marks(&mut self, marks: Vec<Mark>) -> Changed {
        let marks = self.cleaned(marks);
        let old = std::mem::replace(&mut self.marks, marks);
        let changed = self.mask_anew(&old);
        self.reread_marked(&old, changed)
    }

    /// Reads again the blocks around what the marks, `old` before, now
    /// mask differently.
    fn mask_anew(&mut self, old: &[Mark]) -> Changed {
        let same = old.len() == self.marks.len()
            && (old.iter())
                .zip(&self.marks)
                .all(|(old, new)| old.range == new.range);
        if same {
            return Changed::default();
        }
        let masked = (!self.marks.is_empty()).then(|| mask(&self.text, &self.marks));
        let reads = masked.as_deref().unwrap_or(&self.text);
        let groups = self.differing(self.source(), reads);
        let parts: Vec<(Range, String)> = (groups.iter())
            .map(|range| (*range, reads[range.from..range.to].to_owned()))
            .collect();
        // Each part reads as an edit that puts back the same text, masked
        // anew, while the rest of the text reads as it did. With one part,
        // its change is the answer, trimmed to the blocks that start or end
        // elsewhere. With more, comparing the blocks gives the answer, so
        // no part pays for trimming that finely.
        self.masked.get_or_insert_with(|| self.text.clone());
        let before = (parts.len() > 1).then(|| self.blocks.clone());
        let one = before.is_none();
        let mut changed = Changed::default();
        for (range, reads) in parts {
            let insert = self.text[range.from..range.to].to_owned();
            changed = self.splice_read(range, &insert, Some(reads), one);
        }
        self.masked = masked;
        match before {
            Some(before) => compare(&before, &self.blocks),
            None => changed,
        }
    }

    /// `changed` with each block outside its added run that a mark of
    /// `old` or of the marks now, but not of both, touches added to
    /// `reread`, and with `at` at 0 when nothing was added or removed, so
    /// marks read in one part or in several give the same answer.
    fn reread_marked(&self, old: &[Mark], mut changed: Changed) -> Changed {
        let run = changed.at..changed.at + changed.added;
        let kept = |mark: &Mark, marks: &[Mark]| {
            (marks.binary_search_by_key(&mark.range.from, |other| other.range.from))
                .is_ok_and(|index| marks[index] == *mark)
        };
        let gone = old.iter().filter(|mark| !kept(mark, &self.marks));
        let came = self.marks.iter().filter(|mark| !kept(mark, old));
        for mark in gone.chain(came) {
            let first = (self.blocks).partition_point(|block| block.range.to <= mark.range.from);
            let touched = (self.blocks[first..].iter())
                .take_while(|block| block.range.from < mark.range.to)
                .count();
            (changed.reread).extend((first..first + touched).filter(|index| !run.contains(index)));
        }
        changed.reread.sort_unstable();
        changed.reread.dedup();
        if changed.removed == 0 && changed.added == 0 {
            changed.at = 0;
        }
        changed
    }

    /// The marks of `marks` a document can hold, in text order: none empty,
    /// off the text, splitting a character or overlapping an earlier one.
    pub(super) fn cleaned(&self, marks: Vec<Mark>) -> Vec<Mark> {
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
        marks
    }

    /// The ranges where what reads differs between `old` and `new`, two
    /// maskings of the text. Ranges in the same block or the next go as
    /// one, since an edit reads the blocks around it anyway.
    fn differing(&self, old: &str, new: &str) -> Vec<Range> {
        let (old, new) = (old.as_bytes(), new.as_bytes());
        let mut ranges: Vec<Range> = Vec::new();
        let mut at = 0;
        while at < old.len() {
            if old[at] == new[at] {
                at += 1;
                continue;
            }
            let from = at;
            while at < old.len() && old[at] != new[at] {
                at += 1;
            }
            // What differs is a mark's whole characters, so both ends are
            // on character boundaries.
            let range = Range::new(from, at);
            match ranges.last_mut() {
                Some(last) if range.from <= self.next_block_end(last.to) => last.to = range.to,
                _ => ranges.push(range),
            }
        }
        ranges
    }

    /// The end of the block after the one that holds or follows `at`.
    fn next_block_end(&self, at: usize) -> usize {
        let index = self.blocks.partition_point(|block| block.range.to < at);
        self.blocks
            .get(index + 1)
            .map_or(self.text.len(), |block| block.range.to)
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

/// The change from `old` blocks to `new` ones over the same text: the run
/// between the blocks at either end that start and end as they did, and
/// those of them that read differently.
fn compare(old: &[BlockLook], new: &[BlockLook]) -> Changed {
    let same = |before: &BlockLook, after: &BlockLook| {
        before.range == after.range && before.line == after.line
    };
    let mut reread = Vec::new();
    let mut at = 0;
    while at < old.len() && at < new.len() && same(&old[at], &new[at]) {
        if old[at].look != new[at].look {
            reread.push(at);
        }
        at += 1;
    }
    let (mut removed, mut added) = (old.len() - at, new.len() - at);
    while removed > 0 && added > 0 && same(&old[at + removed - 1], &new[at + added - 1]) {
        if old[at + removed - 1].look != new[at + added - 1].look {
            reread.push(at + added - 1);
        }
        removed -= 1;
        added -= 1;
    }
    reread.sort_unstable();
    Changed {
        at,
        removed,
        added,
        reread,
    }
}

/// `text` with each byte of each mark but a line break masked.
pub(super) fn mask(text: &str, marks: &[Mark]) -> String {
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
