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

mod kept;
mod keys;
mod marks;
mod split;
#[cfg(test)]
mod tests;

use std::collections::{HashMap, HashSet};
use std::ops::Range as Indexes;

use crate::look::{self as reading, Labels, Read, could_use, identifier};
use crate::{
    BlockKind, Definitions, Edit, Fence, FenceCode, Glyph, LineLook, Link, LinkDefinition, Look,
    Marker, NoteDefinition, Options, Range, Row, Span, Table,
};
use kept::{Keep, Kept, KeptRead};
pub use marks::Mark;
use split::{Piece, Split};

/// How many times a block that reads as open takes in one more piece before
/// it takes twice as many each time.
const ONE_AT_A_TIME: u32 = 8;

/// A text and the look of each of its blocks.
#[derive(Clone, Debug)]
pub struct Document {
    text: String,
    options: Options,
    blocks: Vec<BlockLook>,
    /// Each block's footnote calls as its read found them, each with
    /// whether it's in a footnote's own text. Together they number the
    /// footnotes.
    calls: Vec<Vec<(String, bool)>>,
    /// Whether each block ends inside a list item or a footnote that the
    /// next block's first line ends, which the next block reads after.
    held: Vec<bool>,
    /// The first definition of each identifier across the blocks.
    defined: Definitions,
    /// The definitions written out for each block to read after, so a
    /// reference finds a definition in another block.
    labels: Labels,
    /// Each footnote's number across the whole text.
    numbers: HashMap<String, u32>,
    /// How many of each ASCII byte the text holds, which picks the stand-in
    /// for a `$` that isn't math without reading the whole text.
    counts: [usize; 128],
    /// That stand-in.
    dollar: Option<u8>,
    /// The reads of blocks a change took away while their text stayed, for
    /// when it splits the same way again.
    kept: Kept,
    /// The marks, in text order, none overlapping another.
    marks: Vec<Mark>,
    /// The text with each mark's bytes masked, which is what reads, or
    /// `None` while there are no marks.
    masked: Option<String>,
}

/// One block's look, counted from the block's start: offsets from
/// `range.from` and lines from `line`.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct BlockLook {
    /// Where the block is in the text, without the blank lines around it.
    /// A block that nothing closes, such as a fence with no closing line,
    /// runs to the text's end, blank lines and all, as its code does.
    pub range: Range,
    /// The text's line the block starts on.
    pub line: usize,
    pub look: Look,
}

/// Which blocks a change drew differently, by their index in
/// [`Document::blocks`]. The blocks from `at` up to `at + removed` before
/// the change are gone, and the ones from `at` up to `at + added` after it
/// stand in their place. The blocks in `reread` kept their text but read
/// differently, because a definition or a footnote's number moved, or,
/// from [`Document::set_marks`], a mark on them came or went.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Changed {
    pub at: usize,
    pub removed: usize,
    pub added: usize,
    /// Indexes after the change, in order, none of them in the added run.
    pub reread: Vec<usize>,
}

/// The blocks read from one place on, and the old block they met there.
#[derive(Default)]
struct Run {
    blocks: Vec<BlockLook>,
    calls: Vec<Vec<(String, bool)>>,
    held: Vec<bool>,
    /// The index of the old block that starts where the next new one would,
    /// from which the old blocks still hold.
    met: Option<usize>,
    /// The blocks taken from kept reads, by their index in the run, each
    /// with the definitions its read was made after.
    taken: Vec<(usize, String)>,
}

impl Document {
    pub fn new(text: &str, options: Options) -> Self {
        let mut document = Self::unread(text, options);
        document.read_all();
        document
    }

    /// A document of `text` with `marks`, taken as [`Document::set_marks`]
    /// takes them, but reading the text once rather than twice.
    pub fn with_marks(text: &str, options: Options, marks: Vec<Mark>) -> Self {
        let mut document = Self::unread(text, options);
        document.marks = document.cleaned(marks);
        document.masked = (!document.marks.is_empty()).then(|| marks::mask(text, &document.marks));
        document.read_all();
        document
    }

    /// A document of `text` with nothing read yet.
    fn unread(text: &str, options: Options) -> Self {
        Self {
            text: text.to_owned(),
            options,
            blocks: Vec::new(),
            calls: Vec::new(),
            held: Vec::new(),
            defined: Definitions::default(),
            labels: Labels::default(),
            numbers: HashMap::new(),
            counts: [0; 128],
            dollar: None,
            kept: Kept::default(),
            marks: Vec::new(),
            masked: None,
        }
    }

    pub fn text(&self) -> &str {
        &self.text
    }

    /// What reads: the text, with any marks masked.
    fn source(&self) -> &str {
        self.masked.as_deref().unwrap_or(&self.text)
    }

    /// The text from `from` to `to` as written, when a mark there makes it
    /// differ from what reads.
    fn written(&self, from: usize, to: usize) -> Option<&str> {
        let masked = self.masked.as_deref()?;
        let written = &self.text[from..to];
        (masked[from..to] != *written).then_some(written)
    }

    pub fn options(&self) -> &Options {
        &self.options
    }

    /// The blocks in text order. Text that is only blank lines has none.
    pub fn blocks(&self) -> &[BlockLook] {
        &self.blocks
    }

    /// The whole text's look, with offsets and lines from the text's start,
    /// for views that draw everything at once and for tests. It's what
    /// [`crate::look`] reads from the whole text.
    pub fn look(&self) -> Look {
        let mut look = Look::default();
        for block in &self.blocks {
            place(&mut look, &block.look, block.range.from, block.line);
        }
        look.defines = self.defined.clone();
        look
    }

    /// Replaces the whole text and reads it all again. The marks go, since
    /// nothing says where they'd be in it.
    pub fn set_text(&mut self, text: &str) -> Changed {
        let removed = self.blocks.len();
        text.clone_into(&mut self.text);
        self.marks.clear();
        self.masked = None;
        self.read_all();
        Changed {
            at: 0,
            removed,
            added: self.blocks.len(),
            reread: Vec::new(),
        }
    }

    /// Reads the whole text again with other options.
    pub fn set_options(&mut self, options: Options) -> Changed {
        let removed = self.blocks.len();
        self.options = options;
        self.read_all();
        Changed {
            at: 0,
            removed,
            added: self.blocks.len(),
            reread: Vec::new(),
        }
    }

    /// Replaces `range` with `insert`. A range past the text's end or off a
    /// character's boundary changes nothing and returns an empty change. A
    /// range that touches a mark's inside widens over the whole mark, as
    /// [`Document::widen`] says, and the mark goes.
    ///
    /// The blocks read again from the one before the change's line until a
    /// new block would start where an old one did after the change, since
    /// from there the text, and so its blocks, are as they were. The blocks
    /// after that only move.
    pub fn replace(&mut self, range: Range, insert: &str) -> Changed {
        if !self.valid(range) || (range.is_empty() && insert.is_empty()) {
            return Changed::default();
        }
        let range = self.widen(range);
        let marks = self.mapped_marks(&[(range, insert.len())]);
        self.splice(range, insert, marks)
    }

    /// Replaces `range`, already widened over the marks it touches, with
    /// `insert`, and takes `marks` as the marks after it.
    fn splice(&mut self, range: Range, insert: &str, marks: Vec<Mark>) -> Changed {
        // The new text's marks mask what it reads, and only the inserted
        // bytes can differ from the masked text before.
        let masked_insert = if marks.is_empty() {
            None
        } else {
            self.masked.get_or_insert_with(|| self.text.clone());
            Some(marks::mask_part(insert, range.from, &marks))
        };
        self.marks = marks;
        self.splice_read(range, insert, masked_insert, false)
    }

    /// Replaces `range` with `insert`, which reads as `masked_insert`, or
    /// as itself with no marks left, and reads the blocks it changed. With
    /// `same_text`, `insert` is the text it replaces and only its masking
    /// changed, so a block that starts and ends as it did kept its text even
    /// where the change touches it.
    fn splice_read(
        &mut self,
        range: Range,
        insert: &str,
        masked_insert: Option<String>,
        same_text: bool,
    ) -> Changed {
        // A change on a block's first line can join it to the block before,
        // as an indent or a deleted blank line does, so the reading starts
        // at the block before that line.
        let line_start = self.text[..range.from].rfind('\n').map_or(0, |at| at + 1);
        let before = self
            .blocks
            .partition_point(|block| block.range.from < line_start);
        let at = before.saturating_sub(1);
        let (start, line) = match before {
            0 => (0, 0),
            _ => (self.blocks[at].range.from, self.blocks[at].line),
        };
        let after_held = at > 0 && self.held[at - 1];

        let source = self.masked.as_deref().unwrap_or(&self.text);
        let removed_text = &source[range.from..range.to];
        let lines_removed = removed_text.bytes().filter(|&byte| byte == b'\n').count();
        let lines_added = insert.bytes().filter(|&byte| byte == b'\n').count();
        let reads = masked_insert.as_deref().unwrap_or(insert);
        for byte in removed_text.bytes().filter(u8::is_ascii) {
            let count = &mut self.counts[usize::from(byte)];
            *count = count.saturating_sub(1);
        }
        for byte in reads.bytes().filter(u8::is_ascii) {
            let count = &mut self.counts[usize::from(byte)];
            *count = count.saturating_add(1);
        }
        self.text.replace_range(range.from..range.to, insert);
        match (&mut self.masked, &masked_insert) {
            (Some(masked), Some(reads)) => masked.replace_range(range.from..range.to, reads),
            _ => self.masked = None,
        }
        let old_dollar = self.dollar;
        self.dollar = reading::stand_in_of(&self.counts);

        let shift = Shift {
            edit: range,
            inserted: insert.len(),
            lines_removed,
            lines_added,
        };
        let edit_end = range.from + insert.len();
        let mut kept = std::mem::take(&mut self.kept);
        let (blocks, held) = (&self.blocks, &self.held);
        let run = self.read_run(&mut kept, start, line, after_held, |from, after_held| {
            if from < edit_end {
                return None;
            }
            let old = from - insert.len() + range.len();
            let index = at + blocks[at..].partition_point(|block| block.range.from < old);
            // The old block there holds only if it read after a block that
            // ended as the new one before it does.
            let read_after = index > 0 && held[index - 1];
            blocks
                .get(index)
                .is_some_and(|block| block.range.from == old && read_after == after_held)
                .then_some(index)
        });

        let end = run.met.unwrap_or(self.blocks.len());
        let added = run.blocks.len();
        let taken: Vec<(usize, String)> = run
            .taken
            .into_iter()
            .map(|(index, prefix)| (at + index, prefix))
            .collect();
        let mut old: Vec<BlockLook> = self.blocks.splice(at..end, run.blocks).collect();
        let mut old_calls: Vec<Vec<(String, bool)>> =
            self.calls.splice(at..end, run.calls).collect();
        let old_held: Vec<bool> = self.held.splice(at..end, run.held).collect();
        for block in &mut self.blocks[at + added..] {
            shift.apply(block);
        }
        let mut keep = self.keepable(&old, &old_held, after_held, &shift, old_dollar);
        let run = at..at + added;
        let reread = self.settle(run.clone(), &old, &old_calls, old_dollar, &taken);
        let changed = trim(&old, &self.blocks, run, &shift, reread, same_text);
        for (index, block) in &mut keep {
            block.read.look = std::mem::take(&mut old[*index].look);
            block.read.calls = std::mem::take(&mut old_calls[*index]);
        }
        kept.keep(
            keep.into_iter().map(|(_, block)| block).collect(),
            2 * self.text.len(),
        );
        self.kept = kept;
        changed
    }

    /// The old blocks after a change whose reads still hold, each by its
    /// index in `old`, without its look and calls, which go with it once
    /// the change no longer needs them. Their text and what follows it are
    /// where the change moved them, and they read with the definitions and
    /// the stand-in from before the change. A block too long to parse reads
    /// fast as it is, and one at the text's end may have read as open.
    fn keepable(
        &self,
        old: &[BlockLook],
        old_held: &[bool],
        after_held: bool,
        shift: &Shift,
        old_dollar: Option<u8>,
    ) -> Vec<(usize, Keep)> {
        let old_len = self.text.len() + shift.edit.len() - shift.inserted;
        let mut keep = Vec::new();
        for (index, block) in old.iter().enumerate() {
            if block.range.from < shift.edit.to
                || block.range.to >= old_len
                || block.range.len() > self.options.max_block
            {
                continue;
            }
            let range = shift.range(block.range);
            let text = &self.source()[range.from..range.to];
            keep.push((
                index,
                Keep {
                    text: text.to_owned(),
                    written: self.written(range.from, range.to).map(str::to_owned),
                    after: self.after(range.to).to_owned(),
                    after_held: match index {
                        0 => after_held,
                        _ => old_held[index - 1],
                    },
                    dollar: self.stand_in(text, old_dollar),
                    read: KeptRead {
                        look: Look::default(),
                        calls: Vec::new(),
                        held: old_held[index],
                        prefix: self.labels.prefix(text),
                    },
                },
            ));
        }
        keep
    }

    /// Applies an edit from [`Document::key`] or [`Document::toggle_task`],
    /// or any edit whose changes are in order and don't overlap. One that
    /// isn't, or that is off the text, changes nothing.
    pub fn apply(&mut self, edit: &Edit) -> Changed {
        if edit.changes.is_empty() {
            return Changed::default();
        }
        let mut after = 0;
        for change in &edit.changes {
            if change.range.from < after || !self.valid(change.range) {
                return Changed::default();
            }
            after = change.range.to;
        }
        // Each change widens over the marks it touches, as `replace` does,
        // and changes that then meet go as one.
        let mut changes: Vec<(Range, String)> = Vec::with_capacity(edit.changes.len());
        for change in &edit.changes {
            let range = self.widen(change.range);
            match changes.last_mut() {
                Some((last, insert)) if range.from < last.to => {
                    last.to = last.to.max(range.to);
                    insert.push_str(&change.insert);
                }
                _ => changes.push((range, change.insert.clone())),
            }
        }
        // One change over all of them, with the text between them kept,
        // reads each block once however many lines the edit touches.
        let mut insert = String::new();
        let mut at = changes[0].0.from;
        for (range, inserted) in &changes {
            insert.push_str(&self.text[at..range.from]);
            insert.push_str(inserted);
            at = range.to;
        }
        let ranges: Vec<(Range, usize)> = changes
            .iter()
            .map(|(range, inserted)| (*range, inserted.len()))
            .collect();
        let marks = self.mapped_marks(&ranges);
        self.splice(Range::new(changes[0].0.from, at), &insert, marks)
    }

    fn valid(&self, range: Range) -> bool {
        range.from <= range.to
            && range.to <= self.text.len()
            && self.text.is_char_boundary(range.from)
            && self.text.is_char_boundary(range.to)
    }

    /// Reads every block, as a new document does.
    fn read_all(&mut self) {
        self.counts = [0; 128];
        let source = self.masked.as_deref().unwrap_or(&self.text);
        for byte in source.bytes().filter(u8::is_ascii) {
            self.counts[usize::from(byte)] += 1;
        }
        self.dollar = reading::stand_in_of(&self.counts);
        // The definitions are only known once every block is read, so the
        // reads start from the ones a look at each line finds, which is
        // nearly always all of them, and read again only when it missed.
        self.labels = Labels::new(&scan_definitions(self.source()));
        self.kept.clear();
        let run = self.read_run(&mut Kept::default(), 0, 0, false, |_, _| None);
        self.blocks = run.blocks;
        self.calls = run.calls;
        self.held = run.held;
        self.defined = merge(&self.blocks);
        let labels = Labels::new(&self.defined);
        let changed = self.labels.changed(&labels);
        self.labels = labels;
        for index in 0..self.blocks.len() {
            if could_use(self.block_text(index), &changed) {
                let read = self.read_again(index);
                self.blocks[index].look = read.look;
                self.calls[index] = read.calls;
            }
        }
        self.numbers = number(&self.calls);
        for block in &mut self.blocks {
            patch(&mut block.look, &self.numbers);
        }
        self.keep_held();
    }

    /// Reads what a fence nothing closes holds, as it reads without the
    /// fence, and keeps those reads, as the change that opened the fence
    /// would have. Closing or taking off a fence a note was opened with
    /// then takes them back rather than reading the rest of the note again,
    /// and opening the note costs what it would without the fence.
    fn keep_held(&mut self) {
        let Some(last) = self.blocks.last() else {
            return;
        };
        let block = &self.source()[last.range.from..last.range.to];
        let Some(after) = split::unclosed_fence(block, self.options.math) else {
            return;
        };
        let from = last.range.from + after;
        let line = last.line + block[..after].matches('\n').count();
        // The definitions the fence holds count once it goes, so its text
        // reads with those a look at each line finds, as a new document's
        // reads start.
        let found = Labels::new(&scan_definitions(self.source()));
        let labels = std::mem::replace(&mut self.labels, found);
        let keep = self.read_held(from, line);
        self.labels = labels;
        self.kept.keep(keep, 2 * self.text.len());
    }

    /// The reads of the blocks from `from`, the start of line `line`, to
    /// keep.
    fn read_held(&self, from: usize, line: usize) -> Vec<Keep> {
        let source = self.source();
        let mut split = Split::new(source, &self.options, from, line);
        let mut after_held = false;
        let mut keep = Vec::new();
        while let Some(piece) = split.next() {
            let (block, read, _) =
                self.read_block(&mut Kept::default(), piece, &mut split, after_held);
            let range = block.range;
            // As a change keeps them: not one too long to parse, nor one at
            // the text's end, which may have read as open.
            if range.to < source.len() && range.len() <= self.options.max_block {
                let text = &source[range.from..range.to];
                keep.push(Keep {
                    text: text.to_owned(),
                    written: self.written(range.from, range.to).map(str::to_owned),
                    after: self.after(range.to).to_owned(),
                    after_held,
                    dollar: self.stand_in(text, self.dollar),
                    read: KeptRead {
                        look: block.look,
                        calls: read.calls,
                        held: read.held,
                        prefix: self.labels.prefix(text),
                    },
                });
            }
            after_held = read.held;
        }
        keep
    }

    /// Reads blocks from `at`, the start of line `line`, after a block that
    /// ends as `after_held` says, until `meets` names the old block that
    /// starts where the next new one would and reads after the same, or the
    /// text ends.
    fn read_run(
        &self,
        kept: &mut Kept,
        at: usize,
        line: usize,
        mut after_held: bool,
        mut meets: impl FnMut(usize, bool) -> Option<usize>,
    ) -> Run {
        let mut split = Split::new(self.source(), &self.options, at, line);
        let mut run = Run::default();
        while let Some(piece) = split.next() {
            if let Some(index) = meets(piece.from, after_held) {
                run.met = Some(index);
                break;
            }
            let (block, read, prefix) = self.read_block(kept, piece, &mut split, after_held);
            if let Some(prefix) = prefix {
                run.taken.push((run.blocks.len(), prefix));
            }
            after_held = read.held;
            run.blocks.push(block);
            run.calls.push(read.calls);
            run.held.push(read.held);
        }
        run
    }

    /// Reads the block that starts with `piece`. While it reads as open,
    /// such as a fence in a list item with no closing line, it takes in the
    /// next piece, which nearly always closes it. One that runs on for long
    /// takes twice as many each time after a few, so it costs a few reads
    /// rather than one for each piece, and it may end a piece or two after
    /// where it closed, which reads the same. A kept read it takes comes
    /// with the definitions it was made after.
    fn read_block(
        &self,
        kept: &mut Kept,
        mut piece: Piece,
        split: &mut Split<'_>,
        after_held: bool,
    ) -> (BlockLook, Read, Option<String>) {
        let (mut read, mut prefix) = self.read_or_take(kept, piece.from, piece.to, after_held);
        let mut rounds = 0_u32;
        while read.open {
            let more = match rounds.checked_sub(ONE_AT_A_TIME) {
                None => 1,
                Some(past) => 1_usize << (past + 1).min(30),
            };
            let mut taken = 0;
            while taken < more
                && let Some(next) = split.next()
            {
                piece.to = next.to;
                taken += 1;
            }
            if taken == 0 {
                // Nothing closes it, so it runs to the text's end and takes
                // the blank lines there too.
                if piece.to < self.text.len() {
                    piece.to = self.text.len();
                    (read, prefix) = self.read_or_take(kept, piece.from, piece.to, after_held);
                }
                break;
            }
            rounds += 1;
            (read, prefix) = self.read_or_take(kept, piece.from, piece.to, after_held);
        }
        let block = BlockLook {
            range: Range::new(piece.from, piece.to),
            line: piece.line,
            look: std::mem::take(&mut read.look),
        };
        (block, read, prefix)
    }

    /// Takes a kept read of the text from `from` to `to` that read after
    /// the same, but maybe for the definitions, with the definitions it
    /// read after; or reads it.
    fn read_or_take(
        &self,
        kept: &mut Kept,
        from: usize,
        to: usize,
        after_held: bool,
    ) -> (Read, Option<String>) {
        if !kept.is_empty() && to - from <= self.options.max_block {
            let text = &self.source()[from..to];
            let dollar = self.stand_in(text, self.dollar);
            let written = self.written(from, to);
            if let Some(taken) = kept.take(text, written, self.after(to), after_held, dollar) {
                let read = Read {
                    look: taken.look,
                    calls: taken.calls,
                    open: false,
                    held: taken.held,
                };
                return (read, Some(taken.prefix));
            }
        }
        (self.read(from, to, after_held), None)
    }

    /// The stand-in a read of `text` depends on, with `dollar` the whole
    /// text's: none without math, or without a `$` to stand in for.
    fn stand_in(&self, text: &str, dollar: Option<u8>) -> Option<u8> {
        dollar.filter(|_| self.options.math && text.contains('$'))
    }

    fn read(&self, from: usize, to: usize, after_held: bool) -> Read {
        let text = &self.source()[from..to];
        let prefix = self.labels.prefix(text);
        reading::read(
            text,
            &self.text[from..to],
            &self.options,
            &prefix,
            self.dollar,
            after_held,
            self.after(to),
        )
    }

    /// What the text goes on with after a block that ends at `to`, at the
    /// end of a line: its line break, or nothing at the text's end. Indented
    /// code goes on over a blank line indented as far as code, and over the
    /// blank lines before that one, so when the blank lines after the block
    /// hold such a line, they all come along. Only then, since a list takes
    /// in any blank lines after it, and would read as reaching past its
    /// block every time.
    fn after(&self, to: usize) -> &str {
        let rest = self.source().get(to..).unwrap_or("");
        if !rest.starts_with('\n') {
            return "";
        }
        let mut end = 1;
        let mut deep = false;
        for line in rest[1..].split_inclusive('\n') {
            let content = line.strip_suffix('\n').unwrap_or(line);
            if !split::blank(content) {
                break;
            }
            let spaces = content.bytes().filter(|&byte| byte == b' ').count();
            deep |= spaces >= 4 || content.contains('\t');
            end += line.len();
        }
        if deep { &rest[..end] } else { &rest[..1] }
    }

    /// Reads a block again where it is, after the definitions or the
    /// stand-in it reads with changed. Neither changes where a list item or
    /// a fence ends, so its range and how it ends stay as they were.
    fn read_again(&self, index: usize) -> Read {
        let range = self.blocks[index].range;
        self.read(range.from, range.to, index > 0 && self.held[index - 1])
    }

    fn block_text(&self, index: usize) -> &str {
        let range = self.blocks[index].range;
        &self.source()[range.from..range.to]
    }

    /// After the blocks in `run` replaced `old`, reads again the other
    /// blocks whose look depends on what changed, numbers the footnotes
    /// again and says which of the other blocks now look different. The
    /// blocks in `taken` came from kept reads, each with the definitions it
    /// read after.
    fn settle(
        &mut self,
        run: Indexes<usize>,
        old: &[BlockLook],
        old_calls: &[Vec<(String, bool)>],
        old_dollar: Option<u8>,
        taken: &[(usize, String)],
    ) -> Vec<usize> {
        let outside = |index: &usize| !run.contains(index);
        let mut again = Vec::new();
        let mut changed = Vec::new();
        if definitions(old).ne(definitions(&self.blocks[run.clone()])) {
            self.defined = merge(&self.blocks);
            let labels = Labels::new(&self.defined);
            changed = self.labels.changed(&labels);
            self.labels = labels;
            again.extend(
                (0..self.blocks.len())
                    .filter(outside)
                    .filter(|&index| could_use(self.block_text(index), &changed)),
            );
        }
        // The run read with the definitions from before the change, but
        // for the blocks it took from kept reads, which read with theirs.
        if !changed.is_empty() || !taken.is_empty() {
            let mut taken = taken.iter().peekable();
            for index in run.clone() {
                let text = self.block_text(index);
                let stale = match taken.next_if(|(at, _)| *at == index) {
                    Some((_, prefix)) => *prefix != self.labels.prefix(text),
                    None => could_use(text, &changed),
                };
                if stale {
                    let read = self.read_again(index);
                    self.blocks[index].look = read.look;
                    self.calls[index] = read.calls;
                }
            }
        }
        // Only whether the stand-in is punctuation or a control character
        // changes how a text parses, and a block with no `$` has nothing to
        // stand in for.
        if self.options.math && kind(old_dollar) != kind(self.dollar) {
            again.extend(
                (0..self.blocks.len())
                    .filter(outside)
                    .filter(|&index| self.block_text(index).contains('$')),
            );
        }
        again.sort_unstable();
        again.dedup();

        let mut calls_changed = old_calls
            .iter()
            .flatten()
            .ne(self.calls[run.clone()].iter().flatten());
        let mut fresh = Vec::with_capacity(again.len());
        for &index in &again {
            let read = self.read_again(index);
            if read.calls != self.calls[index] {
                calls_changed = true;
                self.calls[index] = read.calls;
            }
            fresh.push((index, read.look));
        }
        let mut renumbered = false;
        if calls_changed {
            let numbers = number(&self.calls);
            renumbered = numbers != self.numbers;
            self.numbers = numbers;
        }

        for block in &mut self.blocks[run.clone()] {
            patch(&mut block.look, &self.numbers);
        }
        let mut reread = Vec::new();
        for (index, mut look) in fresh {
            patch(&mut look, &self.numbers);
            if look != self.blocks[index].look {
                self.blocks[index].look = look;
                reread.push(index);
            }
        }
        if renumbered {
            for (index, block) in self.blocks.iter_mut().enumerate() {
                let skip = run.contains(&index)
                    || self.calls[index].is_empty()
                    || again.binary_search(&index).is_ok();
                if !skip && patch(&mut block.look, &self.numbers) {
                    reread.push(index);
                }
            }
        }
        reread.sort_unstable();
        reread
    }
}

/// How a change moves the blocks after it.
struct Shift {
    /// What it replaced, in the text before it.
    edit: Range,
    inserted: usize,
    lines_removed: usize,
    lines_added: usize,
}

impl Shift {
    fn apply(&self, block: &mut BlockLook) {
        block.range = self.range(block.range);
        block.line = block.line + self.lines_added - self.lines_removed;
    }

    /// Where a range after the change is now. Such a range starts at or
    /// after the change's end, so nothing goes below zero.
    fn range(&self, range: Range) -> Range {
        Range::new(
            range.from + self.inserted - self.edit.len(),
            range.to + self.inserted - self.edit.len(),
        )
    }

    /// Whether `after` is `before` moved by the change, with the same text.
    fn moved(&self, before: &BlockLook, after: &BlockLook) -> bool {
        before.range.from >= self.edit.to
            && after.range == self.range(before.range)
            && after.line + self.lines_removed == before.line + self.lines_added
    }
}

/// The change a run of new blocks made, without the blocks at either end of
/// it whose text didn't change: those before the edit that it read again
/// only because it starts a block early, and those after it that only
/// moved. Such a block that now reads differently, as a reference whose
/// definition came or went does, counts as read again. With `same_text`,
/// the edit put back the text it took, so any block at either end that
/// starts and ends as it did kept its text.
fn trim(
    old: &[BlockLook],
    blocks: &[BlockLook],
    run: Indexes<usize>,
    shift: &Shift,
    mut reread: Vec<usize>,
    same_text: bool,
) -> Changed {
    let mut at = run.start;
    let mut removed = old.len();
    let mut added = run.len();
    let mut skipped = 0;
    while removed > 0 && added > 0 {
        let (before, after) = (&old[skipped], &blocks[at]);
        let kept = (same_text || before.range.to <= shift.edit.from)
            && before.range == after.range
            && before.line == after.line;
        if !kept {
            break;
        }
        if before.look != after.look {
            reread.push(at);
        }
        skipped += 1;
        at += 1;
        removed -= 1;
        added -= 1;
    }
    while removed > 0 && added > 0 {
        let (before, after) = (&old[skipped + removed - 1], &blocks[at + added - 1]);
        let kept = if same_text {
            before.range == after.range && before.line == after.line
        } else {
            shift.moved(before, after)
        };
        if !kept {
            break;
        }
        if before.look != after.look {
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

/// A stand-in's kind: none, punctuation or a control character.
fn kind(dollar: Option<u8>) -> u8 {
    match dollar {
        None => 0,
        Some(b'%' | b'{' | b'}') => 1,
        Some(_) => 2,
    }
}

/// Every definition the blocks hold, links and then notes, so two runs of
/// blocks can be compared without collecting them.
fn definitions(
    blocks: &[BlockLook],
) -> impl Iterator<Item = (Option<&LinkDefinition>, Option<&NoteDefinition>)> {
    let links = blocks.iter().flat_map(|block| &block.look.defines.links);
    let notes = blocks.iter().flat_map(|block| &block.look.defines.notes);
    links
        .map(|link| (Some(link), None))
        .chain(notes.map(|note| (None, Some(note))))
}

/// The first definition of each identifier in the blocks, in their order.
fn merge(blocks: &[BlockLook]) -> Definitions {
    let mut defined = Definitions::default();
    let mut links = HashSet::new();
    let mut notes = HashSet::new();
    for block in blocks {
        for link in &block.look.defines.links {
            if links.insert(link.id.as_str()) {
                defined.links.push(link.clone());
            }
        }
        for note in &block.look.defines.notes {
            if notes.insert(note.id.as_str()) {
                defined.notes.push(note.clone());
            }
        }
    }
    defined
}

/// Each footnote's number: in the order of first calls, with the calls in
/// footnotes' own text after the rest, as the whole text's look numbers
/// them.
fn number(calls: &[Vec<(String, bool)>]) -> HashMap<String, u32> {
    let mut numbers = HashMap::new();
    for in_definition in [false, true] {
        for (id, inside) in calls.iter().flatten() {
            if *inside == in_definition && !numbers.contains_key(id) {
                let next = u32::try_from(numbers.len() + 1).unwrap_or(u32::MAX);
                numbers.insert(id.clone(), next);
            }
        }
    }
    numbers
}

/// Gives each footnote call in a block's look its number across the whole
/// text, where its own read numbered it from the block alone. Says whether
/// any number changed.
fn patch(look: &mut Look, numbers: &HashMap<String, u32>) -> bool {
    let mut changed = false;
    for marker in &mut look.markers {
        if let Some(Glyph::Footnote { id, number }) = &mut marker.glyph {
            let whole = numbers.get(id.as_str()).copied().unwrap_or(0);
            if *number != whole {
                *number = whole;
                changed = true;
            }
        }
    }
    changed
}

/// The definitions a look at each line finds: a line that starts, past
/// spaces and quotes' marks, with `[label]:` or `[^label]:`. It misses some,
/// such as one in a list item, and finds some that aren't, such as one in a
/// fence, so the reads only start from it.
fn scan_definitions(text: &str) -> Definitions {
    let mut found = Definitions::default();
    let mut links = HashSet::new();
    let mut notes = HashSet::new();
    for line in text.split('\n').filter(|line| line.contains("]:")) {
        let Some(rest) = line.trim_start_matches([' ', '>']).strip_prefix('[') else {
            continue;
        };
        let Some(close) = rest.find(']') else {
            continue;
        };
        let label = &rest[..close];
        if label.trim().is_empty() || !rest[close..].starts_with("]:") {
            continue;
        }
        // A footnote's label holds no white space: with some, `[^a b]:`
        // defines a link.
        let note = label
            .strip_prefix('^')
            .filter(|label| !label.is_empty() && !label.contains([' ', '\t']));
        if let Some(label) = note {
            let id = identifier(label);
            if notes.insert(id.clone()) {
                found.notes.push(NoteDefinition {
                    id,
                    label: label.to_owned(),
                });
            }
            continue;
        }
        let id = identifier(label);
        let label = label.to_owned();
        if links.insert(id.clone()) {
            found.links.push(LinkDefinition {
                id,
                label,
                url: String::new(),
            });
        }
    }
    found
}

/// Adds a block's look to `into`, with its offsets moved by `at` and its
/// lines by `line`.
fn place(into: &mut Look, look: &Look, at: usize, line: usize) {
    let moved = |range: Range| Range::new(range.from + at, range.to + at);
    into.spans.extend(look.spans.iter().map(|span| Span {
        range: moved(span.range),
        style: span.style.clone(),
    }));
    into.lines.extend(look.lines.iter().map(|look| LineLook {
        line: look.line + line,
        ..look.clone()
    }));
    into.markers.extend(look.markers.iter().map(|marker| {
        let glyph = match &marker.glyph {
            Some(Glyph::Block(block)) => {
                let mut block = block.clone();
                block.first += line;
                block.last += line;
                block.caret += at;
                if let BlockKind::Directive(directive) = &mut block.kind {
                    directive.shift(at);
                }
                Some(Glyph::Block(block))
            }
            Some(Glyph::Directive(directive)) => {
                let mut directive = directive.clone();
                directive.shift(at);
                Some(Glyph::Directive(directive))
            }
            glyph => glyph.clone(),
        };
        Marker {
            range: moved(marker.range),
            reveal: marker.reveal.map(moved),
            glyph,
            fold: marker.fold.map(|fold| fold + line),
        }
    }));
    into.fences.extend(look.fences.iter().map(|fence| Fence {
        first: fence.first + line,
        last: fence.last + line,
    }));
    into.code.extend(look.code.iter().map(|code| FenceCode {
        lang: code.lang.clone(),
        range: moved(code.range),
    }));
    into.tables.extend(look.tables.iter().map(|table| {
        Table {
            range: moved(table.range),
            align: table.align.clone(),
            delimiter: moved(table.delimiter),
            rows: table
                .rows
                .iter()
                .map(|row| Row {
                    range: moved(row.range),
                    cells: row.cells.iter().copied().map(moved).collect(),
                })
                .collect(),
        }
    }));
    into.links.extend(look.links.iter().map(|link| Link {
        range: moved(link.range),
        target: link.target.clone(),
    }));
}
