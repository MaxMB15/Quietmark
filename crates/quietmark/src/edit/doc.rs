// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

//! The parse the keys read: the text's lines, and the quotes and list items
//! that hold a line. The parse only says which containers hold a line and
//! where each starts. [`super::prefix`] reads the exact bytes of their
//! markers from the text.

use markdown::mdast::Node;
use markdown::{ParseOptions, to_mdast};

use super::prefix::{self, PartKind};

/// A line, without its line ending.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) struct Line {
    pub start: usize,
    pub end: usize,
    /// Where the next line starts, past this one's line ending.
    pub next: usize,
}

/// A quote, a list item or a footnote's definition that holds a line.
#[derive(Clone, Debug)]
pub(super) struct Container {
    pub kind: Kind,
    /// Where it starts on its first line. The parse counts an item's indent
    /// as its own, so this is before any spaces ahead of its marker.
    pub start: usize,
    pub end: usize,
    /// How many columns its later lines indent by, counted from where the
    /// container holding it leaves off. Only items and footnotes need one.
    pub need: usize,
}

#[derive(Clone, Debug)]
pub(super) enum Kind {
    Quote,
    /// A footnote's definition, whose later lines indent by four.
    Note,
    Item(Item),
}

#[derive(Clone, Debug)]
pub(super) struct Item {
    /// GFM's reading of the item's box. An empty task reads as `None`.
    pub checked: Option<bool>,
    /// A line of a paragraph that reads as an item being written, which the
    /// parse can't see: see [`pseudo`].
    pub pseudo: bool,
    /// The item before it in its list.
    pub prev: Option<Sibling>,
}

#[derive(Clone, Copy, Debug)]
pub(super) struct Sibling {
    pub start: usize,
    pub end: usize,
    pub checked: Option<bool>,
}

impl Container {
    fn new(kind: Kind, start: usize, end: usize) -> Self {
        Self {
            kind,
            start,
            end,
            need: 0,
        }
    }

    pub fn is_item(&self) -> bool {
        matches!(self.kind, Kind::Item(_))
    }

    pub fn item(&self) -> Option<&Item> {
        match &self.kind {
            Kind::Item(item) => Some(item),
            _ => None,
        }
    }
}

/// What holds a line, outermost first.
pub(super) struct Spot {
    pub line: usize,
    pub chain: Vec<Container>,
    /// The position is inside a fence, a formula block, an HTML block or a
    /// table, where the keys mean what they mean in any text box.
    pub opaque: bool,
}

pub(super) struct Doc<'a> {
    pub text: &'a str,
    pub lines: Vec<Line>,
    root: Node,
}

impl<'a> Doc<'a> {
    pub fn new(text: &'a str) -> Option<Self> {
        let mut options = ParseOptions::gfm();
        options.constructs.math_flow = true;
        options.constructs.math_text = true;
        let root = to_mdast(text, &options).ok()?;
        Some(Self {
            text,
            lines: lines(text),
            root,
        })
    }

    /// The index of the line holding `at`. A position inside a line ending
    /// counts as that line's.
    pub fn line_at(&self, at: usize) -> usize {
        line_at(&self.lines, at)
    }

    pub fn line_of(&self, at: usize) -> Line {
        self.lines[self.line_at(at)]
    }

    /// The line ending a new line after line `index` takes: its own, else
    /// the one before it, so a text written with `\r\n` keeps them.
    pub fn ending(&self, index: usize) -> &'a str {
        let ending = |line: Line| &self.text[line.end..line.next];
        let own = ending(self.lines[index]);
        if !own.is_empty() {
            return own;
        }
        match index
            .checked_sub(1)
            .map(|before| ending(self.lines[before]))
        {
            Some(before) if !before.is_empty() => before,
            _ => "\n",
        }
    }

    /// What holds the line with `at` on it, or `None` when `at` sits inside
    /// a `\r\n`.
    pub fn spot(&self, at: usize) -> Option<Spot> {
        let index = self.line_at(at);
        if at > self.lines[index].end {
            return None;
        }
        Some(self.spot_line(index, at))
    }

    /// What holds line `index`, with `at` on it deciding whether a code
    /// block that starts on the line holds it yet.
    pub fn spot_line(&self, index: usize, at: usize) -> Spot {
        let line = self.lines[index];
        let mut found = Found::default();
        descend(&self.root, line, at, &mut found);
        let mut chain = found.chain;
        for depth in 1..=chain.len() {
            chain[depth - 1].need = self.need(&chain[..depth]);
        }
        if found.leaf.is_some_and(|leaf| leaf < line.start)
            && !found.opaque
            && let Some(item) = pseudo(self.text, line, &chain)
        {
            chain.push(item);
            let depth = chain.len();
            chain[depth - 1].need = self.need(&chain);
        }
        Spot {
            line: index,
            chain,
            opaque: found.opaque,
        }
    }

    /// The item before the last of `chain` in its list, held by the same
    /// containers.
    pub fn sibling(&self, chain: &[Container]) -> Option<Vec<Container>> {
        let (last, holders) = chain.split_last()?;
        let sibling = last.item()?.prev?;
        let mut with = holders.to_vec();
        with.push(Container::new(
            Kind::Item(Item {
                checked: sibling.checked,
                pseudo: false,
                prev: None,
            }),
            sibling.start,
            sibling.end,
        ));
        let depth = with.len();
        with[depth - 1].need = self.need(&with);
        Some(with)
    }

    /// The indent the last of `chain` needs on its later lines, read from
    /// its first line.
    fn need(&self, chain: &[Container]) -> usize {
        let Some(last) = chain.last() else {
            return 0;
        };
        match last.kind {
            Kind::Quote => 0,
            Kind::Note => 4,
            Kind::Item(_) => {
                let read = prefix::read(self.text, self.line_of(last.start), chain);
                match read.parts.get(chain.len() - 1).map(|part| &part.kind) {
                    Some(PartKind::Marker(marker)) => marker.need,
                    _ => 0,
                }
            }
        }
    }
}

fn line_at(lines: &[Line], at: usize) -> usize {
    lines
        .partition_point(|line| line.start <= at)
        .saturating_sub(1)
}

/// Splits the text at `\n`, `\r\n` and a lone `\r`, as the parse does.
fn lines(text: &str) -> Vec<Line> {
    let bytes = text.as_bytes();
    let mut lines = Vec::new();
    let mut start = 0;
    let mut at = 0;
    while at < bytes.len() {
        let next = match bytes[at] {
            b'\n' => at + 1,
            b'\r' if bytes.get(at + 1) == Some(&b'\n') => at + 2,
            b'\r' => at + 1,
            _ => {
                at += 1;
                continue;
            }
        };
        lines.push(Line {
            start,
            end: at,
            next,
        });
        start = next;
        at = next;
    }
    lines.push(Line {
        start,
        end: bytes.len(),
        next: bytes.len(),
    });
    lines
}

#[derive(Default)]
struct Found {
    chain: Vec<Container>,
    /// Where the paragraph or heading holding the line starts.
    leaf: Option<usize>,
    opaque: bool,
}

/// Follows the containers that hold `line` down from `node`. Siblings in a
/// container never share a line, so one child at most holds it.
fn descend(node: &Node, line: Line, at: usize, found: &mut Found) {
    let Some(children) = node.children() else {
        return;
    };
    let span = |node: &Node| {
        node.position()
            .map(|position| (position.start.offset, position.end.offset))
    };
    // An item's range can end with its line ending, at the next line's
    // start, without holding that line.
    let index =
        children.partition_point(|child| span(child).is_none_or(|(_, end)| end <= line.start));
    let Some(child) = children.get(index) else {
        return;
    };
    let Some((start, end)) = span(child) else {
        return;
    };
    if start > line.end {
        return;
    }
    match child {
        Node::Blockquote(_) => found.chain.push(Container::new(Kind::Quote, start, end)),
        Node::FootnoteDefinition(_) => found.chain.push(Container::new(Kind::Note, start, end)),
        Node::ListItem(item) => {
            let prev = index
                .checked_sub(1)
                .and_then(|before| match &children[before] {
                    Node::ListItem(prev) => prev.position.as_ref().map(|position| Sibling {
                        start: position.start.offset,
                        end: position.end.offset,
                        checked: prev.checked,
                    }),
                    _ => None,
                });
            found.chain.push(Container::new(
                Kind::Item(Item {
                    checked: item.checked,
                    pseudo: false,
                    prev,
                }),
                start,
                end,
            ));
        }
        Node::List(_) => {}
        // A block whose lines are its own. A caret just before it, at an
        // item's content start, is still in the item.
        Node::Code(_) | Node::Math(_) | Node::Html(_) | Node::Table(_) => {
            found.opaque = start < at && at <= end;
            return;
        }
        Node::Paragraph(_) | Node::Heading(_) => {
            found.leaf = Some(start);
            return;
        }
        _ => return,
    }
    descend(child, line, at, found);
}

/// A paragraph's later line that reads as a list item being written, which
/// the parse reads as text because such an item can't interrupt a
/// paragraph: an empty one, as Enter and Tab leave under an item's text, or
/// an ordered one numbered other than 1, as Tab leaves in an ordered list.
/// A lone `-` stays a heading's underline, and a number in a plain
/// paragraph's line stays prose.
fn pseudo(text: &str, line: Line, chain: &[Container]) -> Option<Container> {
    let read = prefix::read(text, line, chain);
    if read.parts.len() < chain.len() {
        return None;
    }
    let bytes = text.as_bytes();
    let from = read.end;
    let mut marker = from;
    while marker < line.end && bytes[marker] == b' ' && marker - from < 3 {
        marker += 1;
    }
    let end = prefix::marker_end(bytes, marker, line.end)?;
    if end >= line.end || !prefix::is_space(bytes[end]) {
        return None;
    }
    let empty = prefix::skip_space(bytes, end, line.end) == line.end;
    let numbered = bytes[marker].is_ascii_digit() && chain.last().is_some_and(Container::is_item);
    (empty || numbered).then(|| {
        Container::new(
            Kind::Item(Item {
                checked: None,
                pseudo: true,
                prev: None,
            }),
            from,
            line.end,
        )
    })
}

#[cfg(test)]
mod tests {
    use super::{Doc, Line, lines};

    #[test]
    fn splits_lines_as_the_parse_does() {
        let line = |start, end, next| Line { start, end, next };
        assert_eq!(
            lines("a\nb\r\nc\rd"),
            vec![line(0, 1, 2), line(2, 3, 5), line(5, 6, 7), line(7, 8, 8)]
        );
        assert_eq!(lines(""), vec![line(0, 0, 0)]);
        assert_eq!(lines("a\n"), vec![line(0, 1, 2), line(2, 2, 2)]);
    }

    #[test]
    fn finds_what_holds_a_line() {
        let doc = Doc::new("> - a\n>   - b").expect("it parses");
        let spot = doc.spot(13).expect("a spot");
        assert_eq!(spot.chain.len(), 3);
        assert!(!spot.chain[0].is_item());
        assert_eq!(spot.chain[1].need, 2);
        assert_eq!(spot.chain[2].need, 2);
    }

    #[test]
    fn reads_an_empty_item_under_text_as_an_item() {
        let doc = Doc::new("- milk\n  - ").expect("it parses");
        let spot = doc.spot(11).expect("a spot");
        assert_eq!(spot.chain.len(), 2);
        assert!(spot.chain[1].item().is_some_and(|item| item.pseudo));

        let doc = Doc::new("Title\n-").expect("it parses");
        assert!(doc.spot(7).expect("a spot").chain.is_empty());
    }

    #[test]
    fn keeps_a_caret_out_of_a_line_ending() {
        let doc = Doc::new("- a\r\n- b").expect("it parses");
        assert!(doc.spot(4).is_none());
        assert_eq!(doc.ending(1), "\r\n");
    }
}
