// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

//! A task's box, ticked by a click or a key.

use super::doc::Doc;
use super::prefix::{self, PartKind};
use crate::{Change, Edit, Range};

/// Ticks or unticks the task whose box is on the line holding `at`.
pub(super) fn toggle(doc: &Doc, at: usize) -> Option<Edit> {
    let spot = doc.spot_line(doc.line_at(at), at);
    if spot.opaque {
        return None;
    }
    let read = prefix::read(doc.text, doc.lines[spot.line], &spot.chain);
    let task =
        read.parts
            .iter()
            .zip(&spot.chain)
            .rev()
            .find_map(|(part, container)| match &part.kind {
                PartKind::Marker(marker) if container.item().is_some_and(|item| !item.pseudo) => {
                    marker.task
                }
                _ => None,
            })?;
    let mark = task.start + 1;
    let tick = if doc.text.as_bytes()[mark] == b' ' {
        "x"
    } else {
        " "
    };
    Some(Edit {
        changes: vec![Change {
            range: Range::new(mark, mark + 1),
            insert: tick.into(),
        }],
        selection: Range::caret(at),
    })
}
