// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

//! Directives, from the generic directives proposal, read as
//! micromark-extension-directive reads them. The parser reads the text and
//! leaf forms. A `:::name` container comes from the text's lines, since its
//! body is Markdown the rest of the look reads as it is: a container opens
//! on a line of three or more colons and a name, and closes on a line of
//! only colons, at least as many as it opened with.
//!
//! Only a name the app registers in a form draws in that form. Any other
//! directive stays text.

use markdown::mdast::{self, Node};
use markdown::unist::Position;
use markdown::{Constructs, ParseOptions};

use super::{Builder, masked};
use crate::{Attributes, BlockKind, Directive, Form, Glyph, Labelled, Range};

/// A container's opening line.
pub(crate) struct Opener {
    pub colons: usize,
    pub name: String,
    /// What its `[label]` holds, by where it is in the line.
    label: Option<Range>,
    /// Its `{attributes}`, braces and all, by where they are in the line.
    raw_attributes: Option<Range>,
    attributes: Vec<(String, String)>,
}

/// A container that opens on `line`: three or more colons, then what a leaf
/// directive holds, `name[label]{attributes}`, and only white space after.
pub(crate) fn opener(line: &str) -> Option<Opener> {
    let colons = line.bytes().take_while(|&byte| byte == b':').count();
    if colons < 3 {
        return None;
    }
    // A name starts with neither white space nor punctuation, which a
    // closing line, all colons, never gets past.
    let first = line.get(colons..)?.chars().next()?;
    if first.is_whitespace() || first.is_ascii_punctuation() {
        return None;
    }
    // The line reads as the leaf directive it would be with two colons.
    let shift = colons - 2;
    let source = line.get(shift..)?;
    let options = ParseOptions {
        constructs: Constructs {
            directive_leaf: true,
            ..Constructs::default()
        },
        ..ParseOptions::default()
    };
    let root = crate::parse::mdast(source, &options)?;
    let [Node::LeafDirective(leaf)] = root.children()?.as_slice() else {
        return None;
    };
    let in_line = |position: &Position| {
        Range::new(position.start.offset + shift, position.end.offset + shift)
    };
    Some(Opener {
        colons,
        name: leaf.name.clone(),
        label: leaf.label.as_ref().map(|label| inside(in_line(label))),
        raw_attributes: leaf.attributes_position.as_ref().map(in_line),
        attributes: leaf.attributes.clone(),
    })
}

/// How many colons close a container on `line`, which holds only them and
/// white space after.
pub(crate) fn closer(line: &str) -> Option<usize> {
    let colons = line.bytes().take_while(|&byte| byte == b':').count();
    let rest = line.get(colons..)?;
    (colons >= 3 && rest.trim().is_empty()).then_some(colons)
}

/// What a label's brackets hold.
fn inside(label: Range) -> Range {
    Range::new(
        label.from + 1,
        label.to.saturating_sub(1).max(label.from + 1),
    )
}

impl Builder<'_> {
    /// Attributes as remark-directive reads them: the last id, every class,
    /// and the rest in order. Each key and value is as written in `raw`,
    /// the range of their braces, whose masked bytes they hold in order,
    /// and classes split where the text reads white space.
    fn attributes(&self, entries: &[(String, String)], raw: Option<Range>) -> Attributes {
        let raw = raw.unwrap_or_default();
        let mut skip = 0;
        let mut written = |value: &str| {
            let held = masked(value);
            let value = self.unmasked(value.to_owned(), raw, skip);
            skip += held;
            value
        };
        let mut read = Attributes::default();
        for (key, value) in entries {
            let value = self.restore(value);
            match key.as_str() {
                "id" => read.id = Some(written(&value)),
                "class" => read
                    .classes
                    .extend(value.split_ascii_whitespace().map(&mut written)),
                _ => {
                    let key = written(&self.restore(key));
                    read.pairs.push((key, written(&value)));
                }
            }
        }
        read
    }

    /// Where a position from the tree is in the text.
    fn position_range(&self, position: &Position) -> Option<Range> {
        let from = position.start.offset.checked_sub(self.base)?;
        let to = position.end.offset.checked_sub(self.base)?;
        (from <= to && to <= self.text.len()).then_some(Range::new(from, to))
    }

    /// A text or leaf directive from the tree, as the app gets it.
    fn directive(
        &self,
        node: &mdast::Directive,
        form: Form,
        range: Range,
        caret: usize,
    ) -> Directive {
        let label = node
            .label
            .as_ref()
            .and_then(|label| self.position_range(label))
            .map(|label| {
                let range = inside(label);
                Labelled {
                    text: self.written(range),
                    range,
                }
            });
        let raw = node
            .attributes_position
            .as_ref()
            .and_then(|position| self.position_range(position));
        Directive {
            name: self.restore(&node.name),
            form,
            range,
            label,
            attributes: self.attributes(&node.attributes, raw),
            raw_attributes: raw.map(|raw| self.written(raw)).unwrap_or_default(),
            body: None,
            caret,
        }
    }

    /// A text directive the app registered draws in its place while the
    /// selection is off it, as a formula does, and its label draws inside
    /// the app's drawing rather than here. One that runs over lines stays
    /// text, since hiding a line break would join its lines. Says whether
    /// it drew.
    pub(super) fn text_directive(&mut self, node: &mdast::Directive, range: Range) -> bool {
        if !self.options.draws(&self.restore(&node.name), Form::Text)
            || self.lines.of(range.from) != self.lines.of(range.to)
        {
            return false;
        }
        let directive = self.directive(node, Form::Text, range, range.to);
        let glyph = Glyph::Directive(directive);
        self.marker_with(range.from, range.to, Some(range), Some(glyph), None);
        true
    }

    /// A leaf directive the app registered draws whole on its line, at the
    /// top level only, as other blocks do. It draws from its label, and its
    /// caret goes to the end of its line. Says whether it drew.
    pub(super) fn leaf_directive(
        &mut self,
        node: &mdast::Directive,
        range: Range,
        top: bool,
    ) -> bool {
        if !top || !self.options.draws(&self.restore(&node.name), Form::Leaf) {
            return false;
        }
        let line = self.lines.of(range.from);
        let caret = self.lines.content_end(line);
        let directive = self.directive(node, Form::Leaf, range, caret);
        let from = directive.label.as_ref().map_or(range, |label| label.range);
        let source = self.slice(from).to_owned();
        let source = if directive.label.is_some() {
            source
        } else {
            String::new()
        };
        let kind = BlockKind::Directive(directive);
        self.block(top, kind, (source, from), (line, line), caret)
    }

    /// Each top-level container whose name the app registered draws whole,
    /// if it has a body or attributes to draw from. A container inside it
    /// closes at its own closing line first. One that
    /// never closes holds the rest of the text, so nothing after it draws.
    /// Says whether a container is still open at the text's end, which a
    /// later line might close.
    pub(super) fn directives(&mut self, nodes: &[&Node]) -> bool {
        if !self.options.draws_any(Form::Container) || !self.text.contains(":::") {
            return false;
        }
        // A `:::` line in code, a formula or raw HTML is their text.
        let literal: Vec<(usize, usize)> = nodes
            .iter()
            .filter(|node| matches!(node, Node::Code(_) | Node::Math(_) | Node::Html(_)))
            .filter_map(|node| self.range_of(node))
            .map(|range| (self.lines.of(range.from), self.lines.of(range.to)))
            .collect();
        let mut literal = literal.into_iter().peekable();
        // The containers open around the line, outermost first: how many
        // colons each opened with, and the outermost's opening line.
        let mut open: Vec<usize> = Vec::new();
        let mut outer: Option<(usize, Opener)> = None;
        for line in 0..self.lines.count() {
            while literal.next_if(|&(_, last)| last < line).is_some() {}
            if literal.peek().is_some_and(|&(first, _)| first <= line) {
                continue;
            }
            let content = self.lines.content(line);
            if let Some(found) = opener(content) {
                open.push(found.colons);
                if open.len() == 1 {
                    outer = Some((line, found));
                }
                continue;
            }
            let Some(colons) = closer(content) else {
                continue;
            };
            if open.last().is_none_or(|&opened| colons < opened) {
                continue;
            }
            open.pop();
            if !open.is_empty() {
                continue;
            }
            let Some((first, found)) = outer.take() else {
                continue;
            };
            self.container(found, first, line);
        }
        !open.is_empty()
    }

    /// A container that opens on line `first` and closes on line `last`.
    fn container(&mut self, opener: Opener, first: usize, last: usize) {
        // The line reads as written, so nothing in it needs restoring.
        let name = opener.name;
        if !self.options.draws(&name, Form::Container) {
            return;
        }
        let start = self.lines.start(first);
        let in_text = |range: Range| Range::new(range.from + start, range.to + start);
        let raw = opener.raw_attributes.map(in_text);
        let raw_attributes = raw.map(|raw| self.written(raw)).unwrap_or_default();
        // A container with no body draws from its label and attributes
        // alone, and its caret goes to the end of its opening line.
        let body = (last > first + 1)
            .then(|| Range::new(self.lines.start(first + 1), self.lines.end(last - 1)));
        let source = body
            .map(|body| self.slice(body).to_owned())
            .unwrap_or_default();
        let empty = source.trim().is_empty();
        if empty && raw_attributes.is_empty() && opener.label.is_none() {
            return;
        }
        let caret = if empty {
            self.lines.content_end(first)
        } else {
            self.lines.start(first + 1)
        };
        let label = opener.label.map(in_text).map(|range| Labelled {
            text: self.written(range),
            range,
        });
        let directive = Directive {
            name,
            form: Form::Container,
            range: self.lines.range(first, last),
            label,
            attributes: self.attributes(&opener.attributes, raw),
            raw_attributes,
            body,
            caret,
        };
        let from = body.unwrap_or_default();
        self.block(
            true,
            BlockKind::Directive(directive),
            (source, from),
            (first, last),
            caret,
        );
    }
}
