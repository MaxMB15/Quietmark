// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

//! Live-preview Markdown editing: the part every editor view shares.
//!
//! The text is always the Markdown as written. [`look`] reads it and says
//! how it looks: which spans are bold or code, which lines are headings or
//! quotes, and which bits of syntax, the markers, hide while the selection
//! is away from them. A hidden marker can draw something in its place, such
//! as a bullet, a task's box or a formula. [`key`] says what a key does
//! where the Markdown gives it a meaning, such as Enter in a list, and every
//! edit it returns changes only the bytes it names.
//!
//! Offsets are UTF-8 byte offsets into the text, and lines count from 0. A
//! view that counts in UTF-16, as a web page or UIKit does, converts at its
//! edge with [`Utf16Map`].
//!
//! An editor keeps a [`Document`], which reads the text block by block so a
//! keystroke reads again only what it touched.

mod document;
mod edit;
mod look;
mod parse;
mod utf16;
mod view;

pub use document::{BlockLook, Changed, Document, Mark};
pub use edit::{Change, Edit, Key, key, toggle_task};
#[doc(hidden)]
pub use look::look_marked;
pub use look::{look, look_with};
pub use utf16::Utf16Map;
pub use view::view;

/// A run of the text, from `from` up to but not including `to`.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct Range {
    pub from: usize,
    pub to: usize,
}

impl Range {
    pub const fn new(from: usize, to: usize) -> Self {
        Self { from, to }
    }

    pub const fn caret(at: usize) -> Self {
        Self { from: at, to: at }
    }

    pub const fn len(self) -> usize {
        self.to - self.from
    }

    pub const fn is_empty(self) -> bool {
        self.from == self.to
    }

    /// Whether a selection touches this range. Both ends count, so a caret
    /// just before or just past a span is in it, which lets Backspace after
    /// `**bold**` see the `**` it deletes.
    pub const fn touches(self, selection: Range) -> bool {
        selection.from <= self.to && selection.to >= self.from
    }
}

/// The longest block the presets read as Markdown, in characters.
pub const MAX_BLOCK: usize = 50_000;

/// What the look draws. A note turns on more of it than a message box.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Options {
    /// A fence's own lines, a heading's underline and a table's
    /// delimiter row fold away while the selection is off their block. A
    /// message box, where every line should stay put, turns it off.
    pub fold_lines: bool,
    /// A list's `-`, `*` or `+` draws as a bullet while the caret is off it.
    pub bullets: bool,
    /// A task's `[ ]` or `[x]` draws as a box while the caret is off it.
    pub tasks: bool,
    /// `$x$` in a sentence and `$$` blocks draw as formulas.
    pub math: bool,
    /// A picture on a line of its own draws.
    pub images: bool,
    /// Raw HTML that a rendered reply would draw draws: a paired tag such
    /// as `<kbd>` styles what it holds, `<br>` breaks the line, a block such
    /// as `<details>` draws whole, and a comment dims.
    pub html: bool,
    /// Blocks the app draws itself, such as a Mermaid fence.
    pub blocks: Vec<BlockRule>,
    /// Directives the app draws itself, by name and form. Any other
    /// directive stays text, so `Note:this` or `10:30` never draws.
    pub directives: Vec<DirectiveRule>,
    /// The longest block, in characters, that reads as Markdown. A block
    /// reads again on every change in it, so a longer one stays plain,
    /// all but a fence it starts with, which reads from its lines.
    pub max_block: usize,
}

impl Options {
    /// Everything on, as a note editor wants it.
    pub fn note() -> Self {
        Self {
            fold_lines: true,
            bullets: true,
            tasks: true,
            math: true,
            images: true,
            html: true,
            blocks: vec![BlockRule::fence("mermaid")],
            directives: Vec::new(),
            max_block: MAX_BLOCK,
        }
    }

    /// A message box: every line stays put and markers only hide.
    pub fn message() -> Self {
        Self {
            fold_lines: false,
            bullets: false,
            tasks: false,
            math: true,
            images: false,
            html: false,
            blocks: vec![BlockRule::fence("mermaid")],
            directives: Vec::new(),
            max_block: MAX_BLOCK,
        }
    }
}

impl Options {
    /// Whether the app draws the directive `name` in `form`. A
    /// [`BlockRule::Directive`] draws its name as a container.
    pub(crate) fn draws(&self, name: &str, form: Form) -> bool {
        self.directives
            .iter()
            .any(|rule| rule.name == name && rule.forms.contains(&form))
            || (form == Form::Container
                && self.blocks.iter().any(
                    |rule| matches!(rule, BlockRule::Directive { name: wanted } if wanted == name),
                ))
    }

    /// Whether the app draws any directive in `form`.
    pub(crate) fn draws_any(&self, form: Form) -> bool {
        self.directives
            .iter()
            .any(|rule| rule.forms.contains(&form))
            || (form == Form::Container
                && self
                    .blocks
                    .iter()
                    .any(|rule| matches!(rule, BlockRule::Directive { .. })))
    }
}

impl Default for Options {
    fn default() -> Self {
        Self::note()
    }
}

/// A block the app draws itself while the selection is off it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum BlockRule {
    /// A fence whose info string starts with these words, such as `mermaid`
    /// or `html visual`.
    Fence { info: String },
    /// A `:::name` container, as the generic directives proposal writes one.
    /// It draws as [`DirectiveRule`] with only [`Form::Container`] does.
    Directive { name: String },
}

impl BlockRule {
    pub fn fence(info: &str) -> Self {
        Self::Fence {
            info: info.to_owned(),
        }
    }

    pub fn directive(name: &str) -> Self {
        Self::Directive {
            name: name.to_owned(),
        }
    }
}

/// One of the three ways the generic directives proposal writes a
/// directive.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Form {
    /// `:::name` on a line of its own, holding Markdown up to a line of
    /// colons that closes it.
    Container,
    /// `::name[label]{attributes}` on a line of its own.
    Leaf,
    /// `:name[label]{attributes}` in a sentence.
    Text,
}

/// A directive the app draws itself: its name, and the forms it draws in.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DirectiveRule {
    pub name: String,
    pub forms: Vec<Form>,
}

impl DirectiveRule {
    pub fn new(name: &str, forms: &[Form]) -> Self {
        Self {
            name: name.to_owned(),
            forms: forms.to_vec(),
        }
    }
}

/// A directive the text holds, as remark-directive reads it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Directive {
    pub name: String,
    pub form: Form,
    /// Its whole source, from its first colon to the end of its name, label
    /// or attributes, whichever comes last. A leaf's takes in the white
    /// space after it on its line, and a container's runs through its
    /// closing line.
    pub range: Range,
    /// What its `[label]` holds, as written.
    pub label: Option<Labelled>,
    pub attributes: Attributes,
    /// Its `{attributes}` as written, braces and all, or empty.
    pub raw_attributes: String,
    /// A container's lines between its opening and closing ones.
    pub body: Option<Range>,
    /// Where the caret goes to edit it.
    pub caret: usize,
}

impl Directive {
    /// Moves every offset in it by `by`, as a block's look placed in the
    /// whole text needs.
    pub(crate) fn shift(&mut self, by: usize) {
        let moved = |range: Range| Range::new(range.from + by, range.to + by);
        self.range = moved(self.range);
        if let Some(label) = &mut self.label {
            label.range = moved(label.range);
        }
        self.body = self.body.map(moved);
        self.caret += by;
    }
}

/// A directive's label: its Markdown as written, and where that is.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Labelled {
    pub text: String,
    pub range: Range,
}

/// A directive's `{attributes}`, with character references decoded.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Attributes {
    /// The last `#id` or `id=`.
    pub id: Option<String>,
    /// Each `.class`, and each word of each `class=`, in order.
    pub classes: Vec<String>,
    /// The other attributes in the order written, a bare `key` with an
    /// empty value. A key can come more than once, and the last one wins.
    pub pairs: Vec<(String, String)>,
}

impl Attributes {
    /// The value of the last attribute named `key`.
    pub fn get(&self, key: &str) -> Option<&str> {
        self.pairs
            .iter()
            .rev()
            .find(|(name, _)| name == key)
            .map(|(_, value)| value.as_str())
    }
}

/// How a text looks. Only which markers show depends on the selection, so a
/// view reads the look once per change and asks [`Marker::shows`] as the
/// selection moves.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Look {
    /// Inline styles, such as bold or a link's text. They can nest.
    pub spans: Vec<Span>,
    /// The lines that have a block style, in order.
    pub lines: Vec<LineLook>,
    /// Syntax that hides while the selection is off it, in text order.
    pub markers: Vec<Marker>,
    /// The lines of each fence, where Enter adds a line and nothing else.
    pub fences: Vec<Fence>,
    /// The code of each fence that names a language, for syntax colours.
    pub code: Vec<FenceCode>,
    /// Tables, which a view lays out as a grid around their cells' text.
    pub tables: Vec<Table>,
    /// Links, which a view can open on a click.
    pub links: Vec<Link>,
    /// The link and footnote definitions the text holds itself.
    pub defines: Definitions,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Span {
    pub range: Range,
    pub style: SpanStyle,
}

#[derive(Clone, Debug, PartialEq, Eq)]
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

/// A line's block style. A line can be in a quote and a fence at once.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct LineLook {
    pub line: usize,
    /// A heading's level as written, 1 through 6.
    pub heading: Option<u8>,
    /// How many quotes deep the line is.
    pub quote: u8,
    pub code: Option<CodeLine>,
    /// A thematic break on a line of its own.
    pub rule: bool,
    /// A ticked task's line.
    pub task_done: bool,
    /// A callout's kind in lower case, such as `note` for `> [!NOTE]`.
    pub callout: Option<String>,
    pub table: bool,
}

/// A line of a fence or a formula block.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct CodeLine {
    pub first: bool,
    pub last: bool,
    /// One of the block's own fence lines, not its code.
    pub fence: bool,
}

/// Syntax that hides while the selection is off `reveal`, and may draw
/// something in its place.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Marker {
    pub range: Range,
    /// It shows while the selection touches this, and always when `None`,
    /// as an ordered list's number does.
    pub reveal: Option<Range>,
    /// What draws in its place while it hides.
    pub glyph: Option<Glyph>,
    /// A line that folds away while it hides, since nothing else is on it.
    pub fold: Option<usize>,
}

impl Marker {
    /// Whether it shows with the selection at `selection`.
    pub fn shows(&self, selection: Range) -> bool {
        self.reveal.is_none_or(|reveal| reveal.touches(selection))
    }
}

/// What draws in a hidden marker's place.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Glyph {
    /// A list's dash, star or plus.
    Bullet,
    /// A task's `[ ]` or `[x]`. A click on it ticks the task through
    /// [`toggle_task`].
    TaskBox { checked: bool },
    /// A thematic break's line.
    Rule,
    /// A table's `|` between cells.
    CellBorder,
    /// A `<br>`, which breaks the line.
    LineBreak,
    /// A footnote call, drawn as its number. Calls number in the order of
    /// their first call, with the calls in footnotes' own text after the
    /// rest, as a rendered reply numbers them.
    Footnote { id: String, number: u32 },
    /// A formula in a sentence, without its dollars.
    Formula { source: String },
    /// A text directive the app registered, such as `:abbr[HTML]`.
    Directive(Directive),
    /// A block on lines of its own, drawn whole.
    Block(Block),
}

/// A block drawn whole while the selection is off it. Its marker covers its
/// lines from the first through the last.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Block {
    pub kind: BlockKind,
    /// What it draws from, such as the formula without its `$$` lines.
    pub source: String,
    pub first: usize,
    pub last: usize,
    /// Where the caret goes to edit it.
    pub caret: usize,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum BlockKind {
    Math,
    /// A picture on a line of its own.
    Image {
        url: String,
        alt: String,
    },
    /// A quote that starts with `[!NOTE]` or another callout's kind.
    Callout {
        kind: String,
    },
    /// Raw HTML on lines of its own, from its opening tag through its
    /// closing one, such as `<details>`.
    Html,
    /// A fence the app registered with [`BlockRule::Fence`].
    Fence {
        info: String,
    },
    /// A container or leaf directive the app registered.
    Directive(Directive),
}

/// A fence's lines, from the first through the last.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Fence {
    pub first: usize,
    pub last: usize,
}

/// The code of a top-level fence that names its language, where its lines
/// hold it as written.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FenceCode {
    pub lang: String,
    pub range: Range,
}

/// A table, which a view lays out as a grid. Each cell's text stays the
/// text, the `|` between cells are markers that show on the selection's row
/// only, and the delimiter row is a marker that folds while the selection
/// is off the table.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Table {
    pub range: Range,
    pub align: Vec<Align>,
    pub delimiter: Range,
    /// The header row first.
    pub rows: Vec<Row>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Align {
    None,
    Left,
    Center,
    Right,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Row {
    pub range: Range,
    /// Each cell's text without the spaces around it. An empty cell is an
    /// empty range where its text would go.
    pub cells: Vec<Range>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Link {
    pub range: Range,
    pub target: LinkTarget,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum LinkTarget {
    Url(String),
    /// A reference link, by its definition's identifier.
    Ref(String),
}

/// The link and footnote definitions of a text, in the text's order.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Definitions {
    pub links: Vec<LinkDefinition>,
    pub notes: Vec<NoteDefinition>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LinkDefinition {
    /// The normalized label a reference matches on.
    pub id: String,
    /// The label as written.
    pub label: String,
    pub url: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NoteDefinition {
    pub id: String,
    pub label: String,
}
