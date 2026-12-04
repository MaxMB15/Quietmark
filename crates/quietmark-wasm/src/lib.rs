// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

//! WebAssembly bindings for quietmark.
//!
//! A web page counts text in UTF-16 code units and the core counts in UTF-8
//! bytes, so every offset converts here, at the edge, and nothing past it
//! sees a byte offset. Looks, edits and changes cross as plain JavaScript
//! objects; the `quietmark` package on npm types them.
//!
//! A string crossing from JavaScript is encoded as UTF-8 on the way in, and
//! a lone surrogate, which UTF-8 cannot hold, becomes U+FFFD. Text typed in
//! a page never holds one, but a page that builds strings by hand can.

mod convert;

use convert::{BlockLookJs, ChangedJs, EditJs, LookJs, MarkJs, OptionsJs, RangeJs, Units};
use quietmark::{Key, Options, Range, Utf16Map};
use serde::Serialize;
use wasm_bindgen::prelude::*;

/// A text being edited and the look of each of its blocks. A view keeps one
/// per editor, gives it every change, and draws again only the blocks a
/// change names.
#[wasm_bindgen(js_name = Document)]
pub struct JsDocument {
    document: quietmark::Document,
    // Kept in step with the text, so each call converts offsets without
    // walking the text again.
    map: Utf16Map,
}

#[wasm_bindgen(js_class = Document)]
impl JsDocument {
    /// A document for `text`. `options` defaults to the note preset, and a
    /// field it leaves out keeps the note preset's value. `marks`, if given,
    /// are set as `setMarks` sets them, but the text reads only once.
    #[wasm_bindgen(constructor)]
    pub fn new(text: &str, options: JsValue, marks: JsValue) -> Result<JsDocument, JsError> {
        let options = options_from(options)?;
        let map = Utf16Map::new(text);
        let marks: Vec<MarkJs> = if marks.is_undefined() || marks.is_null() {
            Vec::new()
        } else {
            serde_wasm_bindgen::from_value(marks)?
        };
        let marks = marks.iter().map(|mark| mark.to_mark(&map)).collect();
        let document = quietmark::Document::with_marks(text, options, marks);
        Ok(Self { document, map })
    }

    pub fn text(&self) -> String {
        self.document.text().to_owned()
    }

    pub fn options(&self) -> Result<JsValue, JsError> {
        to_js(&OptionsJs::from(self.document.options()))
    }

    #[wasm_bindgen(js_name = blockCount)]
    pub fn block_count(&self) -> usize {
        self.document.blocks().len()
    }

    /// The blocks from `start` up to `end`, both clamped to the blocks
    /// there are, or all of them. A view fetches only the ones a change
    /// names, since each crosses as a fresh object.
    pub fn blocks(&self, start: Option<usize>, end: Option<usize>) -> Result<JsValue, JsError> {
        let blocks = self.document.blocks();
        let end = end.unwrap_or(blocks.len()).min(blocks.len());
        let start = start.unwrap_or(0).min(end);
        let out: Vec<BlockLookJs> = blocks[start..end]
            .iter()
            .map(|block| BlockLookJs::new(block, &self.map))
            .collect();
        to_js(&out)
    }

    /// The whole text's look, with offsets and lines from the text's start.
    pub fn look(&self) -> Result<JsValue, JsError> {
        to_js(&LookJs::new(
            &self.document.look(),
            &Units::whole(&self.map),
        ))
    }

    #[wasm_bindgen(js_name = setText)]
    pub fn set_text(&mut self, text: &str) -> Result<JsValue, JsError> {
        let changed = self.document.set_text(text);
        self.remap();
        to_js(&ChangedJs::from(changed))
    }

    #[wasm_bindgen(js_name = setOptions)]
    pub fn set_options(&mut self, options: JsValue) -> Result<JsValue, JsError> {
        let changed = self.document.set_options(options_from(options)?);
        to_js(&ChangedJs::from(changed))
    }

    /// Replaces `from..to` with `insert`. A range past the text's end
    /// changes nothing and returns an empty change. A range that reaches
    /// into a mark takes the whole mark with it.
    pub fn replace(&mut self, from: usize, to: usize, insert: &str) -> Result<JsValue, JsError> {
        let range = Range::new(self.map.to_byte(from), self.map.to_byte(to));
        let range = self.document.widen(range);
        let changed = self.document.replace(range, insert);
        self.remap();
        to_js(&ChangedJs::from(changed))
    }

    /// Applies an edit, such as one `key` or `toggleTask` returned.
    pub fn apply(&mut self, edit: JsValue) -> Result<JsValue, JsError> {
        let edit: EditJs = serde_wasm_bindgen::from_value(edit)?;
        let edit = edit
            .to_edit(&self.map, self.document.text().len())
            .map_err(|message| JsError::new(&message))?;
        let changed = self.document.apply(&edit);
        self.remap();
        to_js(&ChangedJs::from(changed))
    }

    /// What `key` does with the selection at `from..to`, or `undefined`
    /// where the Markdown gives it no meaning and the view does what it
    /// always does.
    pub fn key(&self, from: usize, to: usize, key: &str) -> Result<JsValue, JsError> {
        let key = key_from(key)?;
        let edit = self.document.key(self.range(from, to), key);
        self.edit_to_js(edit)
    }

    /// Ticks or clears the task box on the line holding `at`, or
    /// `undefined` when that line holds none.
    #[wasm_bindgen(js_name = toggleTask)]
    pub fn toggle_task(&self, at: usize) -> Result<JsValue, JsError> {
        let edit = self.document.toggle_task(self.map.to_byte(at));
        self.edit_to_js(edit)
    }

    /// The marks, in text order, where edits have moved them.
    pub fn marks(&self) -> Result<JsValue, JsError> {
        let marks: Vec<MarkJs> = self
            .document
            .marks()
            .iter()
            .map(|mark| MarkJs::new(mark, &self.map))
            .collect();
        to_js(&marks)
    }

    /// Replaces every mark. An empty mark, or one that overlaps an earlier
    /// one, is dropped. Each block a mark that came or went touches is in
    /// the added run or in `reread`, even if it reads as it did.
    #[wasm_bindgen(js_name = setMarks)]
    pub fn set_marks(&mut self, marks: JsValue) -> Result<JsValue, JsError> {
        let marks: Vec<MarkJs> = serde_wasm_bindgen::from_value(marks)?;
        let marks = marks.iter().map(|mark| mark.to_mark(&self.map)).collect();
        to_js(&ChangedJs::from(self.document.set_marks(marks)))
    }

    /// The selection with each end inside a mark moved to the mark's
    /// nearer edge.
    pub fn snap(&self, from: usize, to: usize) -> Result<JsValue, JsError> {
        let range = self.document.snap(self.range(from, to));
        to_js(&self.range_to_js(range))
    }

    /// The range grown to take in each mark it reaches into.
    pub fn widen(&self, from: usize, to: usize) -> Result<JsValue, JsError> {
        let range = self.document.widen(self.range(from, to));
        to_js(&self.range_to_js(range))
    }

    /// Replaces the selection at `from..to` with `text` as a mark of `id`
    /// and `kind`, as a view's `insertMark` does. The selection widens over
    /// the marks it reaches into first, and empty text changes nothing.
    #[wasm_bindgen(js_name = insertMark)]
    pub fn insert_mark(
        &mut self,
        from: usize,
        to: usize,
        id: &str,
        kind: &str,
        text: &str,
    ) -> Result<JsValue, JsError> {
        let changed = self
            .document
            .insert_mark(self.range(from, to), id, kind, text);
        self.remap();
        to_js(&ChangedJs::from(changed))
    }

    /// The text as it reads with the selection at `from..to`, as the free
    /// `view` draws it, with the marks read as plain text.
    pub fn view(&self, from: usize, to: usize) -> String {
        quietmark::view(
            self.document.text(),
            &self.document.look(),
            self.range(from, to),
        )
    }
}

impl JsDocument {
    fn remap(&mut self) {
        self.map = Utf16Map::new(self.document.text());
    }

    fn range(&self, from: usize, to: usize) -> Range {
        Range::new(self.map.to_byte(from), self.map.to_byte(to))
    }

    fn range_to_js(&self, range: Range) -> RangeJs {
        Units::whole(&self.map).range(range)
    }

    fn edit_to_js(&self, edit: Option<quietmark::Edit>) -> Result<JsValue, JsError> {
        match edit {
            None => Ok(JsValue::UNDEFINED),
            Some(edit) => to_js(&EditJs::new(&edit, self.document.text(), &self.map)),
        }
    }
}

/// The whole look of `text`, for a view that keeps no document.
#[wasm_bindgen]
pub fn look(text: &str, options: JsValue) -> Result<JsValue, JsError> {
    let options = options_from(options)?;
    let map = Utf16Map::new(text);
    to_js(&LookJs::new(
        &quietmark::look(text, &options),
        &Units::whole(&map),
    ))
}

/// What `key` does in `text` with the selection at `from..to`.
#[wasm_bindgen]
pub fn key(text: &str, from: usize, to: usize, key: &str) -> Result<JsValue, JsError> {
    let key = key_from(key)?;
    let map = Utf16Map::new(text);
    let range = Range::new(map.to_byte(from), map.to_byte(to));
    match quietmark::key(text, range, key) {
        None => Ok(JsValue::UNDEFINED),
        Some(edit) => to_js(&EditJs::new(&edit, text, &map)),
    }
}

/// Ticks or clears the task box on the line of `text` holding `at`.
#[wasm_bindgen(js_name = toggleTask)]
pub fn toggle_task(text: &str, at: usize) -> Result<JsValue, JsError> {
    let map = Utf16Map::new(text);
    match quietmark::toggle_task(text, map.to_byte(at)) {
        None => Ok(JsValue::UNDEFINED),
        Some(edit) => to_js(&EditJs::new(&edit, text, &map)),
    }
}

/// The text as it reads with the selection at `from..to`: hidden markers
/// gone, glyphs in their place, the caret drawn as `‸`. Tests compare it,
/// as the core's corpus does.
#[wasm_bindgen]
pub fn view(text: &str, options: JsValue, from: usize, to: usize) -> Result<String, JsError> {
    let options = options_from(options)?;
    let map = Utf16Map::new(text);
    let range = Range::new(map.to_byte(from), map.to_byte(to));
    Ok(quietmark::view(
        text,
        &quietmark::look(text, &options),
        range,
    ))
}

/// Everything on, as a note editor wants it.
#[wasm_bindgen(js_name = noteOptions)]
pub fn note_options() -> Result<JsValue, JsError> {
    to_js(&OptionsJs::from(&Options::note()))
}

/// A message box: every line stays put and markers only hide.
#[wasm_bindgen(js_name = messageOptions)]
pub fn message_options() -> Result<JsValue, JsError> {
    to_js(&OptionsJs::from(&Options::message()))
}

fn options_from(value: JsValue) -> Result<Options, JsError> {
    if value.is_undefined() || value.is_null() {
        return Ok(Options::note());
    }
    let options: OptionsJs = serde_wasm_bindgen::from_value(value)?;
    Ok(Options::from(&options))
}

fn key_from(name: &str) -> Result<Key, JsError> {
    match name {
        "Enter" => Ok(Key::Enter),
        "Tab" => Ok(Key::Tab),
        "ShiftTab" => Ok(Key::ShiftTab),
        "Backspace" => Ok(Key::Backspace),
        "Delete" => Ok(Key::Delete),
        "Left" => Ok(Key::Left),
        "Right" => Ok(Key::Right),
        other => Err(JsError::new(&format!(
            "unknown key {other:?}; expected Enter, Tab, ShiftTab, Backspace, Delete, Left or Right"
        ))),
    }
}

// A field the types mark optional is left out when it's empty, and one they
// type `| null`, such as a directive's label, is null.
const SERIALIZER: serde_wasm_bindgen::Serializer =
    serde_wasm_bindgen::Serializer::new().serialize_missing_as_null(true);

fn to_js<T: Serialize>(value: &T) -> Result<JsValue, JsError> {
    Ok(value.serialize(&SERIALIZER)?)
}
