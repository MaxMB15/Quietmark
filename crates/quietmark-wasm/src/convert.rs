// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

//! The core's types as a web page sees them: offsets in UTF-16 code units,
//! enums as tagged objects, and fields in camel case.
//!
//! The core's types carry no serde derives, so they stay free of a
//! dependency only the bindings need. These mirrors are plain Rust, which
//! keeps the conversion testable on the host, where calling into
//! JavaScript is impossible.

use quietmark::{
    Align, Block, BlockKind, BlockLook, BlockRule, Changed, Definitions, Directive, DirectiveRule,
    Edit, Form, Glyph, LineLook, Link, LinkTarget, Look, Mark, Marker, Options, Range, Span,
    SpanStyle, Table, Utf16Map,
};
use serde::{Deserialize, Serialize};

/// Turns byte offsets into UTF-16 offsets, counted from `base`. A block's
/// look counts from the block's start, and the block can start after wide
/// characters, so its offsets convert as absolute ones and subtract the
/// start's own.
pub struct Units<'a> {
    map: &'a Utf16Map,
    base: usize,
    base16: usize,
}

impl<'a> Units<'a> {
    pub fn whole(map: &'a Utf16Map) -> Self {
        Self {
            map,
            base: 0,
            base16: 0,
        }
    }

    pub fn from(map: &'a Utf16Map, base: usize) -> Self {
        Self {
            map,
            base,
            base16: map.to_utf16(base),
        }
    }

    pub fn at(&self, byte: usize) -> usize {
        self.map.to_utf16(self.base + byte) - self.base16
    }

    pub fn range(&self, range: Range) -> RangeJs {
        RangeJs {
            from: self.at(range.from),
            to: self.at(range.to),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct RangeJs {
    pub from: usize,
    pub to: usize,
}

#[derive(Debug, Serialize)]
pub struct LookJs {
    pub spans: Vec<SpanJs>,
    pub lines: Vec<LineLookJs>,
    pub markers: Vec<MarkerJs>,
    pub fences: Vec<FenceJs>,
    pub code: Vec<FenceCodeJs>,
    pub tables: Vec<TableJs>,
    pub links: Vec<LinkJs>,
    pub defines: DefinitionsJs,
}

impl LookJs {
    pub fn new(look: &Look, units: &Units) -> Self {
        Self {
            spans: look
                .spans
                .iter()
                .map(|each| SpanJs::new(each, units))
                .collect(),
            lines: look.lines.iter().map(LineLookJs::new).collect(),
            markers: look
                .markers
                .iter()
                .map(|each| MarkerJs::new(each, units))
                .collect(),
            fences: look
                .fences
                .iter()
                .map(|each| FenceJs {
                    first: each.first,
                    last: each.last,
                })
                .collect(),
            code: look
                .code
                .iter()
                .map(|each| FenceCodeJs {
                    lang: each.lang.clone(),
                    range: units.range(each.range),
                })
                .collect(),
            tables: look
                .tables
                .iter()
                .map(|each| TableJs::new(each, units))
                .collect(),
            links: look
                .links
                .iter()
                .map(|each| LinkJs::new(each, units))
                .collect(),
            defines: DefinitionsJs::new(&look.defines),
        }
    }
}

/// An inline style. A paired HTML tag's style is `tag`, with the tag's name
/// in `tag`, so every other style stays a plain string to compare.
#[derive(Debug, Serialize)]
pub struct SpanJs {
    pub range: RangeJs,
    pub style: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tag: Option<String>,
}

impl SpanJs {
    fn new(span: &Span, units: &Units) -> Self {
        let (style, tag) = match &span.style {
            SpanStyle::Strong => ("strong", None),
            SpanStyle::Emphasis => ("emphasis", None),
            SpanStyle::Strike => ("strike", None),
            SpanStyle::Code => ("code", None),
            SpanStyle::Link => ("link", None),
            SpanStyle::Done => ("done", None),
            SpanStyle::Comment => ("comment", None),
            SpanStyle::Tag { name } => ("tag", Some(name.clone())),
        };
        Self {
            range: units.range(span.range),
            style,
            tag,
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LineLookJs {
    pub line: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub heading: Option<u8>,
    pub quote: u8,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub code: Option<CodeLineJs>,
    pub rule: bool,
    pub task_done: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub callout: Option<String>,
    pub table: bool,
}

impl LineLookJs {
    fn new(line: &LineLook) -> Self {
        Self {
            line: line.line,
            heading: line.heading,
            quote: line.quote,
            code: line.code.map(|code| CodeLineJs {
                first: code.first,
                last: code.last,
                fence: code.fence,
            }),
            rule: line.rule,
            task_done: line.task_done,
            callout: line.callout.clone(),
            table: line.table,
        }
    }
}

#[derive(Debug, Serialize)]
pub struct CodeLineJs {
    pub first: bool,
    pub last: bool,
    pub fence: bool,
}

#[derive(Debug, Serialize)]
pub struct MarkerJs {
    pub range: RangeJs,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reveal: Option<RangeJs>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub glyph: Option<GlyphJs>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fold: Option<usize>,
}

impl MarkerJs {
    fn new(marker: &Marker, units: &Units) -> Self {
        Self {
            range: units.range(marker.range),
            reveal: marker.reveal.map(|reveal| units.range(reveal)),
            glyph: marker
                .glyph
                .as_ref()
                .map(|glyph| GlyphJs::new(glyph, units)),
            fold: marker.fold,
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum GlyphJs {
    Bullet,
    TaskBox { checked: bool },
    Rule,
    CellBorder,
    LineBreak,
    Footnote { id: String, number: u32 },
    Formula { source: String },
    Block { block: Box<BlockJs> },
    Directive { directive: Box<DirectiveJs> },
}

impl GlyphJs {
    fn new(glyph: &Glyph, units: &Units) -> Self {
        match glyph {
            Glyph::Bullet => Self::Bullet,
            Glyph::TaskBox { checked } => Self::TaskBox { checked: *checked },
            Glyph::Rule => Self::Rule,
            Glyph::CellBorder => Self::CellBorder,
            Glyph::LineBreak => Self::LineBreak,
            Glyph::Footnote { id, number } => Self::Footnote {
                id: id.clone(),
                number: *number,
            },
            Glyph::Formula { source } => Self::Formula {
                source: source.clone(),
            },
            Glyph::Block(block) => Self::Block {
                block: Box::new(BlockJs::new(block, units)),
            },
            Glyph::Directive(directive) => Self::Directive {
                directive: Box::new(DirectiveJs::new(directive, units)),
            },
        }
    }
}

/// A block drawn whole. Its kind is a string, with the kind's own fields
/// beside it, so a view can switch on `kind` and read them without another
/// level of nesting.
#[derive(Debug, Default, Serialize)]
pub struct BlockJs {
    pub kind: &'static str,
    pub source: String,
    pub first: usize,
    pub last: usize,
    pub caret: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub alt: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub callout: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub info: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub attributes: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub directive: Option<DirectiveJs>,
}

impl BlockJs {
    fn new(block: &Block, units: &Units) -> Self {
        let base = Self {
            kind: "",
            source: block.source.clone(),
            first: block.first,
            last: block.last,
            caret: units.at(block.caret),
            ..Self::default()
        };
        match &block.kind {
            BlockKind::Math => Self {
                kind: "math",
                ..base
            },
            BlockKind::Image { url, alt } => Self {
                kind: "image",
                url: Some(url.clone()),
                alt: Some(alt.clone()),
                ..base
            },
            BlockKind::Callout { kind } => Self {
                kind: "callout",
                callout: Some(kind.clone()),
                ..base
            },
            BlockKind::Html => Self {
                kind: "html",
                ..base
            },
            BlockKind::Fence { info } => Self {
                kind: "fence",
                info: Some(info.clone()),
                ..base
            },
            // `name` and `attributes` keep the 0.1 shape for one version:
            // `attributes` is what followed the name on the opening line.
            BlockKind::Directive(directive) => Self {
                kind: "directive",
                name: Some(directive.name.clone()),
                attributes: Some(after_name(directive)),
                directive: Some(DirectiveJs::new(directive, units)),
                ..base
            },
        }
    }
}

/// What followed a directive's name in the source, as 0.1 gave it.
fn after_name(directive: &Directive) -> String {
    let label = directive
        .label
        .as_ref()
        .map(|label| format!("[{}]", label.text))
        .unwrap_or_default();
    label + &directive.raw_attributes
}

/// A directive the app registered: `:name[label]{attributes}` in a line,
/// `::name` on a line of its own, or a `:::name` container. A label, body
/// or id it lacks crosses as null, as the types say.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DirectiveJs {
    pub name: String,
    pub form: &'static str,
    pub range: RangeJs,
    pub label: Option<LabelledJs>,
    pub attributes: AttributesJs,
    pub raw_attributes: String,
    pub body: Option<RangeJs>,
    pub caret: usize,
}

impl DirectiveJs {
    fn new(directive: &Directive, units: &Units) -> Self {
        Self {
            name: directive.name.clone(),
            form: form_name(directive.form),
            range: units.range(directive.range),
            label: directive.label.as_ref().map(|label| LabelledJs {
                text: label.text.clone(),
                range: units.range(label.range),
            }),
            attributes: AttributesJs {
                id: directive.attributes.id.clone(),
                classes: directive.attributes.classes.clone(),
                pairs: directive.attributes.pairs.clone(),
            },
            raw_attributes: directive.raw_attributes.clone(),
            body: directive.body.map(|body| units.range(body)),
            caret: units.at(directive.caret),
        }
    }
}

#[derive(Debug, Serialize)]
pub struct LabelledJs {
    pub text: String,
    pub range: RangeJs,
}

/// `{#id .class key=value}`, read the way remark-directive reads it.
#[derive(Debug, Serialize)]
pub struct AttributesJs {
    pub id: Option<String>,
    pub classes: Vec<String>,
    pub pairs: Vec<(String, String)>,
}

fn form_name(form: Form) -> &'static str {
    match form {
        Form::Container => "container",
        Form::Leaf => "leaf",
        Form::Text => "text",
    }
}

#[derive(Debug, Serialize)]
pub struct FenceJs {
    pub first: usize,
    pub last: usize,
}

#[derive(Debug, Serialize)]
pub struct FenceCodeJs {
    pub lang: String,
    pub range: RangeJs,
}

#[derive(Debug, Serialize)]
pub struct TableJs {
    pub range: RangeJs,
    pub align: Vec<&'static str>,
    pub delimiter: RangeJs,
    pub rows: Vec<RowJs>,
}

impl TableJs {
    fn new(table: &Table, units: &Units) -> Self {
        Self {
            range: units.range(table.range),
            align: table
                .align
                .iter()
                .map(|align| match align {
                    Align::None => "none",
                    Align::Left => "left",
                    Align::Center => "center",
                    Align::Right => "right",
                })
                .collect(),
            delimiter: units.range(table.delimiter),
            rows: table
                .rows
                .iter()
                .map(|row| RowJs {
                    range: units.range(row.range),
                    cells: row.cells.iter().map(|cell| units.range(*cell)).collect(),
                })
                .collect(),
        }
    }
}

#[derive(Debug, Serialize)]
pub struct RowJs {
    pub range: RangeJs,
    pub cells: Vec<RangeJs>,
}

/// A link: `url` for an inline target, `ref` for a reference link's
/// definition identifier, which `defines.links` resolves.
#[derive(Debug, Serialize)]
pub struct LinkJs {
    pub range: RangeJs,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(rename = "ref", skip_serializing_if = "Option::is_none")]
    pub reference: Option<String>,
}

impl LinkJs {
    fn new(link: &Link, units: &Units) -> Self {
        let (url, reference) = match &link.target {
            LinkTarget::Url(url) => (Some(url.clone()), None),
            LinkTarget::Ref(id) => (None, Some(id.clone())),
        };
        Self {
            range: units.range(link.range),
            url,
            reference,
        }
    }
}

#[derive(Debug, Serialize)]
pub struct DefinitionsJs {
    pub links: Vec<LinkDefinitionJs>,
    pub notes: Vec<NoteDefinitionJs>,
}

impl DefinitionsJs {
    fn new(defines: &Definitions) -> Self {
        Self {
            links: defines
                .links
                .iter()
                .map(|each| LinkDefinitionJs {
                    id: each.id.clone(),
                    label: each.label.clone(),
                    url: each.url.clone(),
                })
                .collect(),
            notes: defines
                .notes
                .iter()
                .map(|each| NoteDefinitionJs {
                    id: each.id.clone(),
                    label: each.label.clone(),
                })
                .collect(),
        }
    }
}

#[derive(Debug, Serialize)]
pub struct LinkDefinitionJs {
    pub id: String,
    pub label: String,
    pub url: String,
}

#[derive(Debug, Serialize)]
pub struct NoteDefinitionJs {
    pub id: String,
    pub label: String,
}

/// A block's look: its range in the whole text, the line it starts on, and
/// its look counted from that start.
#[derive(Debug, Serialize)]
pub struct BlockLookJs {
    pub range: RangeJs,
    pub line: usize,
    pub look: LookJs,
}

impl BlockLookJs {
    pub fn new(block: &BlockLook, map: &Utf16Map) -> Self {
        let whole = Units::whole(map);
        Self {
            range: whole.range(block.range),
            line: block.line,
            look: LookJs::new(&block.look, &Units::from(map, block.range.from)),
        }
    }
}

#[derive(Debug, Serialize)]
pub struct ChangedJs {
    pub at: usize,
    pub removed: usize,
    pub added: usize,
    pub reread: Vec<usize>,
}

impl From<Changed> for ChangedJs {
    fn from(changed: Changed) -> Self {
        Self {
            at: changed.at,
            removed: changed.removed,
            added: changed.added,
            reread: changed.reread,
        }
    }
}

/// An edit in UTF-16: the changes count in the text before it, and the
/// selection in the text after it, as the core's [`Edit`] does.
#[derive(Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct EditJs {
    pub changes: Vec<ChangeJs>,
    pub selection: RangeJs,
}

#[derive(Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ChangeJs {
    pub range: RangeJs,
    pub insert: String,
}

impl EditJs {
    /// Converts a core edit on `text`, whose map is `map`. The selection
    /// counts in the text after the edit, so that text is mapped too.
    pub fn new(edit: &Edit, text: &str, map: &Utf16Map) -> Self {
        let units = Units::whole(map);
        let after = Utf16Map::new(&edit.apply(text));
        let after = Units::whole(&after);
        Self {
            changes: edit
                .changes
                .iter()
                .map(|change| ChangeJs {
                    range: units.range(change.range),
                    insert: change.insert.clone(),
                })
                .collect(),
            selection: after.range(edit.selection),
        }
    }

    /// Converts back to a core edit on a text whose byte length is `len`.
    /// The core applies an edit by slicing, so changes that run backwards,
    /// overlap or pass the end are refused here rather than trap.
    pub fn to_edit(&self, map: &Utf16Map, len: usize) -> Result<Edit, String> {
        let mut changes = Vec::with_capacity(self.changes.len());
        let mut at = 0;
        for change in &self.changes {
            let from = map.to_byte(change.range.from);
            let to = map.to_byte(change.range.to);
            if from < at || to < from || to > len {
                return Err(format!(
                    "change {}..{} runs backwards, overlaps another or passes the text's end",
                    change.range.from, change.range.to
                ));
            }
            changes.push(quietmark::Change {
                range: Range::new(from, to),
                insert: change.insert.clone(),
            });
            at = to;
        }
        // Applying an edit ignores its selection, so it needs no mapping.
        Ok(Edit {
            changes,
            selection: Range::default(),
        })
    }
}

/// Options as a page writes them. A field left out keeps the note preset's
/// value, so `{ math: false }` is a note without formulas.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct OptionsJs {
    pub fold_lines: bool,
    pub bullets: bool,
    pub tasks: bool,
    pub math: bool,
    pub images: bool,
    pub html: bool,
    pub blocks: Vec<BlockRuleJs>,
    pub directives: Vec<DirectiveRuleJs>,
    pub max_block: usize,
}

/// A directive the app draws, written `{ name: "file", forms: ["text"] }`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct DirectiveRuleJs {
    pub name: String,
    pub forms: Vec<FormJs>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FormJs {
    Container,
    Leaf,
    Text,
}

impl From<FormJs> for Form {
    fn from(form: FormJs) -> Self {
        match form {
            FormJs::Container => Form::Container,
            FormJs::Leaf => Form::Leaf,
            FormJs::Text => Form::Text,
        }
    }
}

impl From<Form> for FormJs {
    fn from(form: Form) -> Self {
        match form {
            Form::Container => FormJs::Container,
            Form::Leaf => FormJs::Leaf,
            Form::Text => FormJs::Text,
        }
    }
}

/// A run of text the app owns, which the reader sees as plain characters
/// and the caret steps over whole.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct MarkJs {
    pub id: String,
    pub range: RangeJs,
    pub kind: String,
}

impl MarkJs {
    pub fn new(mark: &Mark, map: &Utf16Map) -> Self {
        Self {
            id: mark.id.clone(),
            range: Units::whole(map).range(mark.range),
            kind: mark.kind.clone(),
        }
    }

    pub fn to_mark(&self, map: &Utf16Map) -> Mark {
        Mark {
            id: self.id.clone(),
            range: Range::new(map.to_byte(self.range.from), map.to_byte(self.range.to)),
            kind: self.kind.clone(),
        }
    }
}

/// A registered block, written `{ fence: "mermaid" }` or
/// `{ directive: "note" }`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum BlockRuleJs {
    Fence(String),
    Directive(String),
}

impl Default for OptionsJs {
    fn default() -> Self {
        Self::from(&Options::note())
    }
}

impl From<&Options> for OptionsJs {
    fn from(options: &Options) -> Self {
        Self {
            fold_lines: options.fold_lines,
            bullets: options.bullets,
            tasks: options.tasks,
            math: options.math,
            images: options.images,
            html: options.html,
            blocks: options
                .blocks
                .iter()
                .map(|rule| match rule {
                    BlockRule::Fence { info } => BlockRuleJs::Fence(info.clone()),
                    BlockRule::Directive { name } => BlockRuleJs::Directive(name.clone()),
                })
                .collect(),
            directives: options
                .directives
                .iter()
                .map(|rule| DirectiveRuleJs {
                    name: rule.name.clone(),
                    forms: rule.forms.iter().map(|&form| form.into()).collect(),
                })
                .collect(),
            max_block: options.max_block,
        }
    }
}

impl From<&OptionsJs> for Options {
    fn from(options: &OptionsJs) -> Self {
        Self {
            fold_lines: options.fold_lines,
            bullets: options.bullets,
            tasks: options.tasks,
            math: options.math,
            images: options.images,
            html: options.html,
            blocks: options
                .blocks
                .iter()
                .map(|rule| match rule {
                    BlockRuleJs::Fence(info) => BlockRule::fence(info),
                    BlockRuleJs::Directive(name) => BlockRule::directive(name),
                })
                .collect(),
            directives: options
                .directives
                .iter()
                .map(|rule| DirectiveRule {
                    name: rule.name.clone(),
                    forms: rule.forms.iter().map(|&form| form.into()).collect(),
                })
                .collect(),
            max_block: options.max_block,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use quietmark::{Document, Key};

    #[test]
    fn counts_spans_in_utf16() {
        // "é" is two bytes and one unit, "😀" four bytes and two units. The
        // span is the words inside the stars.
        let text = "é 😀 **b**";
        let map = Utf16Map::new(text);
        let look = LookJs::new(
            &quietmark::look(text, &Options::note()),
            &Units::whole(&map),
        );
        let strong = look
            .spans
            .iter()
            .find(|span| span.style == "strong")
            .unwrap();
        assert_eq!(strong.range, RangeJs { from: 7, to: 8 });
    }

    #[test]
    fn counts_a_block_from_its_own_start() {
        let text = "😀 one\n\n**two**";
        let document = Document::new(text, Options::note());
        let map = Utf16Map::new(text);
        let blocks: Vec<_> = document
            .blocks()
            .iter()
            .map(|block| BlockLookJs::new(block, &map))
            .collect();
        let last = blocks.last().unwrap();
        let strong = last
            .look
            .spans
            .iter()
            .find(|span| span.style == "strong")
            .unwrap();
        let units: Vec<u16> = text.encode_utf16().collect();
        let from = last.range.from + strong.range.from;
        let to = last.range.from + strong.range.to;
        assert_eq!(String::from_utf16(&units[from..to]).unwrap(), "two");
    }

    #[test]
    fn maps_an_edit_both_ways() {
        let text = "- é\n";
        let map = Utf16Map::new(text);
        let edit = quietmark::key(text, Range::caret(4), Key::Enter).unwrap();
        let js = EditJs::new(&edit, text, &map);
        let after = edit.apply(text);
        let units: Vec<u16> = after.encode_utf16().collect();
        assert!(js.selection.to <= units.len());
        let back = js.to_edit(&map, text.len()).unwrap();
        assert_eq!(back.apply(text), after);
    }

    #[test]
    fn refuses_changes_out_of_order() {
        let map = Utf16Map::new("abc");
        let edit = EditJs {
            changes: vec![
                ChangeJs {
                    range: RangeJs { from: 2, to: 3 },
                    insert: String::new(),
                },
                ChangeJs {
                    range: RangeJs { from: 0, to: 1 },
                    insert: String::new(),
                },
            ],
            selection: RangeJs { from: 0, to: 0 },
        };
        assert!(edit.to_edit(&map, 3).is_err());
        let past = EditJs {
            changes: vec![ChangeJs {
                range: RangeJs { from: 2, to: 9 },
                insert: String::new(),
            }],
            selection: RangeJs { from: 0, to: 0 },
        };
        assert!(past.to_edit(&map, 3).is_err());
    }

    #[test]
    fn options_round_trip() {
        for options in [Options::note(), Options::message()] {
            assert_eq!(Options::from(&OptionsJs::from(&options)), options);
        }
    }
}
