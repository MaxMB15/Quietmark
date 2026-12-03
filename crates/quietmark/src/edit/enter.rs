// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

//! Enter: the next list item or quoted line, or the end of the list or
//! quote on an empty one.

use super::doc::{Container, Doc, Kind, Line};
use super::indent;
use super::prefix::{self, Marker, Part, PartKind, skip_space};
use crate::{Change, Edit, Range};

pub(super) fn enter(doc: &Doc, selection: Range) -> Option<Edit> {
    if selection.is_empty() {
        return at(doc, selection.from, true);
    }
    // Enter types over the selection: what it does at the caret, in the
    // text without the selection, replaces the selection. It always splits,
    // since what was selected, not the item, was what Enter took away.
    let mut rest = String::with_capacity(doc.text.len() - selection.len());
    rest.push_str(&doc.text[..selection.from]);
    rest.push_str(&doc.text[selection.to..]);
    let edit = at(&Doc::new(&rest)?, selection.from, false)?;
    let [change] = edit.changes.as_slice() else {
        return None;
    };
    (change.range == Range::caret(selection.from)).then(|| Edit {
        changes: vec![Change {
            range: selection,
            insert: change.insert.clone(),
        }],
        selection: Range::caret(selection.from + change.insert.len()),
    })
}

/// Enter at the caret `at`. `close` lets an empty item or quoted line end
/// its list or quote.
fn at(doc: &Doc, at: usize, close: bool) -> Option<Edit> {
    let spot = doc.spot(at)?;
    if spot.opaque {
        return None;
    }
    let text = doc.text;
    let bytes = text.as_bytes();
    let line = doc.lines[spot.line];
    let chain = &spot.chain;
    let read = prefix::read(text, line, chain);
    let ending = doc.ending(spot.line);
    let blank = |from: usize| skip_space(bytes, from, line.end) == line.end;

    // A lazy line goes on with its innermost container as if it had its
    // prefix, so the new line gets one.
    if read.parts.len() < chain.len() {
        let last = chain.len() - 1;
        if at < read.end || matches!(chain[last].kind, Kind::Note) {
            return None;
        }
        let target = chain[last].is_item().then_some(last);
        return template(doc, chain, target).map(|prefix| insert(at, ending, prefix));
    }

    // From the innermost container out. One with nothing on this line
    // hands the line to the one holding it.
    for depth in (1..=chain.len()).rev() {
        let container = &chain[depth - 1];
        let part = &read.parts[depth - 1];
        match (&container.kind, &part.kind) {
            (Kind::Item(_), PartKind::Marker(marker)) => {
                if at < marker.text() {
                    return None;
                }
                // An item with words in it, or with lines below it, goes on.
                let empty = blank(marker.text()) && container.end <= line.next;
                if empty && close {
                    let holders = &read.parts[..depth - 1];
                    return Some(end_item(doc, &chain[..depth], holders, marker, at));
                }
                let prefix = build(text, &read.parts[..depth], Some(depth - 1));
                return Some(insert(at, ending, prefix));
            }
            (Kind::Item(_) | Kind::Note, PartKind::Indent | PartKind::Blank) if blank(part.to) => {}
            (Kind::Item(_), PartKind::Indent) => {
                if at < part.to {
                    return None;
                }
                let target = Some(depth - 1);
                return template(doc, &chain[..depth], target)
                    .map(|prefix| insert(at, ending, prefix));
            }
            (Kind::Quote, PartKind::Quote { mark }) => {
                if at < part.to {
                    return None;
                }
                if blank(part.to) && close {
                    return Some(Edit {
                        changes: vec![Change {
                            range: Range::new(*mark, line.end),
                            insert: String::new(),
                        }],
                        selection: Range::caret(*mark),
                    });
                }
                return Some(insert(at, ending, build(text, &read.parts[..depth], None)));
            }
            _ => return None,
        }
    }
    None
}

/// An empty item ends its list. Nested, it moves out a level instead, so
/// Enter on an empty item climbs one level at a time. `holders` are the
/// line's parts for the containers around the list.
fn end_item(doc: &Doc, chain: &[Container], holders: &[Part], marker: &Marker, at: usize) -> Edit {
    let nested = chain.len() >= 2 && chain[chain.len() - 2].is_item();
    if nested {
        let changes = indent::moves(doc, chain, true);
        if !changes.is_empty() {
            return Edit {
                selection: Range::caret(indent::map(at, &changes)),
                changes,
            };
        }
    }
    let index = doc.line_at(at);
    let line = doc.lines[index];
    // What's typed next would read as part of the last item, so a blank
    // line goes between, unless one is there already. It keeps the
    // holders' prefix, without its trailing spaces.
    if index > 0 && !blank(doc, doc.lines[index - 1], &chain[..chain.len() - 1]) {
        let written = &doc.text[line.start..holders.last().map_or(line.start, |part| part.to)];
        let from = line.start + written.trim_end().len();
        let insert = format!("{}{}", doc.ending(index), build(doc.text, holders, None));
        return Edit {
            selection: Range::caret(from + insert.len()),
            changes: vec![Change {
                range: Range::new(from, line.end),
                insert,
            }],
        };
    }
    Edit {
        changes: vec![Change {
            range: Range::new(marker.start, line.end),
            insert: String::new(),
        }],
        selection: Range::caret(marker.start),
    }
}

/// Whether `line` has nothing in it past the prefixes of `chain`.
fn blank(doc: &Doc, line: Line, chain: &[Container]) -> bool {
    let read = prefix::read(doc.text, line, chain);
    read.parts.len() == chain.len()
        && skip_space(doc.text.as_bytes(), read.end, line.end) == line.end
}

/// The prefix of the first line of the last container in `chain`, made into
/// a new line's. A lazy line or an item's later line has no marker of its
/// own to copy.
fn template(doc: &Doc, chain: &[Container], target: Option<usize>) -> Option<String> {
    let first = doc.line_of(chain.last()?.start);
    let read = prefix::read(doc.text, first, chain);
    (read.parts.len() == chain.len()).then(|| build(doc.text, &read.parts, target))
}

/// A new line's prefix from a line's parts. Quotes and indents copy as
/// written. The item at `target` gets its next marker, and an item's marker
/// before it turns into spaces, since the new line is under it, not a new
/// item of it. A footnote's label turns into the indent its later lines
/// take.
fn build(text: &str, parts: &[Part], target: Option<usize>) -> String {
    let mut out = String::new();
    for (index, part) in parts.iter().enumerate() {
        let written = &text[part.from..part.to];
        match &part.kind {
            PartKind::Quote { .. } | PartKind::Indent | PartKind::Blank => out.push_str(written),
            PartKind::Label => out.push_str("    "),
            PartKind::Marker(marker) if Some(index) == target => {
                out.push_str(&text[part.from..marker.start]);
                next(&text[marker.start..marker.end], &mut out);
                let spacing = &text[marker.end..marker.content];
                out.push_str(if marker.blank || spacing.is_empty() {
                    " "
                } else {
                    spacing
                });
                if let Some(task) = marker.task {
                    let spacing = &text[task.start + 3..task.content];
                    let blank = text[task.content..].starts_with(['\n', '\r'])
                        || task.content == text.len();
                    out.push_str("[ ]");
                    out.push_str(if blank || spacing.is_empty() {
                        " "
                    } else {
                        spacing
                    });
                }
            }
            PartKind::Marker(_) => out.extend(
                written
                    .chars()
                    .map(|char| if char == '\t' { '\t' } else { ' ' }),
            ),
        }
    }
    out
}

/// The marker after `marker`: the same bullet, or the next number with the
/// same closing mark and at least as many digits.
fn next(marker: &str, out: &mut String) {
    let (digits, delimiter) = marker.split_at(marker.len() - 1);
    if digits.is_empty() {
        out.push_str(marker);
        return;
    }
    let number = digits.parse::<u64>().unwrap_or(0) + 1;
    out.push_str(&format!(
        "{number:0width$}{delimiter}",
        width = digits.len()
    ));
}

fn insert(at: usize, ending: &str, prefix: String) -> Edit {
    let insert = format!("{ending}{prefix}");
    Edit {
        selection: Range::caret(at + insert.len()),
        changes: vec![Change {
            range: Range::caret(at),
            insert,
        }],
    }
}

#[cfg(test)]
mod tests {
    use super::next;

    #[test]
    fn numbers_the_next_marker() {
        let after = |marker: &str| {
            let mut out = String::new();
            next(marker, &mut out);
            out
        };
        assert_eq!(after("-"), "-");
        assert_eq!(after("1."), "2.");
        assert_eq!(after("9)"), "10)");
        assert_eq!(after("07."), "08.");
    }
}
