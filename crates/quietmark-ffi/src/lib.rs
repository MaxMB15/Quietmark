// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

//! Quietmark's [`Document`](quietmark::Document) for Swift and the other
//! languages UniFFI binds, with every offset in UTF-16 code units.
//!
//! UIKit, like a web page, counts a text in UTF-16, and the core counts in
//! UTF-8 bytes, so the conversion happens here, once, at the edge. A view
//! reads the block list with [`Document::blocks`], which is cheap, and the
//! look of only the blocks a change named with [`Document::block_look`].
//! A block's look counts from the block's start, so it stays right while
//! text before the block changes.

mod convert;
mod types;

use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use quietmark::Utf16Map;

pub use types::{
    Align, Attribute, Attributes, BlockInfo, BlockKind, BlockRule, Change, Changed, CodeLine,
    Directive, DirectiveRule, DrawnBlock, Edit, FenceCode, Form, Glyph, Key, Labelled, LineStyle,
    Link, LinkDefinition, LinkTarget, Look, Mark, Marker, NoteDefinition, Options, SpanStyle,
    StyleSpan, Table, TableRow, TextRange,
};

use convert::{
    Units, bytes, edit_to_bytes, edit_to_units, marks_to_bytes, options_from, options_to, unit,
};

uniffi::setup_scaffolding!();

/// Everything on, as a note editor wants it.
#[uniffi::export]
pub fn note_options() -> Options {
    options_to(&quietmark::Options::note())
}

/// A message box: every line stays put and markers only hide.
#[uniffi::export]
pub fn message_options() -> Options {
    options_to(&quietmark::Options::message())
}

/// A text being edited. A view gives it every change and draws from its
/// blocks. It sits behind a mutex, so a big text can be read on another
/// thread and handed to the view once it's ready.
#[derive(uniffi::Object)]
pub struct Document {
    state: Mutex<State>,
}

struct State {
    document: quietmark::Document,
    map: Utf16Map,
    /// The text's length in UTF-16 code units.
    units: usize,
}

impl State {
    fn new(document: quietmark::Document) -> Self {
        let mut state = Self {
            document,
            map: Utf16Map::default(),
            units: 0,
        };
        state.remap();
        state
    }

    fn remap(&mut self) {
        let text = self.document.text();
        self.map = Utf16Map::new(text);
        self.units = text.encode_utf16().count();
    }

    /// Replaces bytes in the document and follows the change in the map,
    /// which a keystroke shouldn't pay for by reading the whole text again.
    fn replace(&mut self, range: quietmark::Range, insert: &str) -> Changed {
        self.splice(range, insert, |document, range| {
            document.replace(range, insert)
        })
    }

    /// Makes a change that replaces `range` with `insert`, through `change`,
    /// and follows it in the map.
    fn splice(
        &mut self,
        range: quietmark::Range,
        insert: &str,
        change: impl FnOnce(&mut quietmark::Document, quietmark::Range) -> quietmark::Changed,
    ) -> Changed {
        // The document takes a mark the range touches whole, so the map
        // follows the widened range.
        let range = self.document.widen(range);
        let before = self.document.text().len();
        let start = self.map.to_utf16(range.from);
        let removed = self.map.to_utf16(range.to) - start;
        let changed = change(&mut self.document, range);
        let text = self.document.text();
        // The document turns some ranges down; then the text is checked to
        // hold exactly the replacement before the map follows it.
        let spliced = text.len() + range.to - range.from == before + insert.len()
            && text.get(range.from..range.from + insert.len()) == Some(insert);
        if spliced {
            self.map.replace(range.from, range.to, insert);
            self.units = self.units - removed + insert.encode_utf16().count();
        } else {
            self.remap();
        }
        Self::convert(&changed)
    }

    fn changed(&mut self, changed: &quietmark::Changed) -> Changed {
        self.remap();
        Self::convert(changed)
    }

    fn convert(changed: &quietmark::Changed) -> Changed {
        Changed {
            at: unit(changed.at),
            removed: unit(changed.removed),
            added: unit(changed.added),
            reread: changed.reread.iter().map(|&index| unit(index)).collect(),
        }
    }
}

#[uniffi::export]
impl Document {
    #[uniffi::constructor]
    pub fn new(text: String, options: Options) -> Arc<Self> {
        let document = quietmark::Document::new(&text, options_from(&options));
        Arc::new(Self {
            state: Mutex::new(State::new(document)),
        })
    }

    /// A document for `text` with `marks`, set as `set_marks` sets them,
    /// but read only once.
    #[uniffi::constructor]
    pub fn with_marks(text: String, options: Options, marks: Vec<Mark>) -> Arc<Self> {
        let map = Utf16Map::new(&text);
        let units = text.encode_utf16().count();
        let marks = marks_to_bytes(&map, units, &marks);
        let document = quietmark::Document::with_marks(&text, options_from(&options), marks);
        Arc::new(Self {
            state: Mutex::new(State::new(document)),
        })
    }

    pub fn text(&self) -> String {
        self.lock().document.text().to_owned()
    }

    /// The text's length in UTF-16 code units.
    pub fn utf16_len(&self) -> u32 {
        unit(self.lock().units)
    }

    pub fn options(&self) -> Options {
        options_to(self.lock().document.options())
    }

    /// Replaces the whole text and reads it all again.
    pub fn set_text(&self, text: String) -> Changed {
        let mut state = self.lock();
        let changed = state.document.set_text(&text);
        state.changed(&changed)
    }

    /// Reads the whole text again with other options.
    pub fn set_options(&self, options: Options) -> Changed {
        let mut state = self.lock();
        let changed = state.document.set_options(options_from(&options));
        state.changed(&changed)
    }

    /// Replaces `range` with `insert`. A range that runs backwards or past
    /// the text's end changes nothing and returns an empty change.
    pub fn replace(&self, range: TextRange, insert: String) -> Changed {
        let mut state = self.lock();
        let Some(range) = bytes(&state.map, state.units, range) else {
            return Changed::default();
        };
        state.replace(range, &insert)
    }

    /// Applies an edit from [`Document::key`] or [`Document::toggle_task`],
    /// for a view that keeps no text of its own. One whose changes run off
    /// the text or overlap changes nothing.
    pub fn apply(&self, edit: Edit) -> Changed {
        let mut state = self.lock();
        let Some(edit) = edit_to_bytes(&edit, &state.map, state.units) else {
            return Changed::default();
        };
        let changed = state.document.apply(&edit);
        state.changed(&changed)
    }

    /// Where each block is, in text order.
    pub fn blocks(&self) -> Vec<BlockInfo> {
        let state = self.lock();
        state.block_infos(state.document.blocks())
    }

    /// Where blocks `from..to` are, cut to the blocks there are. After a
    /// change a view reads the blocks it added and the one after them,
    /// which says how far the rest moved, rather than every block.
    pub fn blocks_in(&self, from: u32, to: u32) -> Vec<BlockInfo> {
        let state = self.lock();
        let blocks = state.document.blocks();
        let to = (to as usize).min(blocks.len());
        let from = (from as usize).min(to);
        state.block_infos(&blocks[from..to])
    }

    /// One block's look, with offsets counted from the block's start and
    /// lines from its first line.
    pub fn block_look(&self, index: u32) -> Option<Look> {
        let state = self.lock();
        let block = state.document.blocks().get(index as usize)?;
        let slice = state
            .document
            .text()
            .get(block.range.from..block.range.to)?;
        Some(Units::new(&state.map, slice, block.range.from).look(&block.look))
    }

    /// What of block `index`'s look meets `range`, ends included, with the
    /// range counted as the look is, from the block's start. A view that
    /// styles a few lines of a long block, such as a fence that took in
    /// the rest of the text, reads only what those lines need rather than
    /// the whole block's look.
    pub fn block_look_in(&self, index: u32, range: TextRange) -> Option<Look> {
        let state = self.lock();
        let block = state.document.blocks().get(index as usize)?;
        let slice = state
            .document
            .text()
            .get(block.range.from..block.range.to)?;
        Some(Units::new(&state.map, slice, block.range.from).look_in(&block.look, range))
    }

    /// The directives the app registered that block `index` holds, in text
    /// order: a container or leaf drawn whole, and each text directive,
    /// counted from the block's start. A view that lays its own views over
    /// them reads these rather than the block's look, which a long block
    /// makes costly.
    pub fn block_directives(&self, index: u32) -> Vec<Directive> {
        let state = self.lock();
        let Some(block) = state.document.blocks().get(index as usize) else {
            return Vec::new();
        };
        state.directives(block)
    }

    /// Every directive the app registered that the text holds, in text
    /// order, counted from the text's start.
    pub fn directives(&self) -> Vec<Directive> {
        let state = self.lock();
        let mut found = Vec::new();
        for block in state.document.blocks() {
            let base = unit(state.map.to_utf16(block.range.from));
            found.extend(
                state
                    .directives(block)
                    .into_iter()
                    .map(|directive| moved(directive, base)),
            );
        }
        found
    }

    /// The whole text's look, with offsets and lines from the text's start.
    pub fn look(&self) -> Look {
        let state = self.lock();
        let look = state.document.look();
        Units::new(&state.map, state.document.text(), 0).look(&look)
    }

    /// What `key` does at `selection`, or `None` where the Markdown gives
    /// it no meaning and the view does what a plain text view does.
    pub fn key(&self, selection: TextRange, key: Key) -> Option<Edit> {
        let state = self.lock();
        let selection = bytes(&state.map, state.units, selection)?;
        let key = match key {
            Key::Enter => quietmark::Key::Enter,
            Key::Tab => quietmark::Key::Tab,
            Key::ShiftTab => quietmark::Key::ShiftTab,
            Key::Backspace => quietmark::Key::Backspace,
            Key::Delete => quietmark::Key::Delete,
            Key::Left => quietmark::Key::Left,
            Key::Right => quietmark::Key::Right,
        };
        let edit = state.document.key(selection, key)?;
        Some(edit_to_units(&edit, &state.map, state.document.text()))
    }

    /// The marks, in text order.
    pub fn marks(&self) -> Vec<Mark> {
        let state = self.lock();
        let units = Units::new(&state.map, state.document.text(), 0);
        state
            .document
            .marks()
            .iter()
            .map(|mark| Mark {
                id: mark.id.clone(),
                range: units.range(mark.range),
                kind: mark.kind.clone(),
            })
            .collect()
    }

    /// Sets the marks. One that is empty, off the text or overlapping an
    /// earlier one is left out. Each block a mark that came or went
    /// touches is in the added run or in `reread`, even if it reads as it
    /// did, so a view can redraw a mark's block from this alone.
    pub fn set_marks(&self, marks: Vec<Mark>) -> Changed {
        let mut state = self.lock();
        let marks = marks_to_bytes(&state.map, state.units, &marks);
        let changed = state.document.set_marks(marks);
        State::convert(&changed)
    }

    /// The selection with each end inside a mark moved to its nearer edge.
    pub fn snap(&self, selection: TextRange) -> TextRange {
        let state = self.lock();
        let Some(range) = bytes(&state.map, state.units, selection) else {
            return selection;
        };
        Units::new(&state.map, state.document.text(), 0).range(state.document.snap(range))
    }

    /// The range an edit of `range` replaces, widened over each mark whose
    /// inside it touches. A view widens a change this way before making it.
    pub fn widen(&self, range: TextRange) -> TextRange {
        let state = self.lock();
        let Some(bytes) = bytes(&state.map, state.units, range) else {
            return range;
        };
        Units::new(&state.map, state.document.text(), 0).range(state.document.widen(bytes))
    }

    /// Replaces `selection` with `text` as a mark of `id` and `kind`, as a
    /// view's `insertMark` does. The selection widens over the marks it
    /// reaches into first, so the mark starts where [`Document::widen`]
    /// says. Empty text, or a selection off the text, changes nothing.
    pub fn insert_mark(
        &self,
        selection: TextRange,
        id: String,
        kind: String,
        text: String,
    ) -> Changed {
        let mut state = self.lock();
        let Some(range) = bytes(&state.map, state.units, selection) else {
            return Changed::default();
        };
        state.splice(range, &text, |document, range| {
            document.insert_mark(range, &id, &kind, &text)
        })
    }

    /// Ticks or clears the task box on the line holding `at`.
    pub fn toggle_task(&self, at: u32) -> Option<Edit> {
        let state = self.lock();
        let at = bytes(&state.map, state.units, TextRange { from: at, to: at })?.from;
        let edit = state.document.toggle_task(at)?;
        Some(edit_to_units(&edit, &state.map, state.document.text()))
    }

    /// The address a reference link's definition gives, wherever in the
    /// text the definition is.
    pub fn link_url(&self, id: String) -> Option<String> {
        let state = self.lock();
        state
            .document
            .blocks()
            .iter()
            .flat_map(|block| &block.look.defines.links)
            .find(|definition| definition.id == id)
            .map(|definition| definition.url.clone())
    }
}

impl State {
    fn block_infos(&self, blocks: &[quietmark::BlockLook]) -> Vec<BlockInfo> {
        blocks
            .iter()
            .map(|block| BlockInfo {
                range: TextRange {
                    from: unit(self.map.to_utf16(block.range.from)),
                    to: unit(self.map.to_utf16(block.range.to)),
                },
                line: unit(block.line),
            })
            .collect()
    }

    /// The directives `block` draws, counted from its start.
    fn directives(&self, block: &quietmark::BlockLook) -> Vec<Directive> {
        let Some(slice) = self.document.text().get(block.range.from..block.range.to) else {
            return Vec::new();
        };
        let units = Units::new(&self.map, slice, block.range.from);
        block
            .look
            .markers
            .iter()
            .filter_map(|marker| match &marker.glyph {
                Some(quietmark::Glyph::Directive(directive)) => Some(units.directive(directive)),
                Some(quietmark::Glyph::Block(drawn)) => match &drawn.kind {
                    quietmark::BlockKind::Directive(directive) => Some(units.directive(directive)),
                    _ => None,
                },
                _ => None,
            })
            .collect()
    }
}

/// `directive` `by` units further on, its label and body with it.
fn moved(directive: Directive, by: u32) -> Directive {
    let shift = |range: TextRange| TextRange {
        from: range.from + by,
        to: range.to + by,
    };
    Directive {
        range: shift(directive.range),
        label: directive.label.map(|label| Labelled {
            range: shift(label.range),
            ..label
        }),
        body: directive.body.map(shift),
        caret: directive.caret + by,
        ..directive
    }
}

impl Document {
    // A panic while the lock was held leaves a text that is still whole,
    // since every change replaces it in one step, so the lock is taken
    // again rather than failing every later call.
    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

#[cfg(test)]
mod tests;
