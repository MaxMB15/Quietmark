// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

//! The walk over the tree, one construct at a time.

use markdown::mdast::{self, Node};

use super::{Builder, Call, callout, lines, masked};
use crate::{
    BlockKind, BlockRule, CodeLine, Fence, FenceCode, Glyph, Link, LinkDefinition, LinkTarget,
    NoteDefinition, Range, SpanStyle,
};

/// How deep the walk goes. A text nested deeper than any note is gets no
/// look past it, rather than a stack that runs out.
const DEEPEST: usize = 256;

/// The code of a block: a fence's, or a formula's between `$$` lines.
enum Code<'n> {
    Fence {
        lang: Option<&'n str>,
        value: &'n str,
    },
    Math {
        value: &'n str,
    },
}

impl Builder<'_> {
    pub(super) fn walk(&mut self, node: &Node, top: bool, depth: usize) {
        if depth > DEEPEST {
            return;
        }
        let Some(range) = self.range_of(node) else {
            return;
        };
        match node {
            Node::Text(_) => return self.escapes(range),
            // A backslash that breaks the line.
            Node::Break(_) => {
                if self.text.as_bytes().get(range.from) == Some(&b'\\') {
                    let slash = Range::new(range.from, range.from + 1);
                    self.marker(slash.from, slash.to, Some(slash));
                }
                return;
            }
            Node::LinkReference(reference) => {
                self.wrapped(node, range, Some(SpanStyle::Link));
                if !reference.identifier.is_empty() {
                    let target = LinkTarget::Ref(self.restore(&reference.identifier));
                    self.links.push(Link { range, target });
                }
            }
            // A link's definition shows, as a footnote's label does.
            Node::Definition(definition) => {
                if let Some(label) = &definition.label
                    && !definition.identifier.is_empty()
                    && self.link_ids.insert(definition.identifier.clone())
                {
                    // Its label comes before its URL. The identifier stays as
                    // it reads, since references match on it.
                    let url = self.restore(&definition.url);
                    let link = LinkDefinition {
                        id: self.restore(&definition.identifier),
                        label: self.unmasked(self.restore(label), range, 0),
                        url: self.unmasked(url, range, masked(label)),
                    };
                    self.defines.links.push(link);
                }
                self.marker(range.from, range.to, None);
                return;
            }
            Node::FootnoteReference(reference) => {
                if reference.identifier.is_empty() {
                    return;
                }
                let id = self.restore(&reference.identifier);
                let in_definition = self.in_definition;
                self.calls.push(Call {
                    range,
                    id,
                    in_definition,
                });
                return;
            }
            Node::FootnoteDefinition(definition) => {
                if let Some(label) = &definition.label
                    && !definition.identifier.is_empty()
                    && self.note_ids.insert(definition.identifier.clone())
                {
                    let note = NoteDefinition {
                        id: self.restore(&definition.identifier),
                        label: self.unmasked(self.restore(label), range, 0),
                    };
                    self.defines.notes.push(note);
                }
                if let Some(end) = self.slice(range).find("]:") {
                    self.marker(range.from, range.from + end + 2, None);
                }
                let was = self.in_definition;
                self.in_definition = true;
                for child in &definition.children {
                    self.walk(child, false, depth + 1);
                }
                self.in_definition = was;
                return;
            }
            Node::Strong(_) => self.wrapped(node, range, Some(SpanStyle::Strong)),
            Node::Emphasis(_) => self.wrapped(node, range, Some(SpanStyle::Emphasis)),
            Node::Delete(_) => self.wrapped(node, range, Some(SpanStyle::Strike)),
            Node::Link(link) => {
                self.wrapped(node, range, Some(SpanStyle::Link));
                if !link.url.is_empty() {
                    // Its URL comes after its text, or is its text, as an
                    // autolink's is.
                    let text_end = (link.children.last())
                        .and_then(|child| self.range_of(child))
                        .map_or(range.from, |child| child.to);
                    let url = self.restore(&link.url);
                    let after = Range::new(text_end, range.to);
                    let from = match self.text.get(after.from..after.to) {
                        Some(after_text) if masked(after_text) >= masked(&url) => after,
                        _ => range,
                    };
                    let url = self.unmasked(url, from, 0);
                    let target = LinkTarget::Url(url);
                    self.links.push(Link { range, target });
                }
            }
            Node::InlineCode(_) => return self.inline_code(range),
            Node::Code(code) => {
                let lang = code.lang.as_deref();
                return self.code_block(
                    range,
                    top,
                    Code::Fence {
                        lang,
                        value: &code.value,
                    },
                );
            }
            Node::Math(math) => {
                return self.code_block(range, top, Code::Math { value: &math.value });
            }
            Node::InlineMath(math) => return self.formula(range, &math.value),
            // One the app draws hides whole, children and all. Any other
            // reads as the text it is.
            Node::TextDirective(directive) if self.text_directive(directive, range) => return,
            Node::LeafDirective(directive) if self.leaf_directive(directive, range, top) => return,
            Node::Paragraph(paragraph) if self.options.images && top => {
                self.picture(paragraph, range);
            }
            Node::Table(table) => self.table(table, range, top),
            // A rule draws as a line while the selection is off it.
            Node::ThematicBreak(_) => {
                self.marker_with(range.from, range.to, Some(range), Some(Glyph::Rule), None);
                if top {
                    let line = self.lines.of(range.from);
                    self.line(line).rule = true;
                }
                return;
            }
            Node::Heading(heading) => self.heading(node, heading, range, top),
            // A comment dims, wherever it is.
            Node::Html(html) => {
                if self.options.html && html.value.starts_with("<!--") {
                    self.span(range.from, range.to, SpanStyle::Comment);
                }
                return;
            }
            Node::Blockquote(quote) => {
                self.quote_depth += 1;
                self.quote(quote, range, top);
                for child in &quote.children {
                    self.walk(child, false, depth + 1);
                }
                self.quote_depth -= 1;
                return;
            }
            Node::ListItem(item) => self.list_item(item, range),
            _ => {}
        }
        let Some(children) = node.children() else {
            return;
        };
        if self.options.html && phrasing(node) {
            self.pair_tags(children);
        }
        for child in children {
            self.walk(child, false, depth + 1);
        }
    }

    /// A span over a node's children, with markers for the syntax before
    /// and after them, which show while the selection is on the node.
    fn wrapped(&mut self, node: &Node, range: Range, style: Option<SpanStyle>) {
        let Some(children) = node.children() else {
            return;
        };
        let first = children.first().and_then(|child| self.range_of(child));
        let last = children.last().and_then(|child| self.range_of(child));
        let (Some(first), Some(last)) = (first, last) else {
            return;
        };
        if let Some(style) = style {
            self.span(first.from, last.to, style);
        }
        self.marker(range.from, first.from, Some(range));
        self.marker(last.to, range.to, Some(range));
    }

    /// The backslash of each escape in some text, which hides while the
    /// selection is on it or the character it escapes.
    fn escapes(&mut self, range: Range) {
        let source = self.slice(range).as_bytes();
        let mut at = 0;
        while let Some(found) = source
            .get(at..)
            .and_then(|rest| rest.iter().position(|&byte| byte == b'\\'))
        {
            let slash = at + found;
            if source.get(slash + 1).copied().is_some_and(lines::escapable) {
                let from = range.from + slash;
                self.marker(from, from + 1, Some(Range::new(from, from + 2)));
            }
            at = slash + 2;
        }
    }

    fn inline_code(&mut self, range: Range) {
        let ticks = self
            .slice(range)
            .bytes()
            .take_while(|&byte| byte == b'`')
            .count();
        let from = range.from + ticks;
        let to = range.to.saturating_sub(ticks).max(range.from);
        self.span(from, to, SpanStyle::Code);
        self.marker(range.from, from.min(range.to), Some(range));
        self.marker(to.max(from.min(range.to)), range.to, Some(range));
    }

    /// A formula in a sentence, which draws without its dollars. One that
    /// runs over lines stays as text, since hiding a line break would join
    /// its lines.
    fn formula(&mut self, range: Range, value: &str) {
        if self.lines.of(range.from) != self.lines.of(range.to) {
            return;
        }
        let source = self.restore(value);
        if source.trim().is_empty() {
            return;
        }
        let source = self.unmasked(source, range, 0);
        let glyph = Glyph::Formula { source };
        self.marker_with(range.from, range.to, Some(range), Some(glyph), None);
    }

    /// A fence or a formula block. Its lines are code. A fence's own lines
    /// fold away while the selection is off its block, unless it's in a
    /// list or a quote, whose marks share them. A formula, or a fence the
    /// app registered, draws whole once it's closed.
    fn code_block(&mut self, range: Range, top: bool, code: Code<'_>) {
        let first = self.lines.of(range.from);
        let last = self.lines.of(range.to);
        for line in first..=last {
            let look = self.line(line);
            let code = look.code.get_or_insert_with(CodeLine::default);
            code.first |= line == first;
            code.last |= line == last;
        }
        let math = matches!(code, Code::Math { .. });
        let opening = self.text.get(range.from..).unwrap_or("");
        // Indented code has no fence of its own.
        let Some((mark, length)) = lines::opening_fence(opening, math) else {
            return;
        };
        self.fence_line(first);
        let closed = last > first
            && lines::closing_fence(self.lines.content(last))
                .is_some_and(|(each, count)| each == mark && count >= length);
        if closed {
            self.fence_line(last);
        }
        let end = if closed { last - 1 } else { last };
        self.fences.push(Fence { first, last: end });
        let value = match code {
            Code::Fence { value, .. } | Code::Math { value } => self.restore(value),
        };
        // The opening line holds the info, and the lines after it the code.
        let info_end = self.lines.content_end(first);
        let info_from = (range.from + length).min(info_end);
        let code_lines = Range::new(self.lines.start(first + 1).min(range.to), range.to);
        // Its code, when its lines hold it as written, with no indent or
        // marks taken off.
        if let Code::Fence {
            lang: Some(lang), ..
        } = code
            && top
            && end > first
        {
            let inside = Range::new(self.lines.start(first + 1), self.lines.end(end));
            if self.slice(inside) == value {
                let lang = self.restore(lang);
                self.code.push(FenceCode {
                    lang: self.unmasked(lang, Range::new(info_from, info_end), 0),
                    range: inside,
                });
            }
        }
        let kind = if !closed || value.trim().is_empty() {
            None
        } else if math {
            Some(BlockKind::Math)
        } else {
            let line = self.slice(Range::new(info_from, info_end));
            let lead = line.len() - line.trim_start().len();
            let info = line.trim();
            let from = info_from + lead;
            self.registered_fence(info).then(|| BlockKind::Fence {
                info: self.written(Range::new(from, from + info.len())),
            })
        };
        let caret = self.lines.start(first + 1);
        // A block that draws covers its fence lines, which then stay put
        // rather than folding, so the lines around it keep their places.
        let drawn = kind
            .is_some_and(|kind| self.block(top, kind, (value, code_lines), (first, last), caret));
        if drawn || !self.options.fold_lines || !top {
            return;
        }
        let block = self.lines.range(first, last);
        self.fold(first, block);
        if closed {
            self.fold(last, block);
        }
    }

    fn fence_line(&mut self, line: usize) {
        let look = self.line(line);
        look.code.get_or_insert_with(CodeLine::default).fence = true;
    }

    /// Whether the app draws a fence with this info string: one whose
    /// words start with a registered fence's words.
    fn registered_fence(&self, info: &str) -> bool {
        let words: Vec<&str> = info.split_whitespace().collect();
        self.options.blocks.iter().any(|rule| match rule {
            BlockRule::Fence { info: wanted } => {
                let wanted: Vec<&str> = wanted.split_whitespace().collect();
                !wanted.is_empty() && words.starts_with(&wanted)
            }
            BlockRule::Directive { .. } => false,
        })
    }

    /// A list item's mark. A bullet draws as one while the caret is off its
    /// dash, and an ordered list's number always shows. A task's box draws
    /// as a box, and the dash before it hides with it.
    fn list_item(&mut self, item: &mdast::ListItem, range: Range) {
        let from = range.from;
        let content = item
            .children
            .first()
            .and_then(|child| self.range_of(child))
            .map_or(range.to, |child| child.from);
        let line = self.lines.of(from);
        let line_end = self.lines.content_end(line);
        let rest = self.text.get(from..line_end).unwrap_or("");
        let bullet = matches!(rest.as_bytes().first(), Some(b'-' | b'*' | b'+'));
        let found = if self.options.tasks {
            lines::task_box(rest, item.checked.is_none())
        } else {
            None
        };
        let Some((at, ticked)) = found else {
            if self.options.bullets && bullet {
                let dash = Range::new(from, from + 1);
                self.marker_with(dash.from, dash.to, Some(dash), Some(Glyph::Bullet), None);
            } else {
                self.marker(from, content, None);
            }
            return;
        };
        let checked = item.checked.unwrap_or(ticked);
        let at = from + at;
        let within = Range::new(from, at + 3);
        self.marker(from, at, bullet.then_some(within));
        let glyph = Glyph::TaskBox { checked };
        self.marker_with(at, at + 3, Some(within), Some(glyph), None);
        if !checked {
            return;
        }
        self.line(line).task_done = true;
        let after = self.text.get(at + 3..line_end).unwrap_or("");
        if let Some(words) = after.find(|c: char| !c.is_whitespace()) {
            self.span(at + 3 + words, line_end, SpanStyle::Done);
        }
    }

    /// A picture on a line of its own, which draws.
    fn picture(&mut self, paragraph: &mdast::Paragraph, range: Range) {
        let [Node::Image(image)] = paragraph.children.as_slice() else {
            return;
        };
        let line = self.lines.of(range.from);
        if self.lines.of(range.to) != line {
            return;
        }
        // Its alt text comes before its URL.
        let alt = self.restore(&image.alt);
        let url = self.restore(&image.url);
        let kind = BlockKind::Image {
            url: self.unmasked(url, range, masked(&alt)),
            alt: self.unmasked(alt, range, 0),
        };
        let source = self.lines.content(line).to_owned();
        let from = Range::new(self.lines.start(line), self.lines.content_end(line));
        let caret = self.lines.start(line);
        self.block(true, kind, (source, from), (line, line), caret);
    }

    fn heading(&mut self, node: &Node, heading: &mdast::Heading, range: Range, top: bool) {
        let first = self.lines.of(range.from);
        let last = self.lines.of(range.to);
        let level = heading.depth.clamp(1, 6);
        // Only a heading underlined with `=` or `-` takes more than a line.
        if last > first {
            return self.underlined(level, first, last, top);
        }
        self.line(first).heading = Some(level);
        if heading.children.is_empty() {
            self.marker(range.from, range.to, None);
        } else {
            self.wrapped(node, range, None);
        }
    }

    /// A heading's underline is its marker, which in a note folds away as a
    /// fence's lines do while the selection is off the heading.
    fn underlined(&mut self, level: u8, first: usize, last: usize, top: bool) {
        for line in first..last {
            self.line(line).heading = Some(level);
        }
        let start = self.lines.start(last);
        let to = self.lines.end(last);
        let Some(underline) = lines::setext_underline(self.lines.content(last)) else {
            return;
        };
        let block = self.lines.range(first, last);
        if !self.options.fold_lines {
            self.marker(start + underline, to, None);
        } else if top {
            self.marker_with(start, to, Some(block), None, Some(last));
        } else {
            self.marker(start + underline, to, Some(block));
        }
    }

    /// A quote's lines, and a callout when it opens with `[!NOTE]` or
    /// another callout's mark. A callout takes its kind's colour, its mark
    /// always shows, and on lines of its own it draws whole.
    fn quote(&mut self, quote: &mdast::Blockquote, range: Range, top: bool) {
        let first = self.lines.of(range.from);
        let last = self.lines.of(range.to);
        let depth = u8::try_from(self.quote_depth).unwrap_or(u8::MAX);
        for line in first..=last {
            let look = self.line(line);
            look.quote = look.quote.max(depth);
        }
        let Some(Node::Paragraph(paragraph)) = quote.children.first() else {
            return;
        };
        let Some(opener @ Node::Text(text)) = paragraph.children.first() else {
            return;
        };
        let (Some(alert), Some(at)) = (callout::alert(&text.value), self.range_of(opener)) else {
            return;
        };
        for line in first..=last {
            self.line(line).callout = Some(alert.kind.to_owned());
        }
        self.marker(at.from, at.from + alert.mark, None);
        let source = self.slice(range).to_owned();
        let caret = self.lines.start(first);
        let kind = BlockKind::Callout {
            kind: alert.kind.to_owned(),
        };
        self.block(top, kind, (source, range), (first, last), caret);
    }
}

/// The parents whose raw HTML sits in a sentence, where its tags pair up.
fn phrasing(node: &Node) -> bool {
    matches!(
        node,
        Node::Paragraph(_)
            | Node::Heading(_)
            | Node::Strong(_)
            | Node::Emphasis(_)
            | Node::Delete(_)
            | Node::Link(_)
            | Node::LinkReference(_)
            | Node::TableCell(_)
            | Node::TextDirective(_)
            | Node::LeafDirective(_)
    )
}
