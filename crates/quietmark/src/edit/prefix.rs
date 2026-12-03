// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

//! The bytes at a line's start that put it in its containers: a quote's
//! `>`, an item's marker on its first line and its indent on later ones, a
//! footnote's label and its indent. The parse has already said which
//! containers hold the line, so this only reads where each one's bytes are.

use super::doc::{Container, Item, Kind, Line};

/// What one container takes of a line, from where the one before it
/// stopped.
#[derive(Clone, Debug)]
pub(super) struct Part {
    pub kind: PartKind,
    pub from: usize,
    pub to: usize,
}

#[derive(Clone, Debug)]
pub(super) enum PartKind {
    /// A quote's `>`, at `mark`, with the spaces before it and the one
    /// after it.
    Quote { mark: usize },
    /// A footnote's `[^label]:` on its first line.
    Label,
    /// An item's marker on its first line.
    Marker(Marker),
    /// The indent of an item's or a footnote's later line.
    Indent,
    /// A blank later line of an item or a footnote, which takes nothing.
    Blank,
}

#[derive(Clone, Copy, Debug)]
pub(super) struct Marker {
    /// The bullet, or the number's first digit.
    pub start: usize,
    pub end: usize,
    /// Where the item's text starts, before any box.
    pub content: usize,
    /// Nothing but spaces follows the marker.
    pub blank: bool,
    /// How many columns the item's later lines indent by, counted from the
    /// part's start.
    pub need: usize,
    pub task: Option<Task>,
}

#[derive(Clone, Copy, Debug)]
pub(super) struct Task {
    /// The box's `[`.
    pub start: usize,
    /// Where the task's text starts, past the box and the spaces after it.
    pub content: usize,
}

impl Marker {
    /// Where what the item says starts: past the box for a task.
    pub fn text(&self) -> usize {
        self.task.map_or(self.content, |task| task.content)
    }
}

/// The parts a line has for each container of a chain, and where they stop.
/// A lazy line, one that continues a paragraph without its containers'
/// prefixes, has fewer parts than the chain.
pub(super) struct Read {
    pub parts: Vec<Part>,
    pub end: usize,
}

pub(super) fn read(text: &str, line: Line, chain: &[Container]) -> Read {
    let bytes = text.as_bytes();
    let mut parts = Vec::with_capacity(chain.len());
    let mut at = line.start;
    for container in chain {
        let first = (line.start..=line.end).contains(&container.start);
        let blank = skip_space(bytes, at, line.end) == line.end;
        let part = match &container.kind {
            Kind::Quote => quote(bytes, at, line.end),
            Kind::Note if first => label(bytes, at, line.end),
            Kind::Item(item) if first => marker(bytes, line, at, item),
            Kind::Note | Kind::Item(_) if blank => Some(Part {
                kind: PartKind::Blank,
                from: at,
                to: at,
            }),
            Kind::Note | Kind::Item(_) => indent(bytes, line, at, container.need),
        };
        let Some(part) = part else {
            break;
        };
        at = part.to;
        parts.push(part);
    }
    Read { parts, end: at }
}

/// Up to three spaces, the `>`, and one space or tab after it.
fn quote(bytes: &[u8], at: usize, end: usize) -> Option<Part> {
    let mut mark = at;
    while mark < end && bytes[mark] == b' ' && mark - at < 3 {
        mark += 1;
    }
    if mark >= end || bytes[mark] != b'>' {
        return None;
    }
    let mut to = mark + 1;
    if to < end && is_space(bytes[to]) {
        to += 1;
    }
    Some(Part {
        kind: PartKind::Quote { mark },
        from: at,
        to,
    })
}

fn label(bytes: &[u8], at: usize, end: usize) -> Option<Part> {
    let open = skip_space(bytes, at, end);
    if !bytes[open..end].starts_with(b"[^") {
        return None;
    }
    let close = open
        + 2
        + bytes[open + 2..end]
            .windows(2)
            .position(|pair| pair == b"]:")?;
    Some(Part {
        kind: PartKind::Label,
        from: at,
        to: skip_space(bytes, close + 2, end),
    })
}

/// An item's first line: its indent, its marker, the spaces after it and a
/// task's box. CommonMark counts the item's text from past one to four
/// columns of spaces. Five or more start indented code a column past the
/// marker, and an item with nothing on its first line takes one column.
fn marker(bytes: &[u8], line: Line, at: usize, item: &Item) -> Option<Part> {
    let start = skip_space(bytes, at, line.end);
    let end = marker_end(bytes, start, line.end)?;
    let col = |to| cols(bytes, line.start, to);
    let after = skip_space(bytes, end, line.end);
    let blank = after == line.end;
    let (content, need) = if blank {
        (line.end, col(end) - col(at) + 1)
    } else if col(after) - col(end) > 4 {
        (end + 1, col(end) - col(at) + 1)
    } else {
        (after, col(after) - col(at))
    };
    Some(Part {
        kind: PartKind::Marker(Marker {
            start,
            end,
            content,
            blank,
            need,
            task: task(bytes, line, content, item),
        }),
        from: at,
        to: content,
    })
}

/// A task's box at `at`. GFM reads `- [ ] ` with nothing after it as text,
/// but it's a task someone is about to write, so it counts as one.
fn task(bytes: &[u8], line: Line, at: usize, item: &Item) -> Option<Task> {
    let close = at + 3;
    let boxed = close <= line.end
        && bytes[at] == b'['
        && matches!(bytes[at + 1], b' ' | b'x' | b'X')
        && bytes[at + 2] == b']';
    if !boxed {
        return None;
    }
    let content = skip_space(bytes, close, line.end);
    let spaced = content > close;
    let counts = item.checked.is_some() || (spaced && (item.pseudo || content == line.end));
    counts.then_some(Task { start: at, content })
}

/// A later line's indent, as many columns as the container needs. A line
/// with fewer is lazy.
fn indent(bytes: &[u8], line: Line, at: usize, need: usize) -> Option<Part> {
    let base = cols(bytes, line.start, at);
    let mut col = base;
    let mut to = at;
    while to < line.end && is_space(bytes[to]) && col - base < need {
        col = advance(col, bytes[to]);
        to += 1;
    }
    (col - base >= need).then_some(Part {
        kind: PartKind::Indent,
        from: at,
        to,
    })
}

/// Past a list marker at `at`: a bullet, or one to nine digits and a `.` or
/// `)`. A space, a tab or the line's end must follow it.
pub(super) fn marker_end(bytes: &[u8], at: usize, end: usize) -> Option<usize> {
    if at >= end {
        return None;
    }
    let past = match bytes[at] {
        b'-' | b'+' | b'*' => at + 1,
        b'0'..=b'9' => {
            let digits = bytes[at..end]
                .iter()
                .take_while(|byte| byte.is_ascii_digit())
                .count();
            let delimiter = at + digits;
            if digits > 9 || delimiter >= end || !matches!(bytes[delimiter], b'.' | b')') {
                return None;
            }
            delimiter + 1
        }
        _ => return None,
    };
    (past <= end && (past == end || is_space(bytes[past]))).then_some(past)
}

pub(super) fn is_space(byte: u8) -> bool {
    byte == b' ' || byte == b'\t'
}

pub(super) fn skip_space(bytes: &[u8], mut at: usize, end: usize) -> usize {
    while at < end && is_space(bytes[at]) {
        at += 1;
    }
    at
}

/// The column of `at` in the line starting at `start`, with tab stops every
/// four columns as CommonMark counts them.
pub(super) fn cols(bytes: &[u8], start: usize, at: usize) -> usize {
    bytes[start..at]
        .iter()
        .fold(0, |col, &byte| advance(col, byte))
}

fn advance(col: usize, byte: u8) -> usize {
    match byte {
        b'\t' => col / 4 * 4 + 4,
        // A UTF-8 continuation byte is part of the character before it.
        0x80..=0xbf => col,
        _ => col + 1,
    }
}

#[cfg(test)]
mod tests {
    use super::{cols, marker_end};

    #[test]
    fn reads_list_markers() {
        let end = |text: &str| marker_end(text.as_bytes(), 0, text.len());
        assert_eq!(end("- a"), Some(1));
        assert_eq!(end("-"), Some(1));
        assert_eq!(end("-a"), None);
        assert_eq!(end("10) a"), Some(3));
        assert_eq!(end("1."), Some(2));
        assert_eq!(end("1234567890. a"), None);
        assert_eq!(end("1 a"), None);
        assert_eq!(end(""), None);
    }

    #[test]
    fn counts_columns_with_tab_stops() {
        assert_eq!(cols(b"\t", 0, 1), 4);
        assert_eq!(cols(b"ab\tc", 0, 3), 4);
        assert_eq!(cols("é\t".as_bytes(), 0, 3), 4);
    }
}
