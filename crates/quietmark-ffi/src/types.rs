// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

//! The plain records a view reads. They mirror the core's types, with every
//! offset in UTF-16 code units, which is what UIKit and a web page count in.

/// A run of the text in UTF-16 code units, from `from` up to but not
/// including `to`.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, uniffi::Record)]
pub struct TextRange {
    pub from: u32,
    pub to: u32,
}

#[derive(Clone, Debug, PartialEq, Eq, uniffi::Enum)]
pub enum SpanStyle {
    Strong,
    Emphasis,
    Strike,
    Code,
    /// A link's text.
    Link,
    /// A ticked task's words.
    Done,
    /// A raw HTML comment, dimmed.
    Comment,
    /// What a paired HTML tag holds, such as `kbd` or `mark`.
    Tag {
        name: String,
    },
}

/// An inline style. Spans can nest.
#[derive(Clone, Debug, PartialEq, Eq, uniffi::Record)]
pub struct StyleSpan {
    pub range: TextRange,
    pub style: SpanStyle,
}

/// A line's block style.
#[derive(Clone, Debug, PartialEq, Eq, uniffi::Record)]
pub struct LineStyle {
    /// The line, counted from the first line of what the look covers.
    pub line: u32,
    /// The line's text, without its line break.
    pub range: TextRange,
    /// A heading's level, 1 through 6.
    pub heading: Option<u8>,
    /// How many quotes deep the line is.
    pub quote: u8,
    pub code: Option<CodeLine>,
    /// A thematic break on a line of its own.
    pub rule: bool,
    pub task_done: bool,
    /// A callout's kind in lower case, such as `note`.
    pub callout: Option<String>,
    pub table: bool,
}

/// A line of a fence or a formula block.
#[derive(Clone, Copy, Debug, PartialEq, Eq, uniffi::Record)]
pub struct CodeLine {
    pub first: bool,
    pub last: bool,
    /// One of the block's own fence lines, not its code.
    pub fence: bool,
}

/// Syntax that hides while the selection is off `reveal`, and may draw a
/// glyph in its place. It always shows when `reveal` is `None`.
#[derive(Clone, Debug, PartialEq, Eq, uniffi::Record)]
pub struct Marker {
    pub range: TextRange,
    pub reveal: Option<TextRange>,
    pub glyph: Option<Glyph>,
    /// The marker is a whole line, which folds away with its line break
    /// while it hides.
    pub fold: bool,
}

/// What draws in a hidden marker's place.
#[derive(Clone, Debug, PartialEq, Eq, uniffi::Enum)]
pub enum Glyph {
    Bullet,
    TaskBox { checked: bool },
    Rule,
    CellBorder,
    LineBreak,
    Footnote { id: String, number: u32 },
    Formula { source: String },
    Block { block: DrawnBlock },
}

/// A block on lines of its own, drawn whole while the selection is off it.
#[derive(Clone, Debug, PartialEq, Eq, uniffi::Record)]
pub struct DrawnBlock {
    pub kind: BlockKind,
    /// What it draws from, such as a formula without its `$$` lines.
    pub source: String,
    /// Its lines, from the start of the first through the end of the last.
    pub range: TextRange,
    pub first_line: u32,
    pub last_line: u32,
    /// Where the caret goes to edit it.
    pub caret: u32,
}

#[derive(Clone, Debug, PartialEq, Eq, uniffi::Enum)]
pub enum BlockKind {
    Math,
    Image { url: String, alt: String },
    Callout { kind: String },
    Html,
    Fence { info: String },
    Directive { name: String, attributes: String },
}

/// The code of a fence that names its language.
#[derive(Clone, Debug, PartialEq, Eq, uniffi::Record)]
pub struct FenceCode {
    pub lang: String,
    pub range: TextRange,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, uniffi::Enum)]
pub enum Align {
    None,
    Left,
    Center,
    Right,
}

#[derive(Clone, Debug, PartialEq, Eq, uniffi::Record)]
pub struct Table {
    pub range: TextRange,
    pub align: Vec<Align>,
    pub delimiter: TextRange,
    /// The header row first.
    pub rows: Vec<TableRow>,
}

#[derive(Clone, Debug, PartialEq, Eq, uniffi::Record)]
pub struct TableRow {
    pub range: TextRange,
    /// Each cell's text without the spaces around it.
    pub cells: Vec<TextRange>,
}

#[derive(Clone, Debug, PartialEq, Eq, uniffi::Record)]
pub struct Link {
    pub range: TextRange,
    pub target: LinkTarget,
}

#[derive(Clone, Debug, PartialEq, Eq, uniffi::Enum)]
pub enum LinkTarget {
    Url {
        url: String,
    },
    /// A reference link, by its definition's identifier.
    Ref {
        id: String,
    },
}

#[derive(Clone, Debug, PartialEq, Eq, uniffi::Record)]
pub struct LinkDefinition {
    pub id: String,
    pub label: String,
    pub url: String,
}

#[derive(Clone, Debug, PartialEq, Eq, uniffi::Record)]
pub struct NoteDefinition {
    pub id: String,
    pub label: String,
}

/// How a block, or a whole text, looks.
#[derive(Clone, Debug, Default, PartialEq, Eq, uniffi::Record)]
pub struct Look {
    pub spans: Vec<StyleSpan>,
    pub lines: Vec<LineStyle>,
    pub markers: Vec<Marker>,
    /// Each fence's lines, from the start of the first through the end of
    /// the last.
    pub fences: Vec<TextRange>,
    pub code: Vec<FenceCode>,
    pub tables: Vec<Table>,
    pub links: Vec<Link>,
    pub link_definitions: Vec<LinkDefinition>,
    pub note_definitions: Vec<NoteDefinition>,
}

/// Where a block is in the text, without the blank lines around it.
#[derive(Clone, Copy, Debug, PartialEq, Eq, uniffi::Record)]
pub struct BlockInfo {
    pub range: TextRange,
    /// The text's line the block starts on.
    pub line: u32,
}

/// Which blocks a change drew differently, by their index. The blocks from
/// `at` up to `at + removed` before the change are gone, and the ones from
/// `at` up to `at + added` stand in their place. The blocks in `reread`
/// kept their text but read differently.
#[derive(Clone, Debug, Default, PartialEq, Eq, uniffi::Record)]
pub struct Changed {
    pub at: u32,
    pub removed: u32,
    pub added: u32,
    pub reread: Vec<u32>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, uniffi::Enum)]
pub enum Key {
    Enter,
    Tab,
    ShiftTab,
    Backspace,
}

/// One replacement, by its range in the text before the edit.
#[derive(Clone, Debug, PartialEq, Eq, uniffi::Record)]
pub struct Change {
    pub range: TextRange,
    pub insert: String,
}

/// Changes that don't overlap, in text order, and where the selection goes
/// in the text after them.
#[derive(Clone, Debug, PartialEq, Eq, uniffi::Record)]
pub struct Edit {
    pub changes: Vec<Change>,
    pub selection: TextRange,
}

/// What the look draws.
#[derive(Clone, Debug, PartialEq, Eq, uniffi::Record)]
pub struct Options {
    pub fold_lines: bool,
    pub bullets: bool,
    pub tasks: bool,
    pub math: bool,
    pub images: bool,
    pub html: bool,
    /// Blocks the app draws itself.
    pub blocks: Vec<BlockRule>,
    /// The longest block, in characters, that reads as Markdown. A longer
    /// one stays plain, all but a fence it starts with.
    #[uniffi(default = 50000)]
    pub max_block: u64,
}

#[derive(Clone, Debug, PartialEq, Eq, uniffi::Enum)]
pub enum BlockRule {
    /// A fence whose info string starts with these words.
    Fence { info: String },
    /// A `:::name` container.
    Directive { name: String },
}
