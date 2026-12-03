// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

//! How a text looks: its styles, its markers and what they draw.
//!
//! The text parses once with markdown-rs, and a walk over its tree turns
//! each construct into spans, line styles and markers. A few things the
//! tree doesn't hold, such as a table's delimiter row or a `:::` container,
//! come from the text's lines.

mod callout;
mod directive;
mod dollars;
mod html;
mod lines;
mod table;
mod walk;

#[cfg(test)]
mod tests;

use std::collections::{BTreeMap, HashMap, HashSet};

use markdown::mdast::Node;
use markdown::{Constructs, ParseOptions};

use crate::{
    Block, BlockKind, Definitions, Fence, FenceCode, Glyph, LineLook, Link, Look, Marker, Options,
    Range, Span, SpanStyle, Table,
};

use lines::Lines;

/// How `text` looks.
pub fn look(text: &str, options: &Options) -> Look {
    look_with(text, options, &Definitions::default())
}

/// How `text` looks when it's one block of a longer text, whose other
/// blocks hold `defined`. A reference link or a footnote call only reads as
/// one when its definition is somewhere in the text.
pub fn look_with(text: &str, options: &Options, defined: &Definitions) -> Look {
    // The other blocks' definitions go before the text, so a reference in
    // it finds them, and the nodes they make are left out by where they
    // start. Ahead of the text they can't change how it reads, as they
    // could after it if it ended in an open block.
    let prefix = if text.contains('[') {
        definitions_prefix(defined)
    } else {
        String::new()
    };
    let dollar = if options.math {
        dollars::stand_in(&[&prefix, text])
    } else {
        None
    };
    let mut source = String::with_capacity(prefix.len() + text.len());
    source.push_str(&dollars::guard(&prefix, dollar));
    source.push_str(&dollars::guard(text, dollar));

    let parse = ParseOptions {
        constructs: Constructs {
            math_flow: options.math,
            math_text: options.math,
            ..Constructs::gfm()
        },
        ..ParseOptions::gfm()
    };
    // Without MDX, which isn't on, parsing can't fail, but an empty look is
    // the safe answer if it ever does.
    let Ok(root) = markdown::to_mdast(&source, &parse) else {
        return Look::default();
    };
    let nodes: Vec<&Node> = root
        .children()
        .map(|children| {
            children
                .iter()
                .filter(|node| {
                    node.position()
                        .is_some_and(|position| position.start.offset >= prefix.len())
                })
                .collect()
        })
        .unwrap_or_default();

    let mut builder = Builder::new(text, options, prefix.len(), dollar);
    for node in &nodes {
        builder.walk(node, true, 0);
    }
    if options.html {
        builder.html_blocks(&nodes);
    }
    builder.directives(&nodes);
    builder.finish()
}

/// One line for each definition the other blocks hold, then a paragraph
/// that ends any footnote they open, so a text that starts indented reads
/// as it would on its own.
fn definitions_prefix(defined: &Definitions) -> String {
    let mut prefix = String::new();
    let labels = defined
        .links
        .iter()
        .map(|link| ("", &link.label))
        .chain(defined.notes.iter().map(|note| ("^", &note.label)));
    for (caret, label) in labels {
        let label = label.split_whitespace().collect::<Vec<_>>().join(" ");
        if !label.is_empty() {
            prefix.push_str(&format!("[{caret}{label}]: x\n"));
        }
    }
    if !prefix.is_empty() {
        prefix.push_str("\nx\n\n");
    }
    prefix
}

/// A footnote call, numbered once the whole text is read.
struct Call {
    range: Range,
    id: String,
    in_definition: bool,
}

/// What the walk has found so far.
struct Builder<'a> {
    text: &'a str,
    lines: Lines<'a>,
    options: &'a Options,
    /// Where the text starts in what was parsed.
    base: usize,
    /// What stood in for each `$` that isn't math while the text parsed.
    dollar: Option<u8>,
    spans: Vec<Span>,
    looks: BTreeMap<usize, LineLook>,
    markers: Vec<Marker>,
    fences: Vec<Fence>,
    code: Vec<FenceCode>,
    tables: Vec<Table>,
    links: Vec<Link>,
    calls: Vec<Call>,
    defines: Definitions,
    link_ids: HashSet<String>,
    note_ids: HashSet<String>,
    /// How many quotes deep the walk is.
    quote_depth: usize,
    /// Whether the walk is in a footnote's own text.
    in_definition: bool,
}

impl<'a> Builder<'a> {
    fn new(text: &'a str, options: &'a Options, base: usize, dollar: Option<u8>) -> Self {
        Self {
            text,
            lines: Lines::new(text),
            options,
            base,
            dollar,
            spans: Vec::new(),
            looks: BTreeMap::new(),
            markers: Vec::new(),
            fences: Vec::new(),
            code: Vec::new(),
            tables: Vec::new(),
            links: Vec::new(),
            calls: Vec::new(),
            defines: Definitions::default(),
            link_ids: HashSet::new(),
            note_ids: HashSet::new(),
            quote_depth: 0,
            in_definition: false,
        }
    }

    /// Where a node is in the text, or `None` when it has no position or
    /// isn't in the text at all.
    fn range_of(&self, node: &Node) -> Option<Range> {
        let position = node.position()?;
        let from = position.start.offset.checked_sub(self.base)?;
        let to = position.end.offset.checked_sub(self.base)?;
        (from <= to && to <= self.text.len()).then_some(Range::new(from, to))
    }

    /// The text of a range, or nothing when the range isn't in it.
    fn slice(&self, range: Range) -> &'a str {
        self.text.get(range.from..range.to).unwrap_or("")
    }

    /// A value from the tree with each `$` the guard swapped put back.
    fn restore(&self, value: &str) -> String {
        dollars::restore(value, self.dollar)
    }

    fn line(&mut self, line: usize) -> &mut LineLook {
        self.looks.entry(line).or_insert_with(|| LineLook {
            line,
            ..LineLook::default()
        })
    }

    fn span(&mut self, from: usize, to: usize, style: SpanStyle) {
        if from < to && to <= self.text.len() {
            self.spans.push(Span {
                range: Range::new(from, to),
                style,
            });
        }
    }

    /// Syntax that hides while the selection is off `reveal`, or always
    /// shows when it's `None`.
    fn marker(&mut self, from: usize, to: usize, reveal: Option<Range>) {
        self.marker_with(from, to, reveal, None, None);
    }

    fn marker_with(
        &mut self,
        from: usize,
        to: usize,
        reveal: Option<Range>,
        glyph: Option<Glyph>,
        fold: Option<usize>,
    ) {
        if from < to && to <= self.text.len() {
            self.markers.push(Marker {
                range: Range::new(from, to),
                reveal,
                glyph,
                fold,
            });
        }
    }

    /// A whole line that folds away while the selection is off `block`.
    fn fold(&mut self, line: usize, block: Range) {
        let range = self.lines.range(line, line);
        self.marker_with(range.from, range.to, Some(block), None, Some(line));
    }

    /// A block on lines of its own that draws whole, from the start of its
    /// first line through the end of its last. Only one at the top level
    /// draws, since one in a list or a quote shares its lines with the
    /// list's or the quote's marks. Says whether it draws.
    fn block(
        &mut self,
        top: bool,
        kind: BlockKind,
        source: String,
        lines: (usize, usize),
        caret: usize,
    ) -> bool {
        let (first, last) = lines;
        if !top {
            return false;
        }
        // A picture inside a drawing would need the view to fetch it, and
        // a page that could embed one is left as text for the same reason.
        if !matches!(kind, BlockKind::Image { .. }) && source.contains("![") {
            return false;
        }
        if matches!(kind, BlockKind::Html) && html::embeds(&source) {
            return false;
        }
        let range = self.lines.range(first, last);
        let glyph = Glyph::Block(Block {
            kind,
            source,
            first,
            last,
            caret,
        });
        self.marker_with(range.from, range.to, Some(range), Some(glyph), None);
        true
    }

    /// Everything found, in the order a view wants it.
    fn finish(mut self) -> Look {
        self.quote_marks();
        self.footnotes();
        // An outer marker sorts before the ones inside it, which a view
        // skips while it hides.
        self.markers
            .sort_by(|a, b| (a.range.from, b.range.to).cmp(&(b.range.from, a.range.to)));
        self.spans
            .sort_by(|a, b| (a.range.from, b.range.to).cmp(&(b.range.from, a.range.to)));
        Look {
            spans: self.spans,
            lines: self.looks.into_values().collect(),
            markers: self.markers,
            fences: self.fences,
            code: self.code,
            tables: self.tables,
            links: self.links,
            defines: self.defines,
        }
    }

    /// Each quoted line's own `>` marks. The mark of each quote the line is
    /// in hides while the selection is off the line's whole run of marks,
    /// so one line's marks show at a time. A lazy line, which has none,
    /// keeps its text as it is. Since a quote's lines are all in the quotes
    /// around it, the line's depth says which of its marks are quotes'.
    fn quote_marks(&mut self) {
        let quoted: Vec<(usize, u8)> = self
            .looks
            .values()
            .filter(|look| look.quote > 0)
            .map(|look| (look.line, look.quote))
            .collect();
        for (line, depth) in quoted {
            let start = self.lines.start(line);
            let marks = lines::quote_marks(self.lines.content(line));
            let (Some(first), Some(last)) = (marks.first(), marks.last()) else {
                continue;
            };
            let run = Range::new(start + first.from, start + last.to);
            for mark in marks.iter().take(usize::from(depth)) {
                self.marker(start + mark.from, start + mark.to, Some(run));
            }
        }
    }

    /// Each footnote call draws as its number: in the order of first calls,
    /// with the calls in footnotes' own text after the rest, as a rendered
    /// reply numbers them.
    fn footnotes(&mut self) {
        let mut numbers: HashMap<&str, u32> = HashMap::new();
        for in_definition in [false, true] {
            for call in &self.calls {
                if call.in_definition == in_definition && !numbers.contains_key(call.id.as_str()) {
                    let next = u32::try_from(numbers.len() + 1).unwrap_or(u32::MAX);
                    numbers.insert(&call.id, next);
                }
            }
        }
        let markers: Vec<Marker> = self
            .calls
            .iter()
            .filter(|call| !call.range.is_empty())
            .map(|call| Marker {
                range: call.range,
                reveal: Some(call.range),
                glyph: Some(Glyph::Footnote {
                    id: call.id.clone(),
                    number: numbers.get(call.id.as_str()).copied().unwrap_or(0),
                }),
                fold: None,
            })
            .collect();
        self.markers.extend(markers);
    }
}
