// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

use quietmark::Utf16Map;

use super::*;
use crate::convert::{Units, edit_to_bytes};

fn range(from: u32, to: u32) -> TextRange {
    TextRange { from, to }
}

/// Applies an edit in UTF-16 the way a UIKit view does, to the text's
/// code units, so the tests check what a view would end up with.
fn apply_units(text: &str, edit: &Edit) -> String {
    let mut units: Vec<u16> = text.encode_utf16().collect();
    for change in edit.changes.iter().rev() {
        let insert: Vec<u16> = change.insert.encode_utf16().collect();
        units.splice(change.range.from as usize..change.range.to as usize, insert);
    }
    String::from_utf16(&units).expect("an edit splits no surrogate pair")
}

fn hidden(look: &Look) -> Vec<TextRange> {
    look.markers.iter().map(|marker| marker.range).collect()
}

#[test]
fn markers_and_spans_count_in_utf16() {
    // The emoji takes two units and four bytes, the é one unit and two
    // bytes, so a byte offset would land well past where UIKit looks.
    let document = Document::new("😀 **bé**".into(), note_options());
    let look = document.look();
    let markers = hidden(&look);
    assert!(markers.contains(&range(3, 5)), "{markers:?}");
    assert!(markers.contains(&range(7, 9)), "{markers:?}");
    let strong = look
        .spans
        .iter()
        .find(|span| span.style == SpanStyle::Strong)
        .expect("a strong span");
    assert!(strong.range.from <= 5 && strong.range.to >= 7);
    assert_eq!(document.utf16_len(), 9);
}

#[test]
fn a_line_range_leaves_out_its_line_break() {
    let document = Document::new("# 😀\r\nnext".into(), note_options());
    let look = document.look();
    let heading = look
        .lines
        .iter()
        .find(|line| line.heading == Some(1))
        .expect("a heading line");
    assert_eq!(heading.range, range(0, 4));
}

#[test]
fn replace_takes_utf16_ranges() {
    let document = Document::new("😀a".into(), note_options());
    let changed = document.replace(range(2, 3), "b".into());
    assert_eq!(document.text(), "😀b");
    assert_eq!(changed.added, 1);
    assert_eq!(document.utf16_len(), 3);
}

#[test]
fn a_range_off_the_text_changes_nothing() {
    let document = Document::new("😀".into(), note_options());
    assert_eq!(
        document.replace(range(2, 1), "x".into()),
        Changed::default()
    );
    assert_eq!(
        document.replace(range(0, 3), "x".into()),
        Changed::default()
    );
    assert_eq!(document.text(), "😀");
    assert_eq!(document.key(range(0, 9), Key::Enter), None);
    assert_eq!(document.toggle_task(9), None);
}

#[test]
fn enter_in_a_list_counts_in_utf16() {
    let text = "- 😀 item";
    let document = Document::new(text.into(), note_options());
    let end = document.utf16_len();
    assert_eq!(end, 9);
    let edit = document
        .key(range(end, end), Key::Enter)
        .expect("Enter continues the list");
    let after = apply_units(text, &edit);
    assert_eq!(after, "- 😀 item\n- ");
    let caret = u32::try_from(after.encode_utf16().count()).unwrap();
    assert_eq!(edit.selection, range(caret, caret));
}

#[test]
fn a_key_edit_keeps_the_text_byte_exact() {
    let text = "- é\n  - 😀 nested";
    let document = Document::new(text.into(), note_options());
    let line = u32::try_from("- é\n".encode_utf16().count()).unwrap();
    let edit = document
        .key(range(line + 4, line + 4), Key::ShiftTab)
        .expect("Shift-Tab outdents the item");
    let through_units = apply_units(text, &edit);
    document.apply(edit);
    assert_eq!(document.text(), through_units);
}

#[test]
fn a_task_toggles_in_utf16() {
    let text = "- [ ] 😀\n- [ ] b";
    let document = Document::new(text.into(), note_options());
    let second = u32::try_from("- [ ] 😀\n".encode_utf16().count()).unwrap();
    let edit = document.toggle_task(second + 6).expect("a task line");
    assert_eq!(apply_units(text, &edit), "- [ ] 😀\n- [x] b");
    document.apply(edit);
    assert_eq!(document.text(), "- [ ] 😀\n- [x] b");
}

#[test]
fn a_block_look_counts_from_the_block_start() {
    // A slice that starts after an emoji and holds one: its units count
    // from its own start, not from the text's.
    let text = "é😀\n\n😀 **a**";
    let base = "é😀\n\n".len();
    let map = Utf16Map::new(text);
    let slice = &text[base..];
    let look = quietmark::look(slice, &quietmark::Options::note());
    let units = Units::new(&map, slice, base);
    let converted = units.look(&look);
    let markers = hidden(&converted);
    assert!(markers.contains(&range(3, 5)), "{markers:?}");
    assert!(markers.contains(&range(6, 8)), "{markers:?}");
}

#[test]
fn block_look_matches_the_whole_look_for_one_block() {
    let document = Document::new("- [ ] 😀 task".into(), note_options());
    let blocks = document.blocks();
    assert_eq!(blocks.len(), 1);
    assert_eq!(blocks[0].range, range(0, document.utf16_len()));
    assert_eq!(document.block_look(0), Some(document.look()));
    assert_eq!(document.block_look(1), None);
}

#[test]
fn blocks_count_in_units_and_lines() {
    let document = Document::new("# 😀\n\n- [ ] task".into(), note_options());
    let blocks = document.blocks();
    assert_eq!(blocks.len(), 2);
    assert_eq!(blocks[0].range, range(0, 4));
    assert_eq!(blocks[1].range, range(6, document.utf16_len()));
    assert_eq!(blocks[1].line, 2);
    // The second block's look counts from its own start.
    let markers = hidden(&document.block_look(1).expect("a second block"));
    assert!(markers.contains(&range(0, 2)), "{markers:?}");
}

#[test]
fn blank_text_has_no_blocks() {
    let document = Document::new("\n\n".into(), note_options());
    assert!(document.blocks().is_empty());
    let changed = document.set_text("a".into());
    assert_eq!(changed.added, 1);
    assert_eq!(document.blocks().len(), 1);
}

#[test]
fn options_go_both_ways() {
    let note = note_options();
    assert_eq!(convert::options_to(&convert::options_from(&note)), note);
    assert!(
        note.blocks
            .iter()
            .any(|rule| matches!(rule, BlockRule::Fence { .. }))
    );
    let mut custom = message_options();
    custom.blocks.push(BlockRule::Directive {
        name: "chart".into(),
    });
    let document = Document::new(String::new(), custom.clone());
    assert_eq!(document.options(), custom);
    document.set_options(note.clone());
    assert_eq!(document.options(), note);
}

#[test]
fn a_reference_link_finds_its_address() {
    let document = Document::new("[a][x]\n\n[x]: https://example.com".into(), note_options());
    let id = document
        .look()
        .links
        .iter()
        .find_map(|link| match &link.target {
            LinkTarget::Ref { id } => Some(id.clone()),
            LinkTarget::Url { .. } => None,
        })
        .expect("a reference link");
    assert_eq!(
        document.link_url(id),
        Some("https://example.com".to_owned())
    );
    assert_eq!(document.link_url("missing".into()), None);
}

#[test]
fn an_edit_with_overlapping_changes_is_refused() {
    let map = Utf16Map::new("abcd");
    let change = |from, to| Change {
        range: range(from, to),
        insert: String::new(),
    };
    let overlapping = Edit {
        changes: vec![change(0, 2), change(1, 3)],
        selection: range(0, 0),
    };
    assert_eq!(edit_to_bytes(&overlapping, &map, 4), None);
    let backwards = Edit {
        changes: vec![change(2, 1)],
        selection: range(0, 0),
    };
    assert_eq!(edit_to_bytes(&backwards, &map, 4), None);
    let fine = Edit {
        changes: vec![change(0, 1), change(1, 2)],
        selection: range(0, 0),
    };
    assert!(edit_to_bytes(&fine, &map, 4).is_some());

    let document = Document::new("abcd".into(), note_options());
    assert_eq!(document.apply(overlapping), Changed::default());
    assert_eq!(document.text(), "abcd");
}

#[test]
fn a_glyph_block_carries_its_lines() {
    let text = "😀\n\n$$\nx^2\n$$";
    let document = Document::new(text.into(), note_options());
    let look = document.look();
    let block = look
        .markers
        .iter()
        .find_map(|marker| match &marker.glyph {
            Some(Glyph::Block { block }) => Some(block.clone()),
            _ => None,
        })
        .expect("a formula block");
    assert_eq!(block.kind, BlockKind::Math);
    assert_eq!(block.first_line, 2);
    assert_eq!(block.last_line, 4);
    assert_eq!(block.range, range(4, document.utf16_len()));
}

#[test]
fn replacements_keep_the_offsets_a_fresh_read_gives() {
    // Wide characters before, inside and after each change, so the map
    // that follows the changes has something to shift.
    let document = Document::new(
        "é 😀\n\n- [ ] ü **b**\n\n> 😀 x\n\nplain".into(),
        note_options(),
    );
    let inserts = ["x", "é", "😀\n", "\n\n", "", "**ü**"];
    let mut seed = 7_u32;
    for round in 0..300 {
        seed = seed.wrapping_mul(1_103_515_245).wrapping_add(12_345);
        let units: Vec<u16> = document.text().encode_utf16().collect();
        let mut from = (seed >> 8) as usize % (units.len() + 1);
        let mut to = (from + (seed >> 20) as usize % 4).min(units.len());
        // A view never splits a surrogate pair.
        for at in [&mut from, &mut to] {
            if *at > 0 && *at < units.len() && (0xDC00..0xE000).contains(&units[*at]) {
                *at -= 1;
            }
        }
        let insert = inserts[round % inserts.len()];
        document.replace(range(unit(from), unit(to)), insert.into());
        let fresh = Document::new(document.text(), note_options());
        assert_eq!(document.utf16_len(), fresh.utf16_len(), "round {round}");
        assert_eq!(document.blocks(), fresh.blocks(), "round {round}");
        let count = unit(fresh.blocks().len());
        assert_eq!(
            document.blocks_in(1, count),
            fresh.blocks()[1.min(fresh.blocks().len())..]
        );
    }
}

#[test]
fn a_run_of_blocks_is_cut_to_the_blocks_there_are() {
    let document = Document::new("a\n\nb\n\nc".into(), note_options());
    let all = document.blocks();
    assert_eq!(all.len(), 3);
    assert_eq!(document.blocks_in(1, 9), all[1..]);
    assert_eq!(document.blocks_in(5, 9), Vec::new());
    assert_eq!(document.blocks_in(2, 1), Vec::new());
}
