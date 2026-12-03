// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

//! Tab and Shift-Tab: nesting a list item under the one above it, or moving
//! it out a level, with the items under it.

use super::doc::{Container, Doc, Kind};
use super::prefix::{self, Part, PartKind, cols, skip_space};
use crate::{Change, Edit, Range};

/// Moves every item the selection touches in a level, or out one when `out`
/// is set. Outside a list there's nothing to move, and the key types what it
/// always does.
pub(super) fn indent(doc: &Doc, selection: Range, out: bool) -> Option<Edit> {
    let from = doc.spot(selection.from)?;
    let to = doc.spot(selection.to)?;
    if from.opaque || to.opaque {
        return None;
    }
    let first = from.line;
    let mut last = to.line;
    // A selection that ends at a line's start, as a triple click leaves it,
    // doesn't take that line.
    if last > first && !selection.is_empty() && selection.to == doc.lines[last].start {
        last -= 1;
    }

    let mut items: Vec<Vec<Container>> = Vec::new();
    for index in first..=last {
        let mut chain = doc.spot_line(index, doc.lines[index].end).chain;
        let Some(item) = chain.iter().rposition(Container::is_item) else {
            continue;
        };
        chain.truncate(item + 1);
        if !items.iter().any(|other| same(other, &chain)) {
            items.push(chain);
        }
    }
    if items.is_empty() {
        return None;
    }

    // An item under another one the selection touches moves with it.
    let mut changes: Vec<Change> = items
        .iter()
        .filter(|chain| !items.iter().any(|other| holds(other, chain)))
        .flat_map(|chain| moves(doc, chain, out))
        .collect();
    changes.sort_by_key(|change| change.range.from);
    Some(Edit {
        selection: Range::new(map(selection.from, &changes), map(selection.to, &changes)),
        changes,
    })
}

/// The changes that move the last item of `chain` in a level, or out one.
/// None when it can't: the first item of a list has nothing to go under, a
/// top-level item has no level to leave, and an item that starts on its
/// parent's line has no indent of its own.
pub(super) fn moves(doc: &Doc, chain: &[Container], out: bool) -> Vec<Change> {
    let Some((item, holders)) = chain.split_last() else {
        return Vec::new();
    };
    let Some((at, leads)) = marker_col(doc, chain) else {
        return Vec::new();
    };
    if !leads {
        return Vec::new();
    }
    let goal = if out {
        match holders.last() {
            Some(parent) if parent.is_item() => marker_col(doc, holders).map(|(col, _)| col),
            _ => None,
        }
    } else {
        doc.sibling(chain)
            .and_then(|sibling| content_col(doc, &sibling))
    };
    let Some(goal) = goal else {
        return Vec::new();
    };
    let delta = goal as isize - at as isize;
    if (out && delta >= 0) || (!out && delta <= 0) {
        return Vec::new();
    }

    let bytes = doc.text.as_bytes();
    let first = doc.line_at(item.start);
    let mut last = doc.line_at(item.end);
    if last > first && item.end <= doc.lines[last].start {
        last -= 1;
    }
    let mut changes = Vec::new();
    for index in first..=last {
        let line = doc.lines[index];
        let read = prefix::read(doc.text, line, holders);
        // A lazy line keeps its place whatever its indent.
        if read.parts.len() < holders.len() {
            continue;
        }
        let left = margin(&read.parts, holders, line.start);
        let lead = skip_space(bytes, left, line.end);
        if lead == line.end {
            continue;
        }
        if delta > 0 {
            changes.push(Change {
                range: Range::caret(lead),
                insert: " ".repeat(delta.unsigned_abs()),
            });
            continue;
        }
        let remove = delta.unsigned_abs();
        if bytes[left..lead].contains(&b'\t') {
            // Tabs don't come off a column at a time, so the indent is
            // written again in spaces.
            let width = cols(bytes, line.start, lead) - cols(bytes, line.start, left);
            changes.push(Change {
                range: Range::new(left, lead),
                insert: " ".repeat(width.saturating_sub(remove)),
            });
        } else {
            let remove = remove.min(lead - left);
            if remove > 0 {
                changes.push(Change {
                    range: Range::new(lead - remove, lead),
                    insert: String::new(),
                });
            }
        }
    }
    changes
}

/// Where `at` goes once `changes` apply. Text inserted at `at` goes before
/// it, and a position inside a replaced run goes to that run's end.
pub(super) fn map(at: usize, changes: &[Change]) -> usize {
    let mut shift = 0isize;
    for change in changes {
        let Range { from, to } = change.range;
        if to <= at {
            shift += change.insert.len() as isize - (to - from) as isize;
        } else if from < at {
            return (from as isize + shift) as usize + change.insert.len();
        } else {
            break;
        }
    }
    (at as isize + shift) as usize
}

/// The column of the last item's marker, counted from where its innermost
/// quote or footnote leaves off, and whether the marker leads its line
/// there rather than sitting past its parent's.
fn marker_col(doc: &Doc, chain: &[Container]) -> Option<(usize, bool)> {
    let (item, holders) = chain.split_last()?;
    let line = doc.line_of(item.start);
    let read = prefix::read(doc.text, line, chain);
    let PartKind::Marker(marker) = &read.parts.get(holders.len())?.kind else {
        return None;
    };
    let bytes = doc.text.as_bytes();
    let left = margin(&read.parts, holders, line.start);
    let col = cols(bytes, line.start, marker.start) - cols(bytes, line.start, left);
    Some((col, skip_space(bytes, left, line.end) == marker.start))
}

/// The column the last item's text starts at, past its marker but not its
/// box, which is where an item nested under it puts its marker.
fn content_col(doc: &Doc, chain: &[Container]) -> Option<usize> {
    let (item, holders) = chain.split_last()?;
    let line = doc.line_of(item.start);
    let read = prefix::read(doc.text, line, chain);
    let part = read.parts.get(holders.len())?;
    let PartKind::Marker(marker) = &part.kind else {
        return None;
    };
    let bytes = doc.text.as_bytes();
    let left = margin(&read.parts, holders, line.start);
    Some(cols(bytes, line.start, part.from) - cols(bytes, line.start, left) + marker.need)
}

/// Where the innermost quote or footnote leaves off on a line. Item indents
/// past it are what Tab and Shift-Tab change.
fn margin(parts: &[Part], holders: &[Container], start: usize) -> usize {
    parts
        .iter()
        .zip(holders)
        .rev()
        .find(|(_, container)| matches!(container.kind, Kind::Quote | Kind::Note))
        .map_or(start, |(part, _)| part.to)
}

fn same(a: &[Container], b: &[Container]) -> bool {
    match (a.last(), b.last()) {
        (Some(a), Some(b)) => (a.start, a.end) == (b.start, b.end),
        _ => false,
    }
}

/// Whether the last item of `outer` holds the last item of `inner`.
fn holds(outer: &[Container], inner: &[Container]) -> bool {
    match (outer.last(), inner.last()) {
        (Some(outer), Some(inner)) => {
            (outer.start, outer.end) != (inner.start, inner.end)
                && outer.start <= inner.start
                && inner.end <= outer.end
        }
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::map;
    use crate::{Change, Range};

    #[test]
    fn maps_positions_through_changes() {
        let changes = [
            Change {
                range: Range::caret(2),
                insert: "  ".into(),
            },
            Change {
                range: Range::new(6, 8),
                insert: String::new(),
            },
        ];
        assert_eq!(map(0, &changes), 0);
        assert_eq!(map(2, &changes), 4);
        assert_eq!(map(7, &changes), 8);
        assert_eq!(map(9, &changes), 9);
    }
}
