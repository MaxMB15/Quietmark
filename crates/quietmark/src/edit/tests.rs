// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

//! The cases the corpus doesn't spell out.

use super::{Change, Edit, Key, key, toggle_task};
use crate::Range;

const CARET: char = '‸';

/// The text with its one or two carets taken out, and the selection they
/// mark.
fn marked(text: &str) -> (String, Range) {
    let at: Vec<usize> = text.match_indices(CARET).map(|(at, _)| at).collect();
    let plain = text.replace(CARET, "");
    let selection = match at[..] {
        [at] => Range::caret(at),
        [from, to] => Range::new(from, to - CARET.len_utf8()),
        _ => panic!("one or two carets in {text:?}"),
    };
    (plain, selection)
}

fn shown(text: &str, selection: Range) -> String {
    let mut out = String::from(&text[..selection.from]);
    out.push(CARET);
    if !selection.is_empty() {
        out.push_str(&text[selection.from..selection.to]);
        out.push(CARET);
    }
    out.push_str(&text[selection.to..]);
    out
}

/// What `key` makes of the marked text, or `None` when it leaves the key to
/// the view.
fn press(text: &str, pressed: Key) -> Option<String> {
    let (plain, selection) = marked(text);
    let edit = key(&plain, selection, pressed)?;
    check(&plain, &edit);
    let after = edit.apply(&plain);
    Some(shown(&after, edit.selection))
}

fn check(text: &str, edit: &Edit) {
    let mut at = 0;
    for change in &edit.changes {
        let Range { from, to } = change.range;
        assert!(
            at <= from && from <= to && to <= text.len(),
            "{text:?}: {edit:?}"
        );
        assert!(
            text.is_char_boundary(from) && text.is_char_boundary(to),
            "{text:?}: {edit:?}"
        );
        at = to;
    }
    let after = edit.apply(text);
    let Range { from, to } = edit.selection;
    assert!(from <= to && to <= after.len(), "{text:?}: {edit:?}");
    assert!(
        after.is_char_boundary(from) && after.is_char_boundary(to),
        "{text:?}: {edit:?}"
    );
}

#[test]
fn applies_changes_in_order() {
    let edit = Edit {
        changes: vec![
            Change {
                range: Range::new(0, 0),
                insert: "  ".into(),
            },
            Change {
                range: Range::new(7, 8),
                insert: "x".into(),
            },
        ],
        selection: Range::caret(0),
    };
    assert_eq!(edit.apply("- milk\n- eggs"), "  - milk\nx eggs");
}

#[test]
fn enter_keeps_the_text_s_line_endings() {
    assert_eq!(
        press("- a‸\r\n- b", Key::Enter).as_deref(),
        Some("- a\r\n- ‸\r\n- b")
    );
    assert_eq!(
        press("- a\r\n- b‸", Key::Enter).as_deref(),
        Some("- a\r\n- b\r\n- ‸")
    );
    assert_eq!(
        press("- a\r- b‸", Key::Enter).as_deref(),
        Some("- a\r- b\r- ‸")
    );
}

#[test]
fn enter_after_a_lazy_line_starts_an_item() {
    assert_eq!(
        press("- a\nlazy‸", Key::Enter).as_deref(),
        Some("- a\nlazy\n- ‸")
    );
    assert_eq!(
        press("> a\nlazy‸", Key::Enter).as_deref(),
        Some("> a\nlazy\n> ‸")
    );
    assert_eq!(
        press("> - a\nlazy‸", Key::Enter).as_deref(),
        Some("> - a\nlazy\n> - ‸")
    );
}

#[test]
fn enter_after_an_item_s_later_line_starts_an_item() {
    assert_eq!(
        press("1. a\n   more‸", Key::Enter).as_deref(),
        Some("1. a\n   more\n2. ‸")
    );
    assert_eq!(
        press("- a\n\n  b‸", Key::Enter).as_deref(),
        Some("- a\n\n  b\n- ‸")
    );
}

#[test]
fn enter_numbers_an_item_tab_nested() {
    // `2.` can't start a list under `one`'s text, so the parse reads it as
    // text. It's still the item Tab made.
    assert_eq!(
        press("1. one\n   2. two‸", Key::Enter).as_deref(),
        Some("1. one\n   2. two\n   3. ‸")
    );
    assert_eq!(
        press("1. one\n   2. ‸", Key::Enter).as_deref(),
        Some("1. one\n2. ‸")
    );
    // A number in a paragraph stays prose.
    assert_eq!(press("Born in\n1984. Then‸", Key::Enter), None);
}

#[test]
fn enter_climbs_one_level_at_a_time() {
    assert_eq!(
        press("- a\n  - b\n    - ‸", Key::Enter).as_deref(),
        Some("- a\n  - b\n  - ‸")
    );
    assert_eq!(
        press("> - a\n>   - ‸", Key::Enter).as_deref(),
        Some("> - a\n> - ‸")
    );
    assert_eq!(press("> > ‸", Key::Enter).as_deref(), Some("> ‸"));
}

#[test]
fn enter_keeps_an_item_s_spacing_and_box_spacing() {
    assert_eq!(press("-   a‸", Key::Enter).as_deref(), Some("-   a\n-   ‸"));
    assert_eq!(
        press("- [x]  a‸", Key::Enter).as_deref(),
        Some("- [x]  a\n- [ ]  ‸")
    );
    assert_eq!(press("10. a‸", Key::Enter).as_deref(), Some("10. a\n11. ‸"));
    assert_eq!(press("07) a‸", Key::Enter).as_deref(), Some("07) a\n08) ‸"));
}

#[test]
fn enter_continues_an_item_on_a_parent_s_line() {
    assert_eq!(press("- - a‸", Key::Enter).as_deref(), Some("- - a\n  - ‸"));
    assert_eq!(press("- > a‸", Key::Enter).as_deref(), Some("- > a\n  > ‸"));
    assert_eq!(
        press("[^1]: - a‸", Key::Enter).as_deref(),
        Some("[^1]: - a\n    - ‸")
    );
}

#[test]
fn enter_with_a_selection_never_ends_a_list() {
    assert_eq!(press("- ‸milk‸", Key::Enter).as_deref(), Some("- \n- ‸"));
    assert_eq!(press("> ‸quoted‸", Key::Enter).as_deref(), Some("> \n> ‸"));
    assert_eq!(press("wo‸rd‸", Key::Enter), None);
}

#[test]
fn enter_leaves_code_tables_and_blocks_alone() {
    assert_eq!(press("- a\n\n      code‸", Key::Enter), None);
    assert_eq!(press("| a |\n| - |\n| b |‸", Key::Enter), None);
    assert_eq!(press("- | a |\n  | - |\n  | b |‸", Key::Enter), None);
    assert_eq!(press("$$\nx‸\n$$", Key::Enter), None);
    assert_eq!(press("<div>\n- a‸\n</div>", Key::Enter), None);
    assert_eq!(press("> ```\n> a‸\n> ```", Key::Enter), None);
}

#[test]
fn tab_nests_under_the_item_above_s_text() {
    assert_eq!(
        press("10. a\n11. b‸", Key::Tab).as_deref(),
        Some("10. a\n    11. b‸")
    );
    assert_eq!(
        press("-   a\n- b‸", Key::Tab).as_deref(),
        Some("-   a\n    - b‸")
    );
    assert_eq!(
        press("> - a\n> - b‸", Key::Tab).as_deref(),
        Some("> - a\n>   - b‸")
    );
    assert_eq!(
        press("- a\n  - b\n- c‸\n  more", Key::Tab).as_deref(),
        Some("- a\n  - b\n  - c‸\n    more")
    );
}

#[test]
fn tab_skips_a_line_a_selection_only_reaches_the_start_of() {
    assert_eq!(
        press("- a\n‸- b\n‸- c", Key::Tab).as_deref(),
        Some("- a\n  ‸- b\n‸- c")
    );
}

#[test]
fn shift_tab_writes_tabs_again_as_spaces() {
    assert_eq!(
        press("- a\n\t- b‸", Key::ShiftTab).as_deref(),
        Some("- a\n- b‸")
    );
    assert_eq!(
        press("- a\n  - b\n\t  - c‸", Key::ShiftTab).as_deref(),
        Some("- a\n  - b\n  - c‸")
    );
}

#[test]
fn tab_and_shift_tab_leave_text_outside_lists_to_the_view() {
    assert_eq!(press("word‸", Key::ShiftTab), None);
    assert_eq!(press("> quoted‸", Key::Tab), None);
    assert_eq!(press("- a\n- b\n```\nc‸\n```", Key::Tab), None);
}

#[test]
fn backspace_takes_a_marker_in_a_quote_then_the_quote() {
    assert_eq!(press("> - ‸a", Key::Backspace).as_deref(), Some("> ‸a"));
    assert_eq!(press("> ‸a", Key::Backspace).as_deref(), Some("‸a"));
    assert_eq!(press("  - ‸a", Key::Backspace).as_deref(), Some("  ‸a"));
    assert_eq!(press(">‸a", Key::Backspace).as_deref(), Some("‸a"));
    assert_eq!(press("- a\n  ‸b", Key::Backspace), None);
}

#[test]
fn toggle_finds_the_box_on_the_line() {
    let toggle = |text: &str| {
        let (plain, selection) = marked(text);
        toggle_task(&plain, selection.from).map(|edit| {
            check(&plain, &edit);
            shown(&edit.apply(&plain), edit.selection)
        })
    };
    assert_eq!(toggle("‸- [ ] a").as_deref(), Some("‸- [x] a"));
    assert_eq!(
        toggle("- a\n  - [x] b‸").as_deref(),
        Some("- a\n  - [ ] b‸")
    );
    assert_eq!(toggle("> - [ ] ‸").as_deref(), Some("> - [x] ‸"));
    assert_eq!(toggle("- [ ]‸"), None);
    assert_eq!(toggle("[ ] a‸"), None);
    assert_eq!(toggle("- [ ] a\n  more‸"), None);
}
