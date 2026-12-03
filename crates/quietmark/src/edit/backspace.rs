// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

//! Backspace at a line's start: the syntax that draws as one thing there
//! goes as one thing.

use super::doc::Doc;
use super::prefix::{self, PartKind};
use crate::{Change, Edit, Range};

/// Backspace at the start of an item's or a quoted line's text takes away
/// what draws there: a task's box, then the item's marker, or one `>`.
pub(super) fn backspace(doc: &Doc, at: usize) -> Option<Edit> {
    let spot = doc.spot(at)?;
    if spot.opaque {
        return None;
    }
    let read = prefix::read(doc.text, doc.lines[spot.line], &spot.chain);
    let range = read.parts.iter().rev().find_map(|part| match &part.kind {
        PartKind::Marker(marker) => match marker.task {
            Some(task) if at == task.content => Some(Range::new(task.start, task.content)),
            _ if at == marker.content => Some(Range::new(marker.start, marker.content)),
            _ => None,
        },
        PartKind::Quote { mark } if at == part.to => Some(Range::new(*mark, part.to)),
        _ => None,
    })?;
    Some(Edit {
        changes: vec![Change {
            range,
            insert: String::new(),
        }],
        selection: Range::caret(range.from),
    })
}
