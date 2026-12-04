// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

//! The keys and the task box, read from the blocks around the selection
//! rather than the whole text.
//!
//! What a key does depends only on the quotes and list items that hold the
//! selection's lines, and those never reach past a blank line followed by a
//! line that starts in the first column, which is where a block starts. So
//! the keys parse the selection's blocks, the block before them, where the
//! item before the selection's own may be, and the first line after them,
//! which says whether an item goes on below. Most keystrokes need less: a
//! key outside any list or quote does what it does in any text box, which
//! a look at the lines' first characters can tell without a parse.
//!
//! When the block before the parsed part ends inside a list item, the line
//! that starts the part ends that item, and the parser then reads the line
//! after it differently, so the part is parsed after a list item of its own
//! that does the same.

use std::borrow::Cow;

use super::Document;
use crate::look::held_lead;
use crate::{Change, Edit, Key, Range};

/// The bytes a line's prefix can be made of up to where Backspace takes
/// off a list item's marker, a task's box or a quote's mark.
const PREFIX_BYTES: &[u8] = b" \t\r\x0b\x0c>-*+0123456789.)[]xX";

impl Document {
    /// What a key does at `selection`, as [`crate::key`] says for the whole
    /// text.
    pub fn key(&self, selection: Range, key: Key) -> Option<Edit> {
        let text = self.source();
        let valid = selection.from <= selection.to
            && text.is_char_boundary(selection.from)
            && text.is_char_boundary(selection.to);
        if !valid {
            return None;
        }
        if let Some(edit) = self.mark_key(selection, key) {
            return Some(edit);
        }
        if matches!(key, Key::Delete | Key::Left | Key::Right)
            || (key == Key::Backspace && !selection.is_empty())
        {
            return None;
        }
        // Enter over a selection reads the text without it, which can join
        // the lines on both sides of it to a list item above.
        let joins = key == Key::Enter && !selection.is_empty();
        if !joins && !self.held(selection) {
            return None;
        }
        if key == Key::Backspace && !takes_off(text, selection.from) {
            return None;
        }
        let (window, lead) = self.window(selection, joins);
        let part = with_lead(lead, &text[window.from..window.to]);
        let base = lead.len();
        let inside = Range::new(
            selection.from - window.from + base,
            selection.to - window.from + base,
        );
        let edit = crate::key(&part, inside, key)?;
        moved(edit, window.from, base).or_else(|| crate::key(text, selection, key))
    }

    /// Ticks or clears the task box on the line holding `at`, as
    /// [`crate::toggle_task`] says for the whole text.
    pub fn toggle_task(&self, at: usize) -> Option<Edit> {
        let text = self.source();
        if !text.is_char_boundary(at) {
            return None;
        }
        // A position inside a `\r\n` counts as the line it ends.
        let bytes = text.as_bytes();
        let probe = if at > 0 && bytes[at - 1] == b'\r' && bytes.get(at) == Some(&b'\n') {
            at - 1
        } else {
            at
        };
        let start = text[..probe].rfind(['\n', '\r']).map_or(0, |end| end + 1);
        let end = text[probe..]
            .find(['\n', '\r'])
            .map_or(text.len(), |end| probe + end);
        if !text[start..end].contains('[') || !self.held(Range::caret(at)) {
            return None;
        }
        let (window, lead) = self.window(Range::caret(at), false);
        let part = with_lead(lead, &text[window.from..window.to]);
        let base = lead.len();
        let edit = crate::toggle_task(&part, at - window.from + base)?;
        moved(edit, window.from, base).or_else(|| crate::toggle_task(text, at))
    }

    /// Whether a quote, a list item or a footnote could hold any line the
    /// selection touches: some line from the start of the block holding
    /// its start through the line holding its end starts, past spaces and
    /// tabs, with a list item's marker, a quote's mark or a footnote's
    /// label. Such a container starts on a line of its own block.
    fn held(&self, selection: Range) -> bool {
        let text = self.source();
        let holding = self
            .blocks
            .partition_point(|block| block.range.from <= selection.from);
        let start = holding
            .checked_sub(1)
            .map_or(0, |index| self.blocks[index].range.from);
        let end = text[selection.to..]
            .find('\n')
            .map_or(text.len(), |end| selection.to + end);
        text[start..end].split(['\n', '\r']).any(|line| {
            line.trim_start_matches([' ', '\t'])
                .bytes()
                .next()
                .is_some_and(|byte| {
                    matches!(byte, b'-' | b'*' | b'+' | b'>' | b'[') || byte.is_ascii_digit()
                })
        })
    }

    /// The part of the text the keys parse for `selection`: from the line
    /// before the block before the selection's, when the selection's block
    /// starts with a list item that may go on a list there, else before the
    /// selection's own block, up to the end of the first line of the block
    /// after it. `joins` takes the block before a selection that starts at
    /// a block's start, since without the selection the lines after it can
    /// go on that block. With it comes the lead to parse it after.
    fn window(&self, selection: Range, joins: bool) -> (Range, &'static str) {
        let text = self.source();
        let bytes = text.as_bytes();
        let blocks = &self.blocks;
        let holding = blocks.partition_point(|block| {
            block.range.from < selection.from || (!joins && block.range.from == selection.from)
        });
        let mut anchor = holding.checked_sub(1);
        if let Some(index) = anchor
            && index > 0
            && bytes
                .get(blocks[index].range.from)
                .is_some_and(|&byte| matches!(byte, b'-' | b'*' | b'+') || byte.is_ascii_digit())
        {
            anchor = Some(index - 1);
        }
        let (mut start, mut lead) = match anchor {
            None | Some(0) => (0, ""),
            Some(index) => {
                // A block starts after a line break, and the line before it
                // is a blank one.
                let from = blocks[index].range.from;
                let start = text[..from.saturating_sub(1)]
                    .rfind('\n')
                    .map_or(0, |end| end + 1);
                let lead = if self.held[index - 1] {
                    held_lead(&text[from..])
                } else {
                    ""
                };
                (start, lead)
            }
        };
        // The keys always read `$$` as a formula block, which runs past
        // blank lines, but a text read without math doesn't split around
        // one, so its blocks can't say where such a block ends.
        if start > 0 && !self.options.math && text[..start].contains("$$") {
            start = 0;
            lead = "";
        }
        let next = blocks.partition_point(|block| block.range.from <= selection.to);
        let end = blocks.get(next).map_or(text.len(), |block| {
            let from = block.range.from;
            text[from..].find('\n').map_or(text.len(), |end| from + end)
        });
        (Range::new(start, end), lead)
    }
}

/// The part of the text a key parses, after its lead.
fn with_lead<'a>(lead: &str, part: &'a str) -> Cow<'a, str> {
    if lead.is_empty() {
        Cow::Borrowed(part)
    } else {
        Cow::Owned(format!("{lead}{part}"))
    }
}

/// Whether Backspace at `at` could take off a prefix: what comes before it
/// on its line could all be one, or holds a footnote's label.
fn takes_off(text: &str, at: usize) -> bool {
    let start = text[..at].rfind(['\n', '\r']).map_or(0, |end| end + 1);
    let before = &text[start..at];
    before.contains("[^") || before.bytes().all(|byte| PREFIX_BYTES.contains(&byte))
}

/// An edit made in the text from `at` on, parsed after a lead of `base`
/// bytes, moved to the whole text. `None` if it reaches into the lead,
/// which no key does to a list item before the selection's block.
fn moved(edit: Edit, at: usize, base: usize) -> Option<Edit> {
    let shift = |range: Range| {
        (range.from >= base).then(|| Range::new(range.from - base + at, range.to - base + at))
    };
    let changes = edit
        .changes
        .into_iter()
        .map(|change| {
            shift(change.range).map(|range| Change {
                range,
                insert: change.insert,
            })
        })
        .collect::<Option<_>>()?;
    Some(Edit {
        changes,
        selection: shift(edit.selection)?,
    })
}
