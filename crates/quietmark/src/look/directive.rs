// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

//! `:::name` containers, from the generic directives proposal. GFM has no such
//! thing and reads one as a paragraph, so they come from the text's lines:
//! a container opens on a line of three or more colons and a name, and
//! closes on a line of only colons, at least as many as it opened with.

use markdown::mdast::Node;

use super::Builder;
use crate::{Attributes, BlockKind, Directive, Form, Range};

/// A container's opening line.
pub(crate) struct Opener<'a> {
    pub colons: usize,
    pub name: &'a str,
    /// What follows the name: a `[label]`, `{attributes}` or both.
    attributes: &'a str,
}

/// A container that opens on `line`: three or more colons, a name, then
/// an optional `[label]` and `{attributes}`, and nothing else.
pub(crate) fn opener(line: &str) -> Option<Opener<'_>> {
    let colons = line.bytes().take_while(|&byte| byte == b':').count();
    if colons < 3 {
        return None;
    }
    let rest = line.get(colons..)?;
    let bytes = rest.as_bytes();
    if !bytes.first().is_some_and(u8::is_ascii_alphabetic) {
        return None;
    }
    let name = bytes
        .iter()
        .take_while(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
        .count();
    let after = rest.get(name..)?;
    let mut tail = after;
    if tail.starts_with('[') {
        tail = tail.get(bracketed(tail, b'[', b']')?..)?;
    }
    if tail.starts_with('{') {
        tail = tail.get(bracketed(tail, b'{', b'}')?..)?;
    }
    tail.trim().is_empty().then(|| Opener {
        colons,
        name: rest.get(..name).unwrap_or_default(),
        attributes: after.trim_end(),
    })
}

/// How long the bracketed run `text` starts with is, through the bracket
/// that closes it. A label's brackets nest, and a quoted attribute value
/// can hold a brace.
fn bracketed(text: &str, open: u8, close: u8) -> Option<usize> {
    let mut depth = 0usize;
    let mut quote = None;
    let mut escaped = false;
    for (at, byte) in text.bytes().enumerate() {
        if escaped {
            escaped = false;
            continue;
        }
        match (quote, byte) {
            (_, b'\\') => escaped = true,
            (Some(mark), _) if byte == mark => quote = None,
            (Some(_), _) => {}
            (None, b'"' | b'\'') if open == b'{' => quote = Some(byte),
            (None, _) if byte == open => depth += 1,
            (None, _) if byte == close => {
                depth = depth.saturating_sub(1);
                if depth == 0 {
                    return Some(at + 1);
                }
            }
            _ => {}
        }
    }
    None
}

/// How many colons close a container on `line`, which holds only them and
/// white space after.
pub(crate) fn closer(line: &str) -> Option<usize> {
    let colons = line.bytes().take_while(|&byte| byte == b':').count();
    let rest = line.get(colons..)?;
    (colons >= 3 && rest.trim().is_empty()).then_some(colons)
}

impl Builder<'_> {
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
        let mut outer: Option<(usize, String, String)> = None;
        for line in 0..self.lines.count() {
            while literal.next_if(|&(_, last)| last < line).is_some() {}
            if literal.peek().is_some_and(|&(first, _)| first <= line) {
                continue;
            }
            let content = self.lines.content(line);
            if let Some(found) = opener(content) {
                if open.is_empty() {
                    outer = Some((line, found.name.to_owned(), found.attributes.to_owned()));
                }
                open.push(found.colons);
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
            let Some((first, name, attributes)) = outer.take() else {
                continue;
            };
            if !self.options.draws(&name, Form::Container) {
                continue;
            }
            // A container with no body draws from its attributes alone, and
            // its caret goes to the end of its opening line.
            let source = if line > first + 1 {
                let inner = Range::new(self.lines.start(first + 1), self.lines.end(line - 1));
                self.slice(inner).to_owned()
            } else {
                String::new()
            };
            let empty = source.trim().is_empty();
            if empty && attributes.is_empty() {
                continue;
            }
            let caret = if empty {
                self.lines.content_end(first)
            } else {
                self.lines.start(first + 1)
            };
            let range = self.lines.range(first, line);
            let body = (line > first + 1)
                .then(|| Range::new(self.lines.start(first + 1), self.lines.end(line - 1)));
            let directive = Directive {
                name,
                form: Form::Container,
                range,
                label: None,
                attributes: Attributes::default(),
                raw_attributes: attributes,
                body,
                caret,
            };
            self.block(
                true,
                BlockKind::Directive(directive),
                source,
                (first, line),
                caret,
            );
        }
        !open.is_empty()
    }
}
