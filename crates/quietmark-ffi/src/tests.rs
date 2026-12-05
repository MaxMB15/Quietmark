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

/// `look` with only what meets `range`, ends included, each part whole.
fn clipped(look: &Look, range: TextRange) -> Look {
    let meets = |part: &TextRange| part.from <= range.to && part.to >= range.from;
    fn kept<T: Clone>(items: &[T], keep: impl Fn(&T) -> bool) -> Vec<T> {
        items.iter().filter(|item| keep(item)).cloned().collect()
    }
    Look {
        spans: kept(&look.spans, |span| meets(&span.range)),
        lines: kept(&look.lines, |line| meets(&line.range)),
        markers: kept(&look.markers, |marker| {
            meets(&marker.range)
                || marker.reveal.as_ref().is_some_and(meets)
                || matches!(&marker.glyph, Some(Glyph::Block { block }) if meets(&block.range))
        }),
        fences: kept(&look.fences, meets),
        code: kept(&look.code, |code| meets(&code.range)),
        tables: kept(&look.tables, |table| meets(&table.range)),
        links: kept(&look.links, |link| meets(&link.range)),
        link_definitions: look.link_definitions.clone(),
        note_definitions: look.note_definitions.clone(),
    }
}

#[test]
fn a_block_look_in_a_range_is_the_whole_look_clipped() {
    // Wide characters throughout, so units and bytes part, and a fence
    // left open at the end, which takes in the lines after it as a long
    // block does.
    let text = "# Notes 😀\n\n\
        Some **bold é text** and a [link](https://example.com) here, *em 😀*.\n\n\
        | a | b 😀 |\n|---|:-:|\n| 1 | **2** |\n\n\
        $$\nx^2 + é\n$$\n\n\
        - [ ] a task\n- an item with `code` and a note[^1]\n\n\
        [^1]: The note.\n[ref]: https://example.com\n\n\
        > [!NOTE]\n> a callout 😀\n\n\
        ~~~rust\nfn main() {}\n# not a heading 😀\n| not | a table |\n\n**not bold**\n";
    let document = Document::new(text.into(), note_options());
    let blocks = document.blocks();
    assert!(blocks.len() >= 8, "{blocks:?}");
    let mut cut = 0;
    for (index, block) in blocks.iter().enumerate() {
        let index = unit(index);
        let whole = document.block_look(index).expect("a block");
        let length = block.range.to - block.range.from;
        for from in 0..=length + 2 {
            for to in [from, from + 1, from + 3, from + 11, length, length + 2] {
                let range = range(from, to.max(from));
                let part = document.block_look_in(index, range).expect("a block");
                assert_eq!(part, clipped(&whole, range), "block {index}, {range:?}");
                cut += usize::from(part != whole);
            }
        }
        assert_eq!(document.block_look_in(index, range(0, length)), Some(whole));
    }
    // Most ranges leave something out, so the check isn't of whole looks.
    assert!(cut > 1000, "{cut}");
    let past = unit(blocks.len());
    assert_eq!(document.block_look_in(past, range(0, 1)), None);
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

/// The UTF-16 offset of `byte` in `text`, a byte inside a character
/// counting as its start, worked out from the text itself.
fn units_up_to(text: &str, byte: usize) -> u32 {
    let start = (0..=byte.min(text.len()))
        .rev()
        .find(|&at| text.is_char_boundary(at))
        .unwrap_or(0);
    u32::try_from(text[..start].encode_utf16().count()).unwrap()
}

#[test]
fn a_core_edit_counts_in_utf16_without_the_text_after_it() {
    // Changes that take out and put in wide characters, at the start, in
    // the middle and at the end, so the selection can land before, inside
    // and after each one.
    let text = "é😀 one\n😀 two é\nthree";
    let change = |from: usize, to: usize, insert: &str| quietmark::Change {
        range: quietmark::Range::new(from, to),
        insert: insert.into(),
    };
    let two = text.find("two").unwrap();
    let edits = [
        vec![
            change(0, 0, "😀"),
            change(2, 6, "ab"),
            change(two, two + 3, "😀é😀"),
            change(text.len(), text.len(), "\n- é"),
        ],
        vec![change(0, text.len(), "")],
        vec![change(text.len() - 1, text.len(), "😀😀")],
        vec![],
    ];
    let map = Utf16Map::new(text);
    for changes in edits {
        let edit = quietmark::Edit {
            changes,
            selection: quietmark::Range::caret(0),
        };
        let after = edit.apply(text);
        for byte in 0..=after.len() {
            let edit = quietmark::Edit {
                selection: quietmark::Range::new(byte, after.len()),
                ..edit.clone()
            };
            let converted = convert::edit_to_units(&edit, &map);
            assert_eq!(
                converted.selection,
                range(units_up_to(&after, byte), units_up_to(&after, after.len())),
                "byte {byte} of {after:?}"
            );
            for (change, units) in edit.changes.iter().zip(&converted.changes) {
                let from = units_up_to(text, change.range.from);
                let to = units_up_to(text, change.range.to);
                assert_eq!(units.range, range(from, to));
                assert_eq!(units.insert, change.insert);
            }
        }
    }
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

fn drawing(rules: &[(&str, &[Form])]) -> Options {
    let mut options = note_options();
    options.directives = rules
        .iter()
        .map(|(name, forms)| DirectiveRule {
            name: (*name).into(),
            forms: forms.to_vec(),
        })
        .collect();
    options
}

fn directives(look: &Look) -> Vec<Directive> {
    look.markers
        .iter()
        .filter_map(|marker| match &marker.glyph {
            Some(Glyph::Directive { directive }) => Some(directive.clone()),
            Some(Glyph::Block { block }) => match &block.kind {
                BlockKind::Directive { directive, .. } => Some(directive.clone()),
                _ => None,
            },
            _ => None,
        })
        .collect()
}

#[test]
fn a_text_directive_counts_in_utf16() {
    // The emoji takes two units, so the directive starts at 3.
    let text = "😀 :abbr[HT]{#x .a k=&amp;} and :br";
    let document = Document::new(
        text.into(),
        drawing(&[("abbr", &[Form::Text]), ("br", &[Form::Text])]),
    );
    let found = directives(&document.look());
    assert_eq!(
        found[0],
        Directive {
            name: "abbr".into(),
            form: Form::Text,
            range: range(3, 27),
            label: Some(Labelled {
                text: "HT".into(),
                range: range(9, 11),
            }),
            attributes: Attributes {
                id: Some("x".into()),
                classes: vec!["a".into()],
                pairs: vec![Attribute {
                    key: "k".into(),
                    value: "&".into(),
                }],
            },
            raw_attributes: "{#x .a k=&amp;}".into(),
            body: None,
            caret: 27,
        }
    );
    assert_eq!(found[1].name, "br");
    assert_eq!(found[1].range, range(32, 35));
    assert_eq!(found[1].label, None);
    // A block's own look counts from the block's start, which is the text's.
    assert_eq!(directives(&document.block_look(0).expect("a block")), found);
}

#[test]
fn a_leaf_directive_draws_as_a_block_in_utf16() {
    let text = "😀\n\n::video[Intro]{src=a.mp4}\n\nafter";
    let document = Document::new(text.into(), drawing(&[("video", &[Form::Leaf])]));
    let look = document.look();
    let block = look
        .markers
        .iter()
        .find_map(|marker| match &marker.glyph {
            Some(Glyph::Block { block }) => Some(block.clone()),
            _ => None,
        })
        .expect("a directive block");
    let BlockKind::Directive {
        name,
        attributes,
        directive,
    } = &block.kind
    else {
        panic!("not a directive block: {block:?}");
    };
    assert_eq!(name, "video");
    assert_eq!(attributes, "[Intro]{src=a.mp4}");
    assert_eq!(directive.form, Form::Leaf);
    assert_eq!(directive.range.from, 4);
    assert_eq!(block.first_line, 2);
    // The second block's look counts from its own start.
    let own = directives(&document.block_look(1).expect("a second block"));
    assert_eq!(own[0].range.from, 0);
    assert_eq!(
        own[0].label.as_ref().map(|label| label.range),
        Some(range(8, 13))
    );
}

#[test]
fn directives_read_as_the_look_gives_them() {
    let text = "😀 :abbr[HT] and :abbr[X]\n\n::video[Intro]{src=a.mp4}\n\n```\n:abbr[no]\n```\n\n:::card{n=1}\nbody :abbr[in]\n:::\n";
    let document = Document::new(
        text.into(),
        drawing(&[
            ("abbr", &[Form::Text]),
            ("video", &[Form::Leaf]),
            ("card", &[Form::Container]),
        ]),
    );
    let whole = directives(&document.look());
    assert_eq!(
        whole.iter().map(|d| d.name.as_str()).collect::<Vec<_>>(),
        ["abbr", "abbr", "video", "card", "abbr"]
    );
    assert_eq!(document.directives(), whole);
    // Each block's own count from its start, and add up to the whole.
    let mut joined = Vec::new();
    for (index, block) in document.blocks().iter().enumerate() {
        let own = document.block_directives(index as u32);
        assert_eq!(own, directives(&document.block_look(index as u32).unwrap()));
        joined.extend(own.into_iter().map(|d| moved(d, block.range.from)));
    }
    assert_eq!(joined, whole);
    assert_eq!(document.block_directives(99), Vec::new());
}

#[test]
fn a_mark_moves_snaps_and_widens_in_utf16() {
    let document = Document::new("😀 a @main.rs b".into(), note_options());
    document.set_marks(vec![Mark {
        id: "m".into(),
        range: range(5, 13),
        kind: "file".into(),
    }]);
    assert_eq!(document.snap(range(7, 7)), range(5, 5));
    assert_eq!(document.snap(range(11, 11)), range(13, 13));
    assert_eq!(document.widen(range(6, 6)), range(5, 13));
    document.replace(range(0, 2), String::new());
    assert_eq!(document.text(), " a @main.rs b");
    assert_eq!(document.marks()[0].range, range(3, 11));
    // A change that reaches into the mark takes all of it.
    document.replace(range(2, 5), "x".into());
    assert_eq!(document.text(), " ax b");
    assert_eq!(document.marks(), Vec::new());
}

#[test]
fn setting_marks_names_each_block_a_mark_came_or_went_on() {
    // A mark over a plain word reads as the word did, but its block is
    // named all the same, by its index, with offsets in UTF-16.
    let document = Document::new("😀 a\n\nb\n\nc\n\nd".into(), note_options());
    let mark = |id: &str, from: u32| Mark {
        id: id.into(),
        range: range(from, from + 1),
        kind: "file".into(),
    };
    let only = |reread: Vec<u32>| Changed {
        reread,
        ..Changed::default()
    };
    assert_eq!(
        document.set_marks(vec![mark("a", 3), mark("d", 12)]),
        only(vec![0, 3])
    );
    assert_eq!(document.set_marks(vec![mark("d", 12)]), only(vec![0]));
    assert_eq!(
        document.set_marks(vec![mark("b", 6), mark("d", 12)]),
        only(vec![1])
    );
    assert_eq!(
        document.set_marks(vec![mark("b", 6), mark("d", 12)]),
        only(Vec::new())
    );
    assert_eq!(document.set_marks(Vec::new()), only(vec![1, 3]));
}

#[test]
fn a_document_opened_with_marks_reads_as_one_given_them_after() {
    let text = "😀 a *@main.rs* b\n\n```\nc".to_owned();
    // Out of order, and one off the text, which is left out.
    let marks = vec![
        Mark {
            id: "fence".into(),
            range: range(19, 22),
            kind: "file".into(),
        },
        Mark {
            id: "off".into(),
            range: range(40, 41),
            kind: "file".into(),
        },
        Mark {
            id: "m".into(),
            range: range(5, 15),
            kind: "file".into(),
        },
    ];
    let opened = Document::with_marks(text.clone(), note_options(), marks.clone());
    let set = Document::new(text, note_options());
    set.set_marks(marks);
    let ids: Vec<String> = opened.marks().into_iter().map(|mark| mark.id).collect();
    assert_eq!(ids, ["m", "fence"]);
    assert_eq!(opened.marks(), set.marks());
    assert_eq!(opened.blocks(), set.blocks());
    assert_eq!(opened.look(), set.look());
    // The masked fence opens nothing, so `c` reads apart from it.
    assert_eq!(opened.blocks().len(), 2);
    assert_eq!(opened.look().spans, Vec::new());
}

#[test]
fn insert_mark_replaces_the_selection_in_utf16() {
    let document = Document::new("😀 see old now".into(), note_options());
    document.insert_mark(range(7, 10), "f".into(), "file".into(), "@*é*".into());
    assert_eq!(document.text(), "😀 see @*é* now");
    assert_eq!(document.utf16_len(), 15);
    assert_eq!(
        document.marks(),
        vec![Mark {
            id: "f".into(),
            range: range(7, 11),
            kind: "file".into(),
        }]
    );
    // The stars in the mark style nothing.
    assert_eq!(document.look().spans, Vec::new());
    // Backspace at its end takes all of it, and the map keeps up.
    let edit = document
        .key(range(11, 11), Key::Backspace)
        .expect("an edit");
    assert_eq!(edit.changes[0].range, range(7, 11));
    document.apply(edit);
    assert_eq!(document.text(), "😀 see  now");
    assert_eq!(document.utf16_len(), 11);
    // Empty text, or a selection off the text, changes nothing.
    assert_eq!(
        document.insert_mark(range(0, 0), "e".into(), "file".into(), String::new()),
        Changed::default()
    );
    assert_eq!(
        document.insert_mark(range(9, 99), "e".into(), "file".into(), "x".into()),
        Changed::default()
    );
    assert_eq!(document.marks(), Vec::new());
}
