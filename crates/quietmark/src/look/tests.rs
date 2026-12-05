// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

use super::dollars;
use crate::{
    Align, BlockKind, BlockRule, CodeLine, Definitions, Fence, FenceCode, Glyph, Key, LineLook,
    LinkDefinition, LinkTarget, Look, Marker, NoteDefinition, Options, Range, SpanStyle, key, look,
    look_with, toggle_task, view,
};

/// Where `needle` first starts in `text`.
fn at(text: &str, needle: &str) -> usize {
    text.find(needle)
        .unwrap_or_else(|| panic!("{needle:?} is in {text:?}"))
}

/// Each span as its style and the text it covers.
fn spans<'t>(text: &'t str, look: &Look) -> Vec<(SpanStyle, &'t str)> {
    look.spans
        .iter()
        .map(|span| (span.style.clone(), &text[span.range.from..span.range.to]))
        .collect()
}

fn line(look: &Look, line: usize) -> LineLook {
    look.lines
        .iter()
        .find(|each| each.line == line)
        .cloned()
        .unwrap_or_else(|| LineLook {
            line,
            ..LineLook::default()
        })
}

fn glyphs(look: &Look) -> Vec<&Glyph> {
    look.markers
        .iter()
        .filter_map(|marker| marker.glyph.as_ref())
        .collect()
}

#[test]
fn styles_inline_spans() {
    let text = "**bold** and *em* ~~gone~~ `code` [a](https://a.test) <!-- note -->";
    let look = look(text, &Options::note());
    assert_eq!(
        spans(text, &look),
        vec![
            (SpanStyle::Strong, "bold"),
            (SpanStyle::Emphasis, "em"),
            (SpanStyle::Strike, "gone"),
            (SpanStyle::Code, "code"),
            (SpanStyle::Link, "a"),
            (SpanStyle::Comment, "<!-- note -->"),
        ]
    );
    // The `**` on each side hide while the selection is off the bold.
    let bold = Range::new(0, 8);
    assert_eq!(look.markers[0].range, Range::new(0, 2));
    assert_eq!(look.markers[0].reveal, Some(bold));
    assert_eq!(look.markers[1].range, Range::new(6, 8));
    assert_eq!(look.markers[1].reveal, Some(bold));
}

#[test]
fn nests_spans_and_sorts_outer_first() {
    let text = "***both*** and <kbd>Ctrl</kbd>";
    let look = look(text, &Options::note());
    let styles = spans(text, &look);
    assert_eq!(styles.len(), 3);
    assert_eq!(styles[0], (SpanStyle::Emphasis, "**both**"));
    assert_eq!(styles[1], (SpanStyle::Strong, "both"));
    assert_eq!(styles[2], (SpanStyle::Tag { name: "kbd".into() }, "Ctrl"));
}

#[test]
fn ticks_a_done_task_and_strikes_its_words() {
    let text = "- [x] shipped it\n- [ ] still open\n";
    let look = look(text, &Options::note());
    assert!(line(&look, 0).task_done);
    assert!(!line(&look, 1).task_done);
    assert_eq!(spans(text, &look), vec![(SpanStyle::Done, "shipped it")]);
    assert_eq!(
        glyphs(&look),
        vec![
            &Glyph::TaskBox { checked: true },
            &Glyph::TaskBox { checked: false }
        ]
    );
}

#[test]
fn draws_a_task_box_wherever_its_item_starts() {
    // The box is read from the item's own mark, so a task in a quote or one
    // nested on its parent's line draws as a rendered reply shows it.
    let text = "> - [x] quoted\n- - [ ] nested\n";
    let look = look(text, &Options::note());
    let boxes: Vec<&Marker> = look
        .markers
        .iter()
        .filter(|marker| matches!(marker.glyph, Some(Glyph::TaskBox { .. })))
        .collect();
    assert_eq!(boxes.len(), 2);
    assert_eq!(boxes[0].range.from, at(text, "[x]"));
    assert_eq!(boxes[0].reveal, Some(Range::new(2, at(text, "[x]") + 3)));
    assert_eq!(boxes[1].range.from, at(text, "[ ]"));
    assert!(line(&look, 0).task_done);
}

#[test]
fn styles_block_lines() {
    let text = "# Title\n\n> quoted\n> > deeper\n\n---\n\n> [!TIP]\n> hi\n\nSub\n===\n";
    let look = look(text, &Options::note());
    assert_eq!(line(&look, 0).heading, Some(1));
    assert_eq!(line(&look, 2).quote, 1);
    assert_eq!(line(&look, 3).quote, 2);
    assert!(line(&look, 5).rule);
    assert_eq!(line(&look, 7).callout.as_deref(), Some("tip"));
    assert_eq!(line(&look, 8).callout.as_deref(), Some("tip"));
    assert_eq!(line(&look, 10).heading, Some(1));
    assert_eq!(line(&look, 11).heading, None);
    // One entry for each styled line, in order, and none for the rest.
    let numbers: Vec<usize> = look.lines.iter().map(|each| each.line).collect();
    assert_eq!(numbers, vec![0, 2, 3, 5, 7, 8, 10]);
}

#[test]
fn marks_a_fence_and_its_code() {
    let text = "```rust\nfn main() {}\n```\n\n    indented\n";
    let look = look(text, &Options::note());
    assert_eq!(look.fences, vec![Fence { first: 0, last: 1 }]);
    assert_eq!(
        look.code,
        vec![FenceCode {
            lang: "rust".into(),
            range: Range::new(at(text, "fn"), at(text, "}") + 1),
        }]
    );
    let code = |number: usize| line(&look, number).code;
    let fence = |first, last, fence| Some(CodeLine { first, last, fence });
    assert_eq!(code(0), fence(true, false, true));
    assert_eq!(code(1), fence(false, false, false));
    assert_eq!(code(2), fence(false, true, true));
    // Indented code is code, but has no fence lines of its own.
    assert_eq!(code(4), fence(true, true, false));
    // The fence's own lines fold away while the selection is off it.
    let folds: Vec<usize> = look
        .markers
        .iter()
        .filter_map(|marker| marker.fold)
        .collect();
    assert_eq!(folds, vec![0, 2]);
}

#[test]
fn leaves_code_in_a_list_to_its_lines() {
    let text = "- ```rust\n  x\n  ```\n";
    let look = look(text, &Options::note());
    assert!(look.code.is_empty());
    assert_eq!(look.fences, vec![Fence { first: 0, last: 1 }]);
    assert!(look.markers.iter().all(|marker| marker.fold.is_none()));
}

#[test]
fn keeps_an_open_fence_open() {
    let text = "```\nstill typing";
    let look = look(text, &Options::note());
    assert_eq!(look.fences, vec![Fence { first: 0, last: 1 }]);
    assert_eq!(line(&look, 1).code.map(|code| code.fence), Some(false));
}

#[test]
fn draws_a_registered_fence_by_its_words() {
    let text = "```html visual wide\n<p>hi</p>\n```\n";
    let mut options = Options::note();
    options.blocks = vec![BlockRule::fence("html visual")];
    let drawn = look(text, &options);
    let Some(Glyph::Block(block)) = glyphs(&drawn).into_iter().next() else {
        panic!("the fence draws");
    };
    assert_eq!(
        block.kind,
        BlockKind::Fence {
            info: "html visual wide".into()
        }
    );
    assert_eq!(block.source, "<p>hi</p>");
    assert_eq!(
        (block.first, block.last, block.caret),
        (0, 2, at(text, "<p>"))
    );
    // `html` alone isn't the words registered, and `html visuals` isn't
    // either, since words match whole.
    for other in ["```html\n<p>hi</p>\n```\n", "```html visuals\nx\n```\n"] {
        assert!(glyphs(&look(other, &options)).is_empty(), "{other:?}");
    }
}

#[test]
fn lays_out_a_table() {
    let text = "| a | b |\n|:--|--:|\n| 1 |   |\n";
    let look = look(text, &Options::note());
    let [table] = look.tables.as_slice() else {
        panic!("one table");
    };
    assert_eq!(table.range, Range::new(0, text.len() - 1));
    assert_eq!(table.align, vec![Align::Left, Align::Right]);
    assert_eq!(table.delimiter, Range::new(10, 19));
    let cells: Vec<Vec<&str>> = table
        .rows
        .iter()
        .map(|row| {
            row.cells
                .iter()
                .map(|cell| &text[cell.from..cell.to])
                .collect()
        })
        .collect();
    assert_eq!(cells, vec![vec!["a", "b"], vec!["1", ""]]);
    // An empty cell sits after the space past its `|`.
    assert_eq!(table.rows[1].cells[1], Range::caret(at(text, "|   |") + 2));
    for each in 0..3 {
        assert!(line(&look, each).table);
    }
    // Three borders on each row, and the delimiter row folds.
    let borders = look
        .markers
        .iter()
        .filter(|marker| marker.glyph == Some(Glyph::CellBorder))
        .count();
    assert_eq!(borders, 6);
    let delimiter = look
        .markers
        .iter()
        .find(|marker| marker.range == table.delimiter)
        .expect("the delimiter row is a marker");
    assert_eq!(delimiter.fold, Some(1));
    assert_eq!(delimiter.reveal, Some(table.range));
}

#[test]
fn finds_a_delimiter_row_after_a_lone_carriage_return() {
    // The parser ends a line at a lone `\r`, where a line here goes on to
    // the next `\n`, so the delimiter row shares the header's line, and the
    // line after it stays as it is.
    let text = "f\r|-\nxyz";
    let look = look(text, &Options::note());
    let [table] = look.tables.as_slice() else {
        panic!("one table");
    };
    assert_eq!(table.delimiter, Range::new(2, 4));
    let delimiter = look
        .markers
        .iter()
        .find(|marker| marker.range == table.delimiter)
        .expect("the delimiter row is a marker");
    assert_eq!(delimiter.fold, None);
    assert!(look.markers.iter().all(|marker| marker.range.from < 5));
    // In a quote the marks before the row stay.
    let quoted = super::look("> f\r> |-\n", &Options::note());
    assert_eq!(quoted.tables[0].delimiter, Range::new(6, 8));
}

#[test]
fn keeps_an_escaped_pipe_in_its_cell() {
    let text = "| a \\| b | c \\|\n|---|---|\n";
    let look = look(text, &Options::note());
    let cells: Vec<&str> = look.tables[0].rows[0]
        .cells
        .iter()
        .map(|cell| &text[cell.from..cell.to])
        .collect();
    assert_eq!(cells, vec!["a \\| b", "c \\|"]);
}

#[test]
fn shows_a_delimiter_row_in_a_message() {
    let text = "| a |\n|---|\n| 1 |\n";
    let look = look(text, &Options::message());
    let table = &look.tables[0];
    let delimiter = look
        .markers
        .iter()
        .find(|marker| marker.range == table.delimiter)
        .expect("the delimiter row is a marker");
    assert_eq!((delimiter.reveal, delimiter.fold), (None, None));
}

#[test]
fn finds_links_and_their_targets() {
    let text = "[a](https://a.test) and [b][Ref]\n\n[ref]: https://b.test\n[^n]: a note\n";
    let look = look(text, &Options::note());
    let links: Vec<(&str, &LinkTarget)> = look
        .links
        .iter()
        .map(|link| (&text[link.range.from..link.range.to], &link.target))
        .collect();
    assert_eq!(
        links,
        vec![
            (
                "[a](https://a.test)",
                &LinkTarget::Url("https://a.test".into())
            ),
            ("[b][Ref]", &LinkTarget::Ref("ref".into())),
        ]
    );
    assert_eq!(
        look.defines,
        Definitions {
            links: vec![LinkDefinition {
                id: "ref".into(),
                label: "ref".into(),
                url: "https://b.test".into(),
            }],
            notes: vec![NoteDefinition {
                id: "n".into(),
                label: "n".into(),
            }],
        }
    );
    // A definition always shows.
    let definition = Range::new(at(text, "[ref]"), at(text, "b.test") + 6);
    assert!(
        look.markers
            .iter()
            .any(|marker| marker.range == definition && marker.reveal.is_none())
    );
}

#[test]
fn reads_references_defined_in_other_blocks() {
    let text = "[b][ref] and a call[^n]";
    let defined = Definitions {
        links: vec![LinkDefinition {
            id: "ref".into(),
            label: "Ref".into(),
            url: "https://b.test".into(),
        }],
        notes: vec![NoteDefinition {
            id: "n".into(),
            label: "n".into(),
        }],
    };
    let alone = look(text, &Options::note());
    assert!(alone.links.is_empty());
    let read = look_with(text, &Options::note(), &defined);
    assert_eq!(read.links.len(), 1);
    assert_eq!(read.links[0].range, Range::new(0, 8));
    assert_eq!(read.links[0].target, LinkTarget::Ref("ref".into()));
    let call = Range::new(at(text, "[^n]"), text.len());
    let footnote = Glyph::Footnote {
        id: "n".into(),
        number: 1,
    };
    assert!(
        read.markers
            .iter()
            .any(|marker| marker.range == call && marker.glyph.as_ref() == Some(&footnote))
    );
    // What the other blocks define is theirs, not this text's.
    assert_eq!(read.defines, Definitions::default());
}

#[test]
fn reads_an_indented_block_as_it_would_alone() {
    // A text that starts indented is code on its own, and stays code after
    // the definitions the other blocks hold, even a footnote's.
    let text = "    code [b][ref]";
    let defined = Definitions {
        links: vec![LinkDefinition {
            id: "ref".into(),
            label: "ref".into(),
            url: "u".into(),
        }],
        notes: vec![NoteDefinition {
            id: "n".into(),
            label: "n".into(),
        }],
    };
    let read = look_with(text, &Options::note(), &defined);
    assert_eq!(read, look(text, &Options::note()));
}

#[test]
fn numbers_footnotes_by_their_first_call() {
    let text = "b[^b] a[^a] b[^b]\n\n[^a]: x[^c]\n[^b]: y\n[^c]: z\n";
    let look = look(text, &Options::note());
    let numbers: Vec<(&str, u32)> = look
        .markers
        .iter()
        .filter_map(|marker| match &marker.glyph {
            Some(Glyph::Footnote { id, number }) => Some((id.as_str(), *number)),
            _ => None,
        })
        .collect();
    assert_eq!(numbers, vec![("b", 1), ("a", 2), ("b", 1), ("c", 3)]);
}

#[test]
fn reads_only_paired_dollars_as_math() {
    let text = "costs $5 and $6, but $x$ is math";
    let look = look(text, &Options::note());
    let formulas: Vec<&Glyph> = glyphs(&look)
        .into_iter()
        .filter(|glyph| matches!(glyph, Glyph::Formula { .. }))
        .collect();
    assert_eq!(formulas, vec![&Glyph::Formula { source: "x".into() }]);
    // A dollar that isn't math comes back in what the tree holds.
    let link = "[pay](https://a.test/$5) or $6";
    let read = look_with(link, &Options::note(), &Definitions::default());
    assert_eq!(
        read.links[0].target,
        LinkTarget::Url("https://a.test/$5".into())
    );
}

#[test]
fn guards_dollars_without_moving_offsets() {
    let text = "$5 and $6, $x$ and \\$";
    let stand_in = dollars::stand_in(&[text]);
    assert_eq!(stand_in, Some(b'%'));
    let guarded = dollars::guard(text, stand_in);
    assert_eq!(guarded, "%5 and %6, $x$ and \\$");
    assert_eq!(dollars::restore(&guarded, stand_in), text);
    // A text that holds the first choice gets the next.
    assert_eq!(dollars::stand_in(&["50% of $5"]), Some(b','));
    // A brace means something to a directive, and \x01 masks a mark.
    assert_eq!(dollars::stand_in(&["50%, {$5}"]), Some(0x02));
    assert_eq!(dollars::stand_in(&["no dollars"]), None);
}

#[test]
fn hides_list_marks_as_options_say() {
    let text = "- one\n1. two\n";
    let note = look(text, &Options::note());
    let bullet = &note.markers[0];
    assert_eq!(bullet.range, Range::new(0, 1));
    assert_eq!(bullet.glyph, Some(Glyph::Bullet));
    assert_eq!(bullet.reveal, Some(Range::new(0, 1)));
    // An ordered list's number always shows.
    let number = note
        .markers
        .iter()
        .find(|marker| marker.range.from == at(text, "1."))
        .expect("the number is a marker");
    assert_eq!(number.reveal, None);
    // Without bullets, a dash and its spaces are one marker that shows.
    let message = look(text, &Options::message());
    assert_eq!(message.markers[0].range, Range::new(0, 2));
    assert_eq!(message.markers[0].reveal, None);
}

#[test]
fn puts_markers_in_text_order() {
    let text = "# **a** [b](c)\n\n> - [ ] *d* `e`\n\n| f | **g** |\n|---|---|\n\n$x$ and [^n]\n\n[^n]: h\n";
    let look = look(text, &Options::note());
    assert!(look.markers.len() > 10);
    for pair in look.markers.windows(2) {
        assert!(pair[0].range.from <= pair[1].range.from, "{pair:?}");
    }
}

/// A look whose every range is in the text and on character boundaries,
/// which a view slices by, and whose lists keep their order.
fn check(text: &str, look: &Look) {
    let fits = |range: Range| {
        assert!(
            range.from <= range.to && range.to <= text.len(),
            "{range:?} in {text:?}"
        );
        assert!(
            text.is_char_boundary(range.from) && text.is_char_boundary(range.to),
            "{range:?} in {text:?}"
        );
    };
    for span in &look.spans {
        fits(span.range);
    }
    for marker in &look.markers {
        fits(marker.range);
        if let Some(reveal) = marker.reveal {
            fits(reveal);
        }
    }
    for pair in look.markers.windows(2) {
        assert!(pair[0].range.from <= pair[1].range.from);
    }
    for pair in look.lines.windows(2) {
        assert!(pair[0].line < pair[1].line);
    }
    for table in &look.tables {
        fits(table.range);
        fits(table.delimiter);
        for row in &table.rows {
            fits(row.range);
            row.cells.iter().copied().for_each(fits);
        }
    }
    for code in &look.code {
        fits(code.range);
    }
    for link in &look.links {
        fits(link.range);
    }
    let middle = (0..=text.len() / 2)
        .rev()
        .find(|&at| text.is_char_boundary(at))
        .unwrap_or(0);
    for selection in [
        Range::caret(0),
        Range::caret(middle),
        Range::new(middle, text.len()),
        Range::caret(text.len()),
    ] {
        view(text, look, selection);
    }
}

fn every_options() -> Vec<Options> {
    let mut none = Options::message();
    none.math = false;
    none.blocks.clear();
    let mut directives = Options::note();
    directives.blocks.push(BlockRule::directive("note"));
    directives.blocks.push(BlockRule::directive("tip"));
    directives.directives.push(crate::DirectiveRule::new(
        "abbr",
        &[crate::Form::Text, crate::Form::Leaf],
    ));
    vec![Options::note(), Options::message(), none, directives]
}

#[test]
fn never_panics_on_odd_text() {
    let deep = 500;
    let texts: Vec<String> = [
        "",
        "\n",
        "\r\n\r\n",
        "```",
        "```rust\nfn x() {",
        "~~~\n~~",
        "$",
        "$$",
        "$$\nx",
        "$x",
        "a $ b $",
        "\\$x$",
        "$$$$",
        "$`x`$",
        "a\r\nb\r\n",
        "# h\r\n\r\n- [ ] t\r\n> q\r\n```\r\nx\r\n```\r\n| a |\r\n|---|\r\n| b |\r\n",
        "h\r\n===\r\n",
        "- [ ]\r\n- [x] done\r\n",
        "👩‍👩‍👧 **bold 🎉** `é` e\u{301}\u{301} *x\u{303}*",
        "| 🎉 | é |\n|---|---|\n| 👩‍👩‍👧 | e\u{301} |",
        "- [x] 🎉\n> [!NOTE] é\n> e\u{301}",
        "$é$ and $🎉$ and $$\né\n$$",
        "| a |\n|---|---|\n| b |",
        "|\n|-|\n",
        "a|b\n-|-\n|||||",
        "| a | b |\n| --- |",
        "|a|\n|-|\n|b\\|",
        "| a |\n|---|\n| b | c | d |\n|",
        "> | a |\n> |---|\n> | b |",
        "- | a |\n  |---|\n  | b |",
        "<details>\n<summary>x</summary>\n</details>",
        "<details>\n<summary>x</summary>",
        "<b>unclosed",
        "</b>",
        "<br",
        "<br>",
        "<!--",
        "<div>\n![x](y)\n</div>",
        "<kbd><kbd>x</kbd>",
        ":::note\n",
        ":::note\n:::",
        "::::note\n:::\n::::",
        ":::note[\n",
        ":::note{a=\"}\n",
        ":::note\ntext\n:::tip\nmore\n:::\n:::",
        "> [!NOTE",
        "> [!NOTE]",
        "> [!tldr]+ x",
        "[^",
        "[^1]:",
        "[^1]: [^1]",
        "[]: x",
        "[a]: <>",
        "![](",
        "![a](b)",
        "- [ ]",
        "- [x]",
        "1. [ ] ",
        "* [X]\t",
        "-\t[ ] x",
        "a\n-",
        "a\n=\n",
        "> a\n> ---",
        "\t- x",
        ">\tx",
        "|\ta\t|\n|-|",
        "a\0b",
        "%{}$x$ and $5",
        "\u{a0}- x\u{2028}y",
        "\\",
        "a\\",
        "*\\*",
        "`` ` ``",
        "~~~ ~~~",
    ]
    .iter()
    .map(|&text| text.to_owned())
    .chain([
        ">".repeat(deep) + " x",
        "> ".repeat(deep) + "x\n" + &">".repeat(deep) + "y",
        "- ".repeat(deep) + "x",
        "*".repeat(deep) + "x" + &"*".repeat(deep),
        "[".repeat(deep) + "x" + &"](u)".repeat(deep),
        "<b>".repeat(deep) + "x" + &"</b>".repeat(deep),
        ":::note\n".repeat(deep),
        "$".repeat(deep),
        "|".repeat(deep) + "\n" + &"|-".repeat(deep),
        // Every stand-in the guard could pick, so it has none left.
        (1u8..0x20)
            .chain([b'%', b'{', b'}', 0x7f])
            .map(char::from)
            .collect::<String>()
            + "$5 and $x$",
    ])
    .collect();
    let defined = Definitions {
        links: vec![LinkDefinition {
            id: "a".into(),
            label: "a\n b".into(),
            url: "u".into(),
        }],
        notes: vec![NoteDefinition {
            id: "1".into(),
            label: "1".into(),
        }],
    };
    for options in every_options() {
        for text in &texts {
            check(text, &look(text, &options));
            check(text, &look_with(text, &options, &defined));
        }
    }
}

/// A list item that a fence, raw HTML or formula ends, followed by a list
/// of the other kind. Stock markdown 1.0.0 panics on these, and the copy in
/// `vendor/markdown` reads the second list as a list of its own.
#[test]
fn reads_a_list_after_an_item_a_fence_ends() {
    let mut math = Options::note();
    math.math = true;
    for text in [
        "- ```\n1. one",
        "- ~~~\n\n\n1. one",
        "- <!--\n\n\n1. one",
        "1. ```\n\n\n- one",
        "- a\n  ```\n\n\n1. one",
        "- $$\n\n\n1. one",
    ] {
        assert!(!crate::look::unreadable(text, &math), "{text:?}");
        assert_ne!(look(text, &math), Look::default(), "{text:?}");
        for at in 0..=text.len() {
            for pressed in [Key::Enter, Key::Tab, Key::ShiftTab, Key::Backspace] {
                key(text, Range::caret(at), pressed);
            }
            toggle_task(text, at);
        }
    }
}

/// A table head in a quote that a lazy line ends. Stock markdown 1.0.0
/// keeps the head's last `|` in mind past it, and the next table whose head
/// starts with `|` then reads as text; the copy in `vendor/markdown` forgets
/// it.
#[test]
fn reads_a_table_after_a_head_a_lazy_line_ends() {
    let text = "> b\n| a |\n| - |\n\n| a |\n| - |";
    let look = look(text, &Options::note());
    let [table] = look.tables.as_slice() else {
        panic!("one table in {:?}", look.tables);
    };
    assert_eq!(table.range.from, at(text, "\n\n") + 2);
}

/// A label matches a definition with the same words, whatever its gaps
/// and case. Stock markdown 1.0.0 also leaves out the first gap of a label
/// that starts with a word, so `[r ef]` matched `[ref]:`.
#[test]
fn matches_a_label_word_for_word() {
    let options = Options::note();
    assert!(look("[r ef]\n\n[ref]: t", &options).links.is_empty());
    assert!(look("[ref]\n\n[r ef]: t", &options).links.is_empty());
    assert_eq!(look("[R  Ef]\n\n[ r ef ]: t", &options).links.len(), 1);
    assert_eq!(look("[r\nef]\n\n[r ef]: t", &options).links.len(), 1);
}

/// Text built at random from bits of syntax, to find the panics no list
/// of cases thought of.
#[test]
fn never_panics_on_scrambled_syntax() {
    const BITS: &[&str] = &[
        "*",
        "**",
        "_",
        "`",
        "```",
        "~~",
        "~~~",
        "$",
        "$$",
        "[",
        "]",
        "(",
        ")",
        "![",
        "<br>",
        "<b>",
        "</b>",
        "<details>",
        "</details>",
        "<!--",
        "-->",
        "|",
        "\\",
        "\n",
        "\n",
        "\r\n",
        " ",
        "  ",
        "\t",
        "> ",
        "- ",
        "1. ",
        "[ ] ",
        "[x] ",
        "# ",
        "---",
        "===",
        ":::note",
        ":::",
        "[^1]",
        "[^1]: ",
        "[!NOTE]",
        "a",
        "word",
        "é",
        "🎉",
        "e\u{301}",
        "{",
        "}",
        "%",
        "http://a.test",
        "    ",
    ];
    let mut seed: u64 = 0x5eed;
    let mut next = move || {
        seed = seed
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        usize::try_from(seed >> 33).unwrap_or(0)
    };
    let options = every_options();
    for round in 0..1500 {
        let count = next() % 40;
        let text: String = (0..count).map(|_| BITS[next() % BITS.len()]).collect();
        let each = &options[round % options.len()];
        check(&text, &look(&text, each));
    }
}

/// The directives a look draws, in text order.
fn directives(look: &Look) -> Vec<crate::Directive> {
    look.markers
        .iter()
        .filter_map(|marker| match &marker.glyph {
            Some(Glyph::Directive(directive)) => Some(directive.clone()),
            Some(Glyph::Block(block)) => match &block.kind {
                BlockKind::Directive(directive) => Some(directive.clone()),
                _ => None,
            },
            _ => None,
        })
        .collect()
}

fn drawing(forms: &[crate::Form]) -> Options {
    let mut options = Options::note();
    options
        .directives
        .push(crate::DirectiveRule::new("abbr", forms));
    options
}

#[test]
fn reads_a_text_directive_whole() {
    use crate::{Attributes, Directive, Form, Labelled};
    let text = "See :abbr[*HT*ML]{#a .b title=\"x &amp; y\"} now";
    let found = directives(&look(text, &drawing(&[Form::Text])));
    let end = at(text, " now");
    assert_eq!(
        found,
        [Directive {
            name: "abbr".into(),
            form: Form::Text,
            range: Range::new(4, end),
            label: Some(Labelled {
                text: "*HT*ML".into(),
                range: Range::new(10, 16),
            }),
            attributes: Attributes {
                id: Some("a".into()),
                classes: vec!["b".into()],
                pairs: vec![("title".into(), "x & y".into())],
            },
            raw_attributes: "{#a .b title=\"x &amp; y\"}".into(),
            body: None,
            caret: end,
        }]
    );
    // Its marker hides it whole, and the selection on it shows it.
    let marker = &look(text, &drawing(&[Form::Text])).markers[0];
    assert_eq!(marker.range, Range::new(4, end));
    assert_eq!(marker.reveal, Some(Range::new(4, end)));
}

#[test]
fn reads_a_leaf_directive_whole() {
    use crate::Form;
    let text = "para\n\n::abbr[Label]{key=v}  \n\nafter";
    let found = directives(&look(text, &drawing(&[Form::Leaf])));
    let [directive] = &found[..] else {
        panic!("one leaf directive in {found:?}");
    };
    let start = at(text, "::abbr");
    assert_eq!(directive.form, Form::Leaf);
    // Its range takes in the white space after it, as micromark's does.
    assert_eq!(directive.range, Range::new(start, at(text, "\n\nafter")));
    assert_eq!(
        directive.label.as_ref().map(|label| label.range),
        Some(Range::new(start + 7, start + 12))
    );
    assert_eq!(directive.attributes.get("key"), Some("v"));
    assert_eq!(directive.raw_attributes, "{key=v}");
    // Its caret goes to the end of its line.
    assert_eq!(directive.caret, at(text, "\n\nafter"));
}

#[test]
fn reads_a_container_directive_whole() {
    use crate::Form;
    let text = ":::abbr[Label]{.x class=\"y z\"}\nbody\n:::\n\nafter";
    let found = directives(&look(text, &drawing(&[Form::Container])));
    let [directive] = &found[..] else {
        panic!("one container directive in {found:?}");
    };
    assert_eq!(directive.range, Range::new(0, at(text, "\n\nafter")));
    assert_eq!(
        directive.label.as_ref().map(|label| label.text.as_str()),
        Some("Label")
    );
    assert_eq!(
        directive.label.as_ref().map(|label| label.range),
        Some(Range::new(8, 13))
    );
    assert_eq!(directive.attributes.classes, ["x", "y", "z"]);
    assert_eq!(
        directive.body,
        Some(Range::new(at(text, "body"), at(text, "\n:::")))
    );
    assert_eq!(directive.caret, at(text, "body"));
}

#[test]
fn a_directive_keeps_the_dollars_in_it() {
    use crate::Form;
    let text = "Costs :abbr[$5 or $6]{price=\"$5\"} now $x$";
    let found = directives(&look(text, &drawing(&[Form::Text])));
    let [directive] = &found[..] else {
        panic!("one text directive in {found:?}");
    };
    assert_eq!(
        directive.label.as_ref().map(|label| label.text.as_str()),
        Some("$5 or $6")
    );
    assert_eq!(directive.attributes.get("price"), Some("$5"));
}

#[test]
fn reads_directives_only_in_a_registered_form() {
    use crate::Form;
    let text = ":::abbr\nx\n:::\n\n::abbr\n\nSee :abbr now";
    let forms = |options: &Options| -> Vec<Form> {
        directives(&look(text, options))
            .iter()
            .map(|directive| directive.form)
            .collect()
    };
    assert_eq!(forms(&Options::note()), []);
    assert_eq!(forms(&drawing(&[Form::Text])), [Form::Text]);
    assert_eq!(forms(&drawing(&[Form::Leaf])), [Form::Leaf]);
    assert_eq!(forms(&drawing(&[Form::Container])), [Form::Container]);
    assert_eq!(
        forms(&drawing(&[Form::Container, Form::Leaf, Form::Text])),
        [Form::Container, Form::Leaf, Form::Text]
    );
}
