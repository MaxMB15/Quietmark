// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

//! A text being edited, read block by block.
//!
//! Reading a whole note again on every keystroke costs more the longer it
//! gets, and a phone feels it first. A document splits its text into
//! blocks at blank lines and keeps each block's look, so a change reads
//! again only the blocks it touched, plus any whose look depends on what
//! changed, such as a footnote's number or a link's definition.
//!
//! Views keep one document per editor and give it every change. They draw
//! from [`Document::blocks`], and after a change they draw again only the
//! blocks [`Changed`] names.

use crate::{Edit, Key, Look, Options, Range};

/// A text and the look of each of its blocks.
#[derive(Clone, Debug)]
pub struct Document {
    text: String,
    options: Options,
    blocks: Vec<BlockLook>,
}

/// One block's look, counted from the block's start: offsets from
/// `range.from` and lines from `line`.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct BlockLook {
    /// Where the block is in the text, without the blank lines around it.
    pub range: Range,
    /// The text's line the block starts on.
    pub line: usize,
    pub look: Look,
}

/// Which blocks a change drew differently, by their index in
/// [`Document::blocks`]. The blocks from `at` up to `at + removed` before
/// the change are gone, and the ones from `at` up to `at + added` after it
/// stand in their place. The blocks in `reread` kept their text but read
/// differently, because a definition or a footnote's number moved.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Changed {
    pub at: usize,
    pub removed: usize,
    pub added: usize,
    /// Indexes after the change, in order, none of them in the added run.
    pub reread: Vec<usize>,
}

impl Document {
    pub fn new(text: &str, options: Options) -> Self {
        let mut document = Self {
            text: String::new(),
            options,
            blocks: Vec::new(),
        };
        document.set_text(text);
        document
    }

    pub fn text(&self) -> &str {
        &self.text
    }

    pub fn options(&self) -> &Options {
        &self.options
    }

    /// The blocks in text order. Text that is only blank lines has none.
    pub fn blocks(&self) -> &[BlockLook] {
        &self.blocks
    }

    /// The whole text's look, with offsets and lines from the text's start,
    /// for views that draw everything at once and for tests.
    pub fn look(&self) -> Look {
        // Stand-in until block reading lands: one parse of the whole text.
        crate::look(&self.text, &self.options)
    }

    /// Replaces the whole text and reads it all again.
    pub fn set_text(&mut self, text: &str) -> Changed {
        let removed = self.blocks.len();
        self.text = text.to_owned();
        self.blocks = self.read_all();
        Changed {
            at: 0,
            removed,
            added: self.blocks.len(),
            reread: Vec::new(),
        }
    }

    /// Reads the whole text again with other options.
    pub fn set_options(&mut self, options: Options) -> Changed {
        self.options = options;
        let text = std::mem::take(&mut self.text);
        self.set_text(&text)
    }

    /// Replaces `range` with `insert`. A range past the text's end or off a
    /// character's boundary changes nothing and returns an empty change.
    pub fn replace(&mut self, range: Range, insert: &str) -> Changed {
        if !self.valid(range) {
            return Changed::default();
        }
        let mut text = std::mem::take(&mut self.text);
        text.replace_range(range.from..range.to, insert);
        self.set_text(&text)
    }

    /// Applies an edit from [`Document::key`] or [`Document::toggle_task`].
    pub fn apply(&mut self, edit: &Edit) -> Changed {
        let text = edit.apply(&self.text);
        self.set_text(&text)
    }

    /// What a key does at `selection`, as [`crate::key`] says for the whole
    /// text.
    pub fn key(&self, selection: Range, key: Key) -> Option<Edit> {
        crate::key(&self.text, selection, key)
    }

    /// Ticks or clears the task box on the line holding `at`, as
    /// [`crate::toggle_task`] says for the whole text.
    pub fn toggle_task(&self, at: usize) -> Option<Edit> {
        crate::toggle_task(&self.text, at)
    }

    fn valid(&self, range: Range) -> bool {
        range.from <= range.to
            && range.to <= self.text.len()
            && self.text.is_char_boundary(range.from)
            && self.text.is_char_boundary(range.to)
    }

    // Stand-in until block reading lands: the whole text as one block.
    fn read_all(&self) -> Vec<BlockLook> {
        if self.text.trim().is_empty() {
            return Vec::new();
        }
        vec![BlockLook {
            range: Range::new(0, self.text.len()),
            line: 0,
            look: crate::look(&self.text, &self.options),
        }]
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_change_is_read_into_the_look() {
        let mut document = Document::new("one", Options::note());
        document.replace(Range::new(0, 3), "**one**");
        assert_eq!(document.text(), "**one**");
        assert_eq!(document.look(), crate::look("**one**", &Options::note()));
    }

    #[test]
    fn a_range_off_the_text_changes_nothing() {
        let mut document = Document::new("é", Options::note());
        assert_eq!(document.replace(Range::new(1, 1), "x"), Changed::default());
        assert_eq!(document.replace(Range::new(0, 9), "x"), Changed::default());
        assert_eq!(document.text(), "é");
    }
}
