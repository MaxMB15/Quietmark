// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

//! Turns the core's looks and edits, counted in UTF-8 bytes, into records
//! counted in UTF-16 code units, and back.

use quietmark::Utf16Map;

use crate::types::{
    Align, Attribute, Attributes, BlockKind, BlockRule, Change, CodeLine, Directive, DirectiveRule,
    DrawnBlock, Edit, FenceCode, Form, Glyph, Labelled, LineStyle, Link, LinkDefinition,
    LinkTarget, Look, Mark, Marker, NoteDefinition, Options, SpanStyle, StyleSpan, Table, TableRow,
    TextRange,
};

/// A count as the bindings carry it. A text past 4 GiB doesn't fit an
/// editor anyway, so the cap only keeps the conversion total.
pub fn unit(count: usize) -> u32 {
    u32::try_from(count).unwrap_or(u32::MAX)
}

/// Converts offsets in a slice of a text, `slice`, which starts `base`
/// bytes into the text. The units it gives count from the slice's start
/// too, so a block's look stays the same when text before it changes.
pub struct Units<'a> {
    map: &'a Utf16Map,
    slice: &'a str,
    base: usize,
    base_unit: usize,
    /// Where each of the slice's lines starts, in bytes from its start.
    line_starts: Vec<usize>,
}

impl<'a> Units<'a> {
    pub fn new(map: &'a Utf16Map, slice: &'a str, base: usize) -> Self {
        let line_starts = std::iter::once(0)
            .chain(slice.match_indices('\n').map(|(at, _)| at + 1))
            .collect();
        Self {
            map,
            slice,
            base,
            base_unit: map.to_utf16(base),
            line_starts,
        }
    }

    pub fn at(&self, byte: usize) -> u32 {
        unit(self.map.to_utf16(self.base + byte) - self.base_unit)
    }

    pub fn range(&self, range: quietmark::Range) -> TextRange {
        TextRange {
            from: self.at(range.from),
            to: self.at(range.to),
        }
    }

    /// A line's text in bytes, without its line break. A line past the
    /// slice's end is empty at its end.
    fn line_bytes(&self, line: usize) -> quietmark::Range {
        let Some(&start) = self.line_starts.get(line) else {
            return quietmark::Range::caret(self.slice.len());
        };
        let end = self
            .line_starts
            .get(line + 1)
            .map_or(self.slice.len(), |next| next - 1);
        let end = if self.slice[start..end].ends_with('\r') {
            end - 1
        } else {
            end
        };
        quietmark::Range::new(start, end)
    }

    pub fn look(&self, look: &quietmark::Look) -> Look {
        Look {
            spans: look
                .spans
                .iter()
                .map(|span| StyleSpan {
                    range: self.range(span.range),
                    style: span_style(&span.style),
                })
                .collect(),
            lines: look.lines.iter().map(|line| self.line(line)).collect(),
            markers: look
                .markers
                .iter()
                .map(|marker| self.marker(marker))
                .collect(),
            fences: look
                .fences
                .iter()
                .map(|fence| {
                    let first = self.line_bytes(fence.first);
                    let last = self.line_bytes(fence.last);
                    self.range(quietmark::Range::new(first.from, last.to))
                })
                .collect(),
            code: look
                .code
                .iter()
                .map(|code| FenceCode {
                    lang: code.lang.clone(),
                    range: self.range(code.range),
                })
                .collect(),
            tables: look.tables.iter().map(|table| self.table(table)).collect(),
            links: look
                .links
                .iter()
                .map(|link| Link {
                    range: self.range(link.range),
                    target: match &link.target {
                        quietmark::LinkTarget::Url(url) => LinkTarget::Url { url: url.clone() },
                        quietmark::LinkTarget::Ref(id) => LinkTarget::Ref { id: id.clone() },
                    },
                })
                .collect(),
            link_definitions: look
                .defines
                .links
                .iter()
                .map(|link| LinkDefinition {
                    id: link.id.clone(),
                    label: link.label.clone(),
                    url: link.url.clone(),
                })
                .collect(),
            note_definitions: look
                .defines
                .notes
                .iter()
                .map(|note| NoteDefinition {
                    id: note.id.clone(),
                    label: note.label.clone(),
                })
                .collect(),
        }
    }

    /// What of `look` meets `range`, ends included, each part whole: the
    /// spans, lines, fences, code, tables and links whose range meets it,
    /// and the markers whose range, reveal or drawn block meets it. The
    /// definitions come whole. Only those parts are converted, which is
    /// what a long block saves.
    pub fn look_in(&self, look: &quietmark::Look, range: TextRange) -> Look {
        let meets = |bytes: quietmark::Range| {
            let units = self.range(bytes);
            units.from <= range.to && units.to >= range.from
        };
        let lines = |first: usize, last: usize| {
            quietmark::Range::new(self.line_bytes(first).from, self.line_bytes(last).to)
        };
        let part = quietmark::Look {
            spans: kept(&look.spans, |span| meets(span.range)),
            lines: kept(&look.lines, |line| meets(self.line_bytes(line.line))),
            markers: kept(&look.markers, |marker| {
                meets(marker.range)
                    || marker.reveal.is_some_and(meets)
                    || matches!(&marker.glyph, Some(quietmark::Glyph::Block(block))
                        if meets(lines(block.first, block.last)))
            }),
            fences: kept(&look.fences, |fence| meets(lines(fence.first, fence.last))),
            code: kept(&look.code, |code| meets(code.range)),
            tables: kept(&look.tables, |table| meets(table.range)),
            links: kept(&look.links, |link| meets(link.range)),
            defines: look.defines.clone(),
        };
        self.look(&part)
    }

    fn line(&self, line: &quietmark::LineLook) -> LineStyle {
        LineStyle {
            line: unit(line.line),
            range: self.range(self.line_bytes(line.line)),
            heading: line.heading,
            quote: line.quote,
            code: line.code.map(|code| CodeLine {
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

    fn marker(&self, marker: &quietmark::Marker) -> Marker {
        Marker {
            range: self.range(marker.range),
            reveal: marker.reveal.map(|reveal| self.range(reveal)),
            glyph: marker.glyph.as_ref().map(|glyph| self.glyph(glyph)),
            fold: marker.fold.is_some(),
        }
    }

    fn glyph(&self, glyph: &quietmark::Glyph) -> Glyph {
        match glyph {
            quietmark::Glyph::Bullet => Glyph::Bullet,
            quietmark::Glyph::TaskBox { checked } => Glyph::TaskBox { checked: *checked },
            quietmark::Glyph::Rule => Glyph::Rule,
            quietmark::Glyph::CellBorder => Glyph::CellBorder,
            quietmark::Glyph::LineBreak => Glyph::LineBreak,
            quietmark::Glyph::Footnote { id, number } => Glyph::Footnote {
                id: id.clone(),
                number: *number,
            },
            quietmark::Glyph::Formula { source } => Glyph::Formula {
                source: source.clone(),
            },
            quietmark::Glyph::Directive(directive) => Glyph::Directive {
                directive: self.directive(directive),
            },
            quietmark::Glyph::Block(block) => {
                let first = self.line_bytes(block.first);
                let last = self.line_bytes(block.last);
                Glyph::Block {
                    block: DrawnBlock {
                        kind: self.block_kind(&block.kind),
                        source: block.source.clone(),
                        range: self.range(quietmark::Range::new(first.from, last.to)),
                        first_line: unit(block.first),
                        last_line: unit(block.last),
                        caret: self.at(block.caret),
                    },
                }
            }
        }
    }

    fn block_kind(&self, kind: &quietmark::BlockKind) -> BlockKind {
        match kind {
            quietmark::BlockKind::Math => BlockKind::Math,
            quietmark::BlockKind::Image { url, alt } => BlockKind::Image {
                url: url.clone(),
                alt: alt.clone(),
            },
            quietmark::BlockKind::Callout { kind } => BlockKind::Callout { kind: kind.clone() },
            quietmark::BlockKind::Html => BlockKind::Html,
            quietmark::BlockKind::Fence { info } => BlockKind::Fence { info: info.clone() },
            quietmark::BlockKind::Directive(directive) => BlockKind::Directive {
                name: directive.name.clone(),
                attributes: after_name(directive),
                directive: self.directive(directive),
            },
        }
    }

    pub fn directive(&self, directive: &quietmark::Directive) -> Directive {
        let attributes = &directive.attributes;
        Directive {
            name: directive.name.clone(),
            form: form_to(directive.form),
            range: self.range(directive.range),
            label: directive.label.as_ref().map(|label| Labelled {
                text: label.text.clone(),
                range: self.range(label.range),
            }),
            attributes: Attributes {
                id: attributes.id.clone(),
                classes: attributes.classes.clone(),
                pairs: attributes
                    .pairs
                    .iter()
                    .map(|(key, value)| Attribute {
                        key: key.clone(),
                        value: value.clone(),
                    })
                    .collect(),
            },
            raw_attributes: directive.raw_attributes.clone(),
            body: directive.body.map(|body| self.range(body)),
            caret: self.at(directive.caret),
        }
    }

    fn table(&self, table: &quietmark::Table) -> Table {
        Table {
            range: self.range(table.range),
            align: table
                .align
                .iter()
                .map(|align| match align {
                    quietmark::Align::None => Align::None,
                    quietmark::Align::Left => Align::Left,
                    quietmark::Align::Center => Align::Center,
                    quietmark::Align::Right => Align::Right,
                })
                .collect(),
            delimiter: self.range(table.delimiter),
            rows: table
                .rows
                .iter()
                .map(|row| TableRow {
                    range: self.range(row.range),
                    cells: row.cells.iter().map(|cell| self.range(*cell)).collect(),
                })
                .collect(),
        }
    }
}

fn span_style(style: &quietmark::SpanStyle) -> SpanStyle {
    match style {
        quietmark::SpanStyle::Strong => SpanStyle::Strong,
        quietmark::SpanStyle::Emphasis => SpanStyle::Emphasis,
        quietmark::SpanStyle::Strike => SpanStyle::Strike,
        quietmark::SpanStyle::Code => SpanStyle::Code,
        quietmark::SpanStyle::Link => SpanStyle::Link,
        quietmark::SpanStyle::Done => SpanStyle::Done,
        quietmark::SpanStyle::Comment => SpanStyle::Comment,
        quietmark::SpanStyle::Tag { name } => SpanStyle::Tag { name: name.clone() },
    }
}

/// What follows a directive's name on its opening line, as the old
/// `attributes` field gave it: its label in brackets, then its attributes.
fn after_name(directive: &quietmark::Directive) -> String {
    let label = directive
        .label
        .as_ref()
        .map(|label| format!("[{}]", label.text))
        .unwrap_or_default();
    format!("{label}{}", directive.raw_attributes)
}

/// The items `keep` keeps, copied.
fn kept<T: Clone>(items: &[T], keep: impl Fn(&T) -> bool) -> Vec<T> {
    items.iter().filter(|item| keep(item)).cloned().collect()
}

pub fn form_to(form: quietmark::Form) -> Form {
    match form {
        quietmark::Form::Container => Form::Container,
        quietmark::Form::Leaf => Form::Leaf,
        quietmark::Form::Text => Form::Text,
    }
}

pub fn form_from(form: Form) -> quietmark::Form {
    match form {
        Form::Container => quietmark::Form::Container,
        Form::Leaf => quietmark::Form::Leaf,
        Form::Text => quietmark::Form::Text,
    }
}

/// A UTF-16 range in a text as bytes, or `None` when it runs backwards or
/// past the text's end. An end between a surrogate pair's halves counts as
/// the character's start, as [`Utf16Map::to_byte`] does.
pub fn bytes(map: &Utf16Map, units: usize, range: TextRange) -> Option<quietmark::Range> {
    let (from, to) = (range.from as usize, range.to as usize);
    (from <= to && to <= units).then(|| quietmark::Range::new(map.to_byte(from), map.to_byte(to)))
}

/// A range of the whole text in bytes as UTF-16. It reads nothing of the
/// text, so it costs the same in a long text as in a short one.
pub fn units(map: &Utf16Map, range: quietmark::Range) -> TextRange {
    TextRange {
        from: unit(map.to_utf16(range.from)),
        to: unit(map.to_utf16(range.to)),
    }
}

/// Marks in UTF-16 as the core counts them, in bytes, leaving out one off
/// the text.
pub fn marks_to_bytes(map: &Utf16Map, units: usize, marks: &[Mark]) -> Vec<quietmark::Mark> {
    marks
        .iter()
        .filter_map(|mark| {
            Some(quietmark::Mark {
                id: mark.id.clone(),
                range: bytes(map, units, mark.range)?,
                kind: mark.kind.clone(),
            })
        })
        .collect()
}

/// An edit from the core in UTF-16: its changes counted in the text before
/// it, and its selection in the text after it. Both come from the map of
/// the text before and the changes' own text, so a key in a long text
/// neither copies it nor reads it again.
pub fn edit_to_units(edit: &quietmark::Edit, before: &Utf16Map) -> Edit {
    let at = |byte: usize| unit(before.to_utf16(byte));
    let after = |byte: usize| unit(unit_after(edit, before, byte));
    Edit {
        changes: edit
            .changes
            .iter()
            .map(|change| Change {
                range: TextRange {
                    from: at(change.range.from),
                    to: at(change.range.to),
                },
                insert: change.insert.clone(),
            })
            .collect(),
        selection: TextRange {
            from: after(edit.selection.from),
            to: after(edit.selection.to),
        },
    }
}

/// The UTF-16 offset of `byte` in the text after `edit`, whose changes are
/// in order and don't overlap. A byte inside a character counts as its
/// start, as it does in [`Utf16Map::to_utf16`].
fn unit_after(edit: &quietmark::Edit, before: &Utf16Map, byte: usize) -> usize {
    // Where the last change ended: in bytes of the text before the edit,
    // and in bytes and units of the text after it.
    let (mut old, mut new, mut new_unit) = (0, 0, 0);
    // The unit of a byte from `new` on that no change touched, read from
    // where it was before the edit.
    let kept = |old: usize, new: usize, new_unit: usize, byte: usize| {
        new_unit + before.to_utf16(old + byte - new) - before.to_utf16(old)
    };
    for change in &edit.changes {
        let from = change.range.from.max(old);
        let start = new + from - old;
        if byte < start {
            return kept(old, new, new_unit, byte);
        }
        let start_unit = kept(old, new, new_unit, start);
        let insert = &change.insert;
        if byte - start <= insert.len() {
            return start_unit + units_in(insert, byte - start);
        }
        old = change.range.to.max(from);
        new = start + insert.len();
        new_unit = start_unit + units_in(insert, insert.len());
    }
    kept(old, new, new_unit, byte)
}

/// The UTF-16 units in `text` up to `byte`, one inside a character
/// counting as its start.
fn units_in(text: &str, byte: usize) -> usize {
    text.char_indices()
        .take_while(|&(at, char)| at + char.len_utf8() <= byte)
        .map(|(_, char)| char.len_utf16())
        .sum()
}

/// An edit in UTF-16 as the core's, or `None` when a change runs off the
/// text, backwards, or into the change before it.
pub fn edit_to_bytes(edit: &Edit, map: &Utf16Map, units: usize) -> Option<quietmark::Edit> {
    let mut changes = Vec::with_capacity(edit.changes.len());
    let mut end = 0;
    for change in &edit.changes {
        let range = bytes(map, units, change.range)?;
        if range.from < end {
            return None;
        }
        end = range.to;
        changes.push(quietmark::Change {
            range,
            insert: change.insert.clone(),
        });
    }
    // The selection counts in the text after the edit, which only the core
    // reads again, so it passes through as given.
    Some(quietmark::Edit {
        changes,
        selection: quietmark::Range::new(edit.selection.from as usize, edit.selection.to as usize),
    })
}

pub fn options_from(options: &Options) -> quietmark::Options {
    quietmark::Options {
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
                BlockRule::Fence { info } => quietmark::BlockRule::fence(info),
                BlockRule::Directive { name } => quietmark::BlockRule::directive(name),
            })
            .collect(),
        directives: options
            .directives
            .iter()
            .map(|rule| quietmark::DirectiveRule {
                name: rule.name.clone(),
                forms: rule.forms.iter().copied().map(form_from).collect(),
            })
            .collect(),
        max_block: usize::try_from(options.max_block).unwrap_or(usize::MAX),
    }
}

pub fn options_to(options: &quietmark::Options) -> Options {
    Options {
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
                quietmark::BlockRule::Fence { info } => BlockRule::Fence { info: info.clone() },
                quietmark::BlockRule::Directive { name } => {
                    BlockRule::Directive { name: name.clone() }
                }
            })
            .collect(),
        directives: options
            .directives
            .iter()
            .map(|rule| DirectiveRule {
                name: rule.name.clone(),
                forms: rule.forms.iter().copied().map(form_to).collect(),
            })
            .collect(),
        max_block: u64::try_from(options.max_block).unwrap_or(u64::MAX),
    }
}
