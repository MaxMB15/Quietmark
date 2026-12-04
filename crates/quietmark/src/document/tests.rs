// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

use super::*;
use crate::{BlockRule, Change, DirectiveRule, Form, Key};

#[test]
fn a_change_is_read_into_the_look() {
    let mut document = Document::new("one", Options::note());
    document.replace(Range::new(0, 3), "**one**");
    assert_eq!(document.text(), "**one**");
    assert_eq!(document.look(), crate::look("**one**", &Options::note()));
}

#[test]
fn a_range_off_the_text_changes_nothing() {
    let mut document = Document::new("é", Options::note());
    assert_eq!(document.replace(Range::new(1, 1), "x"), Changed::default());
    assert_eq!(document.replace(Range::new(0, 9), "x"), Changed::default());
    assert_eq!(document.text(), "é");
}

/// Pieces of Markdown that read differently alone than among others, or
/// that hold blank lines a split could cut.
const SNIPPETS: &[&str] = &[
    "plain **bold** _it_ `code` and ~~gone~~",
    "# Heading",
    "Title\n===",
    "Sub\n---",
    "x\n-",
    "p\n2. two",
    "---",
    "    indented code\n\n    more",
    "- a\n- b",
    "- a\n\n- b",
    "- a\n\n  para\n\n- b",
    "1. one\n2. two",
    "3) three\n\n4) four",
    "- [ ] task\n- [x] done",
    "- a\n  - nested\n    - deeper",
    "-",
    "- [ ]",
    "- ```\n  a",
    "* item\n\n      code in item",
    "```\na\n\nb\n```",
    "```rust\nfn x() {}\n\n```",
    "~~~\n\n~~~",
    "```",
    "````\n```\n\n````",
    "```mermaid\ngraph TD\n\nA --> B\n```",
    "$$\nx\n\ny\n$$",
    "$$x$",
    "$a$ and $5 or $10",
    "$a\\\n\nb$",
    "$$",
    "<details>\n<summary>S</summary>\n\nbody\n\n</details>",
    "<details>\n\nopen",
    "<!--\n\n-->",
    "<!-- open",
    "<div>\n\nx\n\n</div>",
    "<pre>\n\n</pre>",
    "<kbd>k</kbd> and a<br>b",
    ":::note\n\ntext\n\n:::",
    "::::warn\n:::note\n\n:::\n::::",
    ":::note",
    "see :abbr[HTML]{title=\"x &amp; y\"} at 10:30 and :abbr",
    ":abbr[two\nlines] and :abbr{a b=} and \\:abbr[x]",
    "::video[Intro]{#v .wide src=x}",
    "::toc\n::toc more",
    "Before\n::video[x]\nafter",
    "- ::toc\n> :abbr[q]",
    "::toc{a=1\nb=2}",
    "| a | b |\n| - | :-: |\n| 1 | 2 |",
    "a | b\n--|--\n\nc | d",
    "text[^1] and[^n] and [^gone]",
    "[^1]: one",
    "[^n]: note\n\n    more[^1]",
    "[^n]",
    "[ref]: https://x.test",
    "see [a][ref] and [ref] and [Ref][]",
    "[Ref]: /other",
    "> [q]: /q",
    "[q] and [b][q]",
    "[Two  Words]: /w\n[STRASSE]: /s",
    "> see [two\n> WORDS] and [Straße][] and [ſtrasse]",
    "- [two words][] [^Long Note]",
    "[^long  note]: text",
    "> a\n> b",
    "> [!NOTE]\n> callout",
    "> ```\n> a",
    ">",
    "> - quoted item\n>\n> - loose",
    "a\r\nb",
    "- a\r\n- b",
    "```\r\nx\r\n\r\n```",
    "😀 *é* 👍🏽",
    "- 🙂 item",
    "![img](x.png)",
    "a  \nb\\\nc",
    "\t- tab",
    "  - two spaces",
];

const SEPARATORS: &[&str] = &["\n", "\n\n", "\n\n\n", "\r\n\r\n", "\n  \n"];

fn option_sets() -> Vec<Options> {
    let mut directives = Options::note();
    directives.blocks.push(BlockRule::directive("note"));
    directives.blocks.push(BlockRule::directive("warn"));
    directives
        .directives
        .push(DirectiveRule::new("abbr", &[Form::Text]));
    directives
        .directives
        .push(DirectiveRule::new("video", &[Form::Leaf, Form::Text]));
    directives
        .directives
        .push(DirectiveRule::new("toc", &[Form::Leaf, Form::Container]));
    let no_math = Options {
        math: false,
        ..Options::note()
    };
    vec![Options::note(), Options::message(), directives, no_math]
}

/// A small, seeded generator, so a failure repeats.
struct Rng(u64);

impl Rng {
    fn new(seed: u64) -> Self {
        Self(seed | 1)
    }

    fn next(&mut self) -> u64 {
        // xorshift64*
        let mut x = self.0;
        x ^= x >> 12;
        x ^= x << 25;
        x ^= x >> 27;
        self.0 = x;
        x.wrapping_mul(0x2545_f491_4f6c_dd1d)
    }

    fn below(&mut self, bound: usize) -> usize {
        usize::try_from(self.next() % u64::try_from(bound.max(1)).unwrap_or(1)).unwrap_or(0)
    }

    fn pick<'a, T>(&mut self, items: &'a [T]) -> &'a T {
        &items[self.below(items.len())]
    }

    fn chance(&mut self, percent: usize) -> bool {
        self.below(100) < percent
    }
}

fn env(name: &str, default: u64) -> u64 {
    std::env::var(name)
        .ok()
        .and_then(|value| value.parse().ok())
        .unwrap_or(default)
}

fn text_of(rng: &mut Rng, most: usize) -> String {
    let mut text = String::new();
    for index in 0..1 + rng.below(most) {
        if index > 0 {
            text.push_str(rng.pick::<&str>(SEPARATORS));
        }
        text.push_str(rng.pick::<&str>(SNIPPETS));
    }
    if rng.chance(20) {
        text.push_str(rng.pick::<&str>(SEPARATORS));
    }
    text
}

/// The nearest character boundary at or below `at`.
fn floor(text: &str, at: usize) -> usize {
    let mut at = at.min(text.len());
    while !text.is_char_boundary(at) {
        at -= 1;
    }
    at
}

fn assert_reads_whole(document: &Document, context: &str) {
    let text = document.source();
    let options = document.options();
    // A text the parser can't read whole reads as nothing, while its blocks
    // still read one by one. The parser in vendor/markdown reads every text
    // the tests make, so this only matters against the stock crate.
    if crate::look::unreadable(text, options) {
        return;
    }
    assert_eq!(
        document.look(),
        crate::look_marked(document.text(), document.marks(), options),
        "the blocks' look differs from the whole text's for {text:?} with {options:?}{context}"
    );
}

/// Asserts that every string the look hands out is as written, with no
/// mark's masked bytes, but for the identifiers references match on, which
/// are as the text reads.
fn assert_written(look: &Look, context: &str) {
    let mut look = look.clone();
    for link in &mut look.defines.links {
        link.id.clear();
    }
    for note in &mut look.defines.notes {
        note.id.clear();
    }
    for link in &mut look.links {
        if let crate::LinkTarget::Ref(id) = &mut link.target {
            id.clear();
        }
    }
    for marker in &mut look.markers {
        if let Some(crate::Glyph::Footnote { id, .. }) = &mut marker.glyph {
            id.clear();
        }
    }
    let shown = format!("{look:?}");
    assert!(
        !shown.contains("\\u{1}"),
        "a string holds a masked byte in {shown}{context}"
    );
}

#[test]
fn blocks_read_as_the_whole_text_does() {
    let mut rng = Rng::new(env("QUIETMARK_SEED", 0x5eed));
    let texts = env("QUIETMARK_TEXTS", 1500);
    let sets = option_sets();
    for snippet in SNIPPETS {
        for options in &sets {
            assert_reads_whole(&Document::new(snippet, options.clone()), "");
        }
    }
    for _ in 0..texts {
        let text = text_of(&mut rng, 8);
        let options = rng.pick(&sets).clone();
        assert_reads_whole(&Document::new(&text, options), "");
    }
}

#[test]
fn blocks_split_at_blank_lines() {
    let document = Document::new("a\n\n- b\n- c\n\n\n```\nd\n\ne\n```\n", Options::note());
    let ranges: Vec<&str> = document
        .blocks()
        .iter()
        .map(|block| &document.text()[block.range.from..block.range.to])
        .collect();
    assert_eq!(ranges, ["a", "- b\n- c", "```\nd\n\ne\n```"]);
    let lines: Vec<usize> = document.blocks().iter().map(|block| block.line).collect();
    assert_eq!(lines, [0, 2, 6]);
    assert!(
        Document::new("\n \n\n", Options::note())
            .blocks()
            .is_empty()
    );
}

#[test]
fn an_open_block_takes_in_the_blocks_after_it() {
    let text = "- ```\n  a\n\nb\n\nc";
    let document = Document::new(text, Options::note());
    let ranges: Vec<&str> = document
        .blocks()
        .iter()
        .map(|block| &text[block.range.from..block.range.to])
        .collect();
    assert_eq!(ranges, ["- ```\n  a\n\nb", "c"]);

    // A fence nothing closes runs to the end, blank lines and all.
    let text = "a\n\n```\nb\n\n";
    let document = Document::new(text, Options::note());
    assert_eq!(document.blocks()[1].range, Range::new(3, text.len()));
}

#[test]
fn a_footnote_is_numbered_across_blocks() {
    let mut document = Document::new("b[^b]\n\na[^a]\n\n[^a]: x\n\n[^b]: y", Options::note());
    let number = |document: &Document, block: usize| {
        document.blocks()[block]
            .look
            .markers
            .iter()
            .find_map(|marker| match &marker.glyph {
                Some(Glyph::Footnote { number, .. }) => Some(*number),
                _ => None,
            })
    };
    assert_eq!(number(&document, 0), Some(1));
    assert_eq!(number(&document, 1), Some(2));
    // A call ahead of both renumbers them, and says the block after it now
    // reads differently.
    let changed = document.replace(Range::caret(0), "a[^a]\n\n");
    assert_eq!(number(&document, 0), Some(1));
    assert_eq!(number(&document, 1), Some(2));
    assert_eq!(number(&document, 2), Some(1));
    assert_eq!(changed.reread, [1, 2]);
    assert_reads_whole(&document, "");
}

#[test]
fn a_definition_is_found_from_another_block() {
    let mut document = Document::new("see [a][r]\n\nmore", Options::note());
    assert!(document.blocks()[0].look.links.is_empty());
    let changed = document.replace(Range::new(12, 16), "[r]: /u");
    assert_eq!(document.blocks()[0].look.links.len(), 1);
    assert_eq!(
        changed,
        Changed {
            at: 1,
            removed: 1,
            added: 1,
            reread: vec![0],
        }
    );
    assert_reads_whole(&document, "");
}

#[test]
fn typing_in_a_block_reads_only_that_block() {
    let mut document = Document::new("one\n\ntwo\n\nthree", Options::note());
    let changed = document.replace(Range::caret(8), "s");
    assert_eq!(
        changed,
        Changed {
            at: 1,
            removed: 1,
            added: 1,
            reread: Vec::new(),
        }
    );
    assert_eq!(document.blocks()[2].range, Range::new(11, 16));
    assert_reads_whole(&document, "");
}

#[test]
fn an_opening_fence_takes_in_the_rest() {
    let mut document = Document::new("a\n\nb\n\nc", Options::note());
    let changed = document.replace(Range::caret(0), "```\n");
    assert_eq!(document.blocks().len(), 1);
    assert_eq!(
        changed,
        Changed {
            at: 0,
            removed: 3,
            added: 1,
            reread: Vec::new(),
        }
    );
    document.replace(Range::new(0, 4), "");
    assert_eq!(document.blocks().len(), 3);
    assert_reads_whole(&document, "");
}

#[test]
fn a_block_after_a_list_reads_as_it_does_in_the_whole_text() {
    // The line that ends a list item from the block before lets the next
    // line start a list that couldn't break into a paragraph elsewhere.
    let mut document = Document::new("- a\n\np\n2. two", Options::note());
    assert_reads_whole(&document, "");
    assert!(
        document.blocks()[1]
            .look
            .markers
            .iter()
            .any(|marker| marker.range == Range::new(2, 5))
    );
    // Without the list the same block is one paragraph, so it reads again.
    let changed = document.replace(Range::new(0, 2), "");
    assert_eq!(
        changed,
        Changed {
            at: 0,
            removed: 1,
            added: 1,
            reread: vec![1],
        }
    );
    assert_reads_whole(&document, "");
}

#[test]
fn a_list_after_an_item_a_fence_ends() {
    // Stock markdown 1.0.0 panics on this text; the copy in vendor/markdown
    // reads it, block by block as well as whole.
    let text = "# Title\n\n- ```\n1. one";
    let options = Options::note();
    assert!(!crate::look::unreadable(text, &options));
    let mut document = Document::new(text, options.clone());
    assert_eq!(document.blocks().len(), 2);
    assert_eq!(document.blocks()[0].look, crate::look("# Title", &options));
    assert_ne!(document.blocks()[1].look, Look::default());
    assert_reads_whole(&document, "");
    document.replace(Range::new(10, 11), "*");
    assert_reads_whole(&document, "");
}

#[test]
fn a_block_reads_with_the_line_break_after_it() {
    // A lazy line that could start a fence or raw HTML stays out of the
    // quote above it only where the text ends right after it, so a block
    // the text goes on past reads with its line break.
    for text in [
        ">t\n`\n",
        ">t\n`\n\nx",
        ">t\n~~\n\nx",
        ">t\n<a\n\nx",
        "> - t\n`\n\nx",
        ">t\r\n`\r\n\r\nx",
    ] {
        for options in option_sets() {
            assert_reads_whole(&Document::new(text, options), "");
        }
    }
    // Typing the lazy line reads it into the quote too.
    let mut document = Document::new(">t\n\n\nx", Options::note());
    document.replace(Range::caret(3), "`");
    assert_eq!(document.text(), ">t\n`\n\nx");
    assert_reads_whole(&document, "");
}

#[test]
fn a_fence_in_a_quote_takes_in_the_line_after_it() {
    // A fence in a quote whose last line is only a `>` reaches into the
    // blank line after it, so that line shows as code in the whole text,
    // and the block reads together with the one after.
    for text in [
        ">```\n>\n",
        ">```\n>\n\nx",
        ">```\n>a\n>\n\nx",
        ">```\n>\n>\n\n\nx",
        "> - ```\n>   a\n>\n\nx",
    ] {
        for options in option_sets() {
            assert_reads_whole(&Document::new(text, options), "");
        }
    }
    let document = Document::new(">```\n>\n\nx", Options::note());
    assert_eq!(document.blocks().len(), 1);
    // A closed fence doesn't reach past its closing line.
    let document = Document::new(">```\n>a\n>```\n>\n\nx", Options::note());
    assert_eq!(document.blocks().len(), 2);
    assert_reads_whole(&document, "");
}

#[test]
fn a_label_matches_as_the_parser_matches_it() {
    // A label's gaps collapse, so `[r ef]` matches `[ r  ef]` but not
    // `[ref]`, and the gap after a quote's line break leaves its `>` in the
    // label.
    for text in [
        "[r ef]\n\n[ref]:t",
        "[re f]\n\n[ref]: t",
        "x [r ef]\n\n[ r ef]: t",
        "x [ r ef]\n\n[ r ef]: t",
        "x [R  Ef]\n\n[ref]: t",
        "> [r\n> ef]\n\n[r> ef]: t",
        "> [r\n> ef]: t\n\n[ r> ef]",
        "- [r\n  ef]\n\n[ref]: t",
        "x[^a b]\n\n[^a b]: t",
        "x[^a]\n\n[^ a]: t",
        "[r\u{a0}ef]\n\n[r\u{a0}ef]: t",
        "[r\u{a0}ef]\n\n[r ef]: t",
    ] {
        for options in option_sets() {
            assert_reads_whole(&Document::new(text, options), "");
        }
    }
    let document = Document::new("[r ef]\n\n[ref]:t", Options::note());
    assert!(document.blocks()[0].look.links.is_empty());
    let document = Document::new("[r ef]\n\n[ r  ef]:t", Options::note());
    assert_eq!(document.blocks()[0].look.links.len(), 1);
    // A definition that comes or goes reads the block that uses it again.
    let mut document = Document::new("[r ef]\n\nx", Options::note());
    document.replace(Range::new(8, 9), "[R Ef]: t");
    assert_eq!(document.blocks()[0].look.links.len(), 1);
    assert_reads_whole(&document, "");
    document.replace(Range::new(8, 17), "x");
    assert!(document.blocks()[0].look.links.is_empty());
    assert_reads_whole(&document, "");
}

#[test]
fn indented_code_takes_in_the_indented_blank_lines_after_it() {
    // Indented code goes on over a blank line indented as far as code, and
    // over the blank lines before that one, so the whole text shows them as
    // code, and a block reads with them.
    for text in [
        "    `\n    ",
        "    `\n    \nx",
        "    `\n\n    ",
        "    a\n\n\n    \n\nx",
        "    a\n  \n\t\nx",
        "- a\n\n      `\n      ",
        "- a\n\n      b\n      \n\nx",
    ] {
        for options in option_sets() {
            assert_reads_whole(&Document::new(text, options), "");
        }
    }
    // Indenting a blank line that far reads it into the code, and taking
    // the spaces out again reads it back out.
    let mut document = Document::new("    a\n\nx", Options::note());
    document.replace(Range::caret(6), "    ");
    assert_eq!(document.text(), "    a\n    \nx");
    assert_reads_whole(&document, "");
    document.replace(Range::new(6, 10), "");
    assert_reads_whole(&document, "");
    // A blank line indented less leaves the blocks apart.
    let document = Document::new("    a\n  \nx", Options::note());
    assert_eq!(document.blocks().len(), 2);
    assert_reads_whole(&document, "");
}

#[test]
fn a_delimiter_row_can_share_the_header_line() {
    // After a header row that ends in a lone `\r`, the delimiter row is the
    // rest of that line, so the line after it is the block's no more than
    // the whole text's.
    for text in [
        "f\r|-\n",
        "f\r|-\nxyz",
        "f  \r|-\n\nx",
        "> f\r> |-\n\n> y",
        "- f\r  |-\n\nx",
        "f\r|-\r\nx",
    ] {
        for options in option_sets() {
            assert_reads_whole(&Document::new(text, options), "");
        }
    }
}

#[test]
fn an_edit_out_of_order_changes_nothing() {
    let mut document = Document::new("abc", Options::note());
    let edit = |ranges: &[(usize, usize)]| Edit {
        changes: ranges
            .iter()
            .map(|&(from, to)| Change {
                range: Range::new(from, to),
                insert: "x".into(),
            })
            .collect(),
        selection: Range::caret(0),
    };
    assert_eq!(document.apply(&edit(&[(2, 3), (0, 1)])), Changed::default());
    assert_eq!(document.apply(&edit(&[(0, 2), (1, 3)])), Changed::default());
    assert_eq!(document.apply(&edit(&[(0, 9)])), Changed::default());
    assert_eq!(document.apply(&edit(&[])), Changed::default());
    assert_eq!(document.text(), "abc");
    document.apply(&edit(&[(0, 1), (2, 3)]));
    assert_eq!(document.text(), "xbx");
}

/// Checks `changed` against what the blocks were and are.
fn assert_changed(
    old: &[BlockLook],
    new: &[BlockLook],
    changed: &Changed,
    shift: &Shift,
    context: &str,
) {
    assert_changed_with(old, new, changed, shift, &[], context);
}

/// Checks `changed` as [`assert_changed`] does, with the blocks in `also`,
/// by their index after the change, read again even where they read as
/// they did.
fn assert_changed_with(
    old: &[BlockLook],
    new: &[BlockLook],
    changed: &Changed,
    shift: &Shift,
    also: &[usize],
    context: &str,
) {
    let Changed {
        at,
        removed,
        added,
        reread,
    } = changed;
    let (at, removed, added) = (*at, *removed, *added);
    assert!(at + removed <= old.len(), "removed past the end{context}");
    assert!(at + added <= new.len(), "added past the end{context}");
    assert_eq!(old.len() - removed, new.len() - added, "{context}");
    assert!(reread.windows(2).all(|pair| pair[0] < pair[1]), "{context}");
    for &index in reread {
        assert!(
            index < at || index >= at + added,
            "{index} reread inside the added run{context}"
        );
    }
    for index in 0..at {
        let (before, after) = (&old[index], &new[index]);
        assert_eq!(before.range, after.range, "block {index} moved{context}");
        assert_eq!(before.line, after.line, "block {index} moved{context}");
        assert_eq!(
            before.look != after.look || also.contains(&index),
            reread.contains(&index),
            "block {index} reread wrong{context}"
        );
    }
    for offset in 0..old.len() - at - removed {
        let (before, after) = (&old[at + removed + offset], &new[at + added + offset]);
        let index = at + added + offset;
        assert_eq!(
            after.range,
            shift.range(before.range),
            "block {index}{context}"
        );
        assert_eq!(
            after.line + shift.lines_removed,
            before.line + shift.lines_added,
            "block {index}{context}"
        );
        assert_eq!(
            before.look != after.look || also.contains(&index),
            reread.contains(&index),
            "block {index} reread wrong{context}"
        );
    }
}

/// What edits type: single characters, line breaks, markers and whole
/// snippets.
const TYPED: &[&str] = &[
    "x",
    "a b",
    "\n",
    "\n\n",
    "\r\n",
    " ",
    "  ",
    "-",
    "- ",
    "1. ",
    "[ ] ",
    ">",
    "> ",
    "`",
    "```",
    "~~~",
    "$",
    "$$",
    "[",
    "]",
    "^",
    "[^1]",
    "[^n]",
    ":",
    "]: /u",
    "[ref]: /r",
    "|",
    "| - |",
    "<details>",
    "</details>",
    "<!--",
    "-->",
    ":::",
    ":::note",
    "::",
    "::toc",
    ":abbr[x]",
    "{#a .b}",
    "é",
    "😀",
    "\\",
    "*",
    "#",
    "=",
];

#[test]
fn edits_read_as_a_new_document_does() {
    let seed = env("QUIETMARK_SEED", 0xd0c);
    let rounds = env("QUIETMARK_ROUNDS", 60);
    let steps = env("QUIETMARK_STEPS", 40);
    let sets = option_sets();
    let keys = [Key::Enter, Key::Tab, Key::ShiftTab, Key::Backspace];
    let mut rng = Rng::new(seed);
    for round in 0..rounds {
        let options = rng.pick(&sets).clone();
        let mut text = text_of(&mut rng, 6);
        let mut document = Document::new(&text, options.clone());
        for step in 0..steps {
            let before = text.clone();
            let old = document.blocks().to_vec();
            let context = format!(
                "\nround {round} step {step}, seed {seed}, before {before:?}, options {options:?}"
            );
            let choice = rng.below(100);
            let (changed, shift) = if choice < 5 {
                // A range off the text, or off a character's boundary.
                let from = rng.below(text.len() + 4);
                let to = from + rng.below(4);
                let range = Range::new(from, to);
                let fits =
                    to <= text.len() && text.is_char_boundary(from) && text.is_char_boundary(to);
                if fits {
                    continue;
                }
                assert_eq!(
                    document.replace(range, "x"),
                    Changed::default(),
                    "{context}"
                );
                assert_eq!(document.text(), text, "{context}");
                continue;
            } else if choice < 25 {
                let from = floor(&text, rng.below(text.len() + 1));
                let to = floor(&text, from + rng.below(4));
                let selection = Range::new(from, to.max(from));
                let key = *rng.pick(&keys);
                let Some(edit) = document.key(selection, key) else {
                    continue;
                };
                if edit.changes.is_empty() {
                    assert_eq!(document.apply(&edit), Changed::default(), "{context}");
                    continue;
                }
                let first = edit.changes[0].range;
                let last = edit.changes[edit.changes.len() - 1].range;
                let mut insert = String::new();
                let mut at = first.from;
                for change in &edit.changes {
                    insert.push_str(&text[at..change.range.from]);
                    insert.push_str(&change.insert);
                    at = change.range.to;
                }
                let hull = Range::new(first.from, last.to);
                text = edit.apply(&text);
                (document.apply(&edit), shift_of(&before, hull, &insert))
            } else {
                let from = floor(&text, rng.below(text.len() + 1));
                let span = if rng.chance(60) { 0 } else { rng.below(12) };
                let to = floor(&text, from + span).max(from);
                let insert = if rng.chance(15) {
                    *rng.pick(SNIPPETS)
                } else if rng.chance(15) {
                    ""
                } else {
                    *rng.pick(TYPED)
                };
                let range = Range::new(from, to);
                text.replace_range(from..to, insert);
                (
                    document.replace(range, insert),
                    shift_of(&before, range, insert),
                )
            };
            assert_eq!(document.text(), text, "{context}");
            let fresh = Document::new(&text, options.clone());
            assert_eq!(
                document.blocks(),
                fresh.blocks(),
                "blocks differ from a new document's for {text:?}{context}"
            );
            assert_reads_whole(&document, &context);
            if !(before == text && changed == Changed::default()) {
                assert_changed(&old, document.blocks(), &changed, &shift, &context);
            }
        }
    }
}

#[test]
fn a_fence_taken_off_gives_back_the_reads_it_took() {
    let text = "a [t] b\n\n- one\n- two\n\n$x$ and $y$\n\n[t]: /u";
    let mut document = Document::new(text, Options::note());
    let before = document.blocks().to_vec();
    document.replace(Range::caret(0), "```\n");
    // Every block but the last, which may have read as open.
    assert_eq!(document.kept.texts(), 3);
    let changed = document.replace(Range::new(0, 4), "");
    assert_eq!(document.blocks(), before.as_slice());
    assert_eq!(changed.added, 4);
    assert!(document.kept.is_empty());
    assert_reads_whole(&document, "");

    // A definition that changed while the fence held it reads anew in the
    // blocks that come back.
    document.replace(Range::caret(0), "```\n");
    let at = document.text().len() - "t]: /u".len();
    document.replace(Range::new(at, at + 1), "s");
    document.replace(Range::new(0, 4), "");
    let fresh = Document::new(document.text(), Options::note());
    assert_eq!(document.blocks(), fresh.blocks());
    assert_reads_whole(&document, "");
}

#[test]
fn a_note_opened_with_a_fence_keeps_the_reads_it_holds() {
    let text = "a [t] b\n\n~~~\n\n- one\n- two\n\n$x$ and [t]\n\n[t]: /u\n\nlast";
    let mut document = Document::new(text, Options::note());
    // Every block the fence holds but the last, which may have read as open.
    assert_eq!(document.kept.texts(), 3);
    let at = text.find("~~~").expect("the note has a fence");
    document.replace(Range::new(at + 2, at + 3), "");
    assert!(document.kept.is_empty());
    let fresh = Document::new(document.text(), Options::note());
    assert_eq!(document.blocks(), fresh.blocks());
    assert_reads_whole(&document, "");

    // A fence closed further down gives back what comes after the close,
    // and keeps what it still holds.
    let text = text.replace("- two\n\n", "- two\n\npara\n\n");
    let mut document = Document::new(&text, Options::note());
    assert_eq!(document.kept.texts(), 4);
    let close = text.find("$x$").expect("the note has math");
    document.replace(Range::caret(close), "~~~\n\n");
    assert_eq!(document.kept.texts(), 2);
    let fresh = Document::new(document.text(), Options::note());
    assert_eq!(document.blocks(), fresh.blocks());
    assert_reads_whole(&document, "");

    // A fence that closes keeps nothing.
    let closed = format!("{text}\n~~~");
    assert!(Document::new(&closed, Options::note()).kept.is_empty());
}

/// What opens a block that takes in the text after it, typed at the start
/// of a line, the way a fence is opened above text that's already there.
const OPENERS: &[&str] = &[
    "```\n",
    "~~~\n",
    "```",
    "~~",
    "````rust\n",
    "$$\n",
    "<!--\n",
    "<details>\n",
    ":::note\n",
    "> ```\n",
    "- ```\n",
    "[^n]: ```\n",
    "    ",
];

/// Where each line starts.
fn line_starts(text: &str) -> Vec<usize> {
    std::iter::once(0)
        .chain(text.match_indices('\n').map(|(at, _)| at + 1))
        .filter(|&at| at <= text.len())
        .collect()
}

#[test]
fn fences_toggled_read_as_a_new_document_does() {
    let seed = env("QUIETMARK_SEED", 0xfe5ce);
    let rounds = env("QUIETMARK_ROUNDS", 60);
    let steps = env("QUIETMARK_STEPS", 40);
    let sets = option_sets();
    let mut rng = Rng::new(seed);
    for round in 0..rounds {
        let options = rng.pick(&sets).clone();
        let mut text = text_of(&mut rng, 14);
        // Where an opener went in, and how long it is.
        let mut open: Option<(usize, usize)> = None;
        // Some notes are opened with one in.
        if rng.chance(30) {
            let at = *rng.pick(&line_starts(&text));
            let opener = *rng.pick(OPENERS);
            text.insert_str(at, opener);
            open = Some((at, opener.len()));
        }
        let mut document = Document::new(&text, options.clone());
        for step in 0..steps {
            let before = text.clone();
            let old = document.blocks().to_vec();
            let context = format!(
                "\nround {round} step {step}, seed {seed}, before {before:?}, marks {:?}, options {options:?}",
                document.marks()
            );
            let old_marks = document.marks().to_vec();
            let mut marked = None;
            let (range, insert): (Range, String) = match open {
                // Most often the opener comes off again, whole or by its
                // last mark.
                Some((at, len)) if rng.chance(60) => {
                    open = None;
                    let from = if len > 1 && rng.chance(30) {
                        open = Some((at, len - 1));
                        floor(&text, at + len - 1)
                    } else {
                        at
                    };
                    (Range::new(from, at + len), String::new())
                }
                // Or the mark it lost goes back.
                Some((at, len)) if text[at..].starts_with("~~") && rng.chance(30) => {
                    open = Some((at, len + 1));
                    (Range::caret(at + len), "~".to_owned())
                }
                // Or the marks on words it holds change, which the blocks
                // that come back must read with.
                Some((at, len)) if rng.chance(15) => {
                    let held = at + len;
                    let mut marks = Vec::new();
                    let mut from = held;
                    for word in text[held..].split_ascii_whitespace() {
                        let at = from + text[from..].find(word).unwrap_or(0);
                        from = at + word.len();
                        if rng.chance(25) {
                            marks.push(pill(&format!("m{step}.{at}"), at, from));
                        }
                    }
                    marked = Some(document.set_marks(marks));
                    (Range::caret(held), String::new())
                }
                // Or a definition it holds changes, or a new one goes in,
                // which the blocks that come back must read with.
                Some((at, len)) if rng.chance(35) => {
                    let held = at + len;
                    let labels: Vec<usize> = text[held..]
                        .match_indices("]:")
                        .map(|(index, _)| held + index)
                        .filter(|&end| end > held)
                        .collect();
                    if !labels.is_empty() && rng.chance(50) {
                        let end = *rng.pick(&labels);
                        let from = floor(&text, end - 1).max(held);
                        let label = *rng.pick(&["q", "ref", "R", "zz", ""]);
                        (Range::new(from, end), label.to_owned())
                    } else {
                        let starts: Vec<usize> = line_starts(&text)
                            .into_iter()
                            .filter(|&start| start >= held)
                            .collect();
                        let to = starts.last().map_or(text.len(), |_| *rng.pick(&starts));
                        let definition = *rng.pick(&[
                            "[ref]: /r\n\n",
                            "[q]: /q\n\n",
                            "[Two words]: /w\n\n",
                            "[^n]: n\n\n",
                        ]);
                        (Range::caret(to), definition.to_owned())
                    }
                }
                None if rng.chance(60) => {
                    let at = *rng.pick(&line_starts(&text));
                    let opener = *rng.pick(OPENERS);
                    open = Some((at, opener.len()));
                    (Range::caret(at), opener.to_owned())
                }
                _ => {
                    let from = floor(&text, rng.below(text.len() + 1));
                    let span = if rng.chance(70) { 0 } else { rng.below(8) };
                    let to = floor(&text, from + span).max(from);
                    // An edit that reaches into a mark takes it whole.
                    let Range { from, to } = document.widen(Range::new(from, to));
                    let insert = if rng.chance(20) {
                        *rng.pick(SNIPPETS)
                    } else {
                        *rng.pick(TYPED)
                    };
                    // An edit that touches the opener lets it be.
                    if let Some((at, len)) = open {
                        if to < at {
                            open = Some((at + insert.len() + from - to, len));
                        } else if from <= at + len {
                            open = None;
                        }
                    }
                    (Range::new(from, to), insert.to_owned())
                }
            };
            let range = document.widen(range);
            text.replace_range(range.from..range.to, &insert);
            let set = marked.is_some();
            let changed = match marked {
                Some(changed) => changed,
                None => document.replace(range, &insert),
            };
            let shift = shift_of(&before, range, &insert);
            assert_eq!(document.text(), text, "{context}");
            let mut fresh = Document::new(&text, options.clone());
            fresh.set_marks(document.marks().to_vec());
            assert_eq!(
                document.blocks(),
                fresh.blocks(),
                "blocks differ from a new document's for {text:?}{context}"
            );
            assert_reads_whole(&document, &context);
            if set {
                assert_marks_changed(&old, &old_marks, &document, &changed, &context);
            } else if !(before == text && changed == Changed::default()) {
                assert_changed(&old, document.blocks(), &changed, &shift, &context);
            }
        }
    }
}

fn shift_of(before: &str, edit: Range, insert: &str) -> Shift {
    let lines = |text: &str| text.bytes().filter(|&byte| byte == b'\n').count();
    Shift {
        edit,
        inserted: insert.len(),
        lines_removed: lines(&before[edit.from..edit.to]),
        lines_added: lines(insert),
    }
}

/// Checks what `set_marks` gave, from blocks `old` and marks `old_marks`
/// to the document's: as [`assert_changed`] checks a change, with every
/// block a mark that came or went touches read again too. A run starts and
/// ends on blocks that start or end elsewhere, and is at 0 when empty, so
/// one answer fits however the marks read.
fn assert_marks_changed(
    old: &[BlockLook],
    old_marks: &[Mark],
    document: &Document,
    changed: &Changed,
    context: &str,
) {
    let new = document.blocks();
    let marks = document.marks();
    let came_or_went: Vec<&Mark> = (old_marks.iter())
        .filter(|mark| !marks.contains(mark))
        .chain(marks.iter().filter(|mark| !old_marks.contains(mark)))
        .collect();
    let touched: Vec<usize> = (0..new.len())
        .filter(|&index| {
            let block = new[index].range;
            (came_or_went.iter())
                .any(|mark| block.from < mark.range.to && mark.range.from < block.to)
        })
        .collect();
    let same = shift_of(document.text(), Range::caret(0), "");
    assert_changed_with(old, new, changed, &same, &touched, context);
    let (at, removed, added) = (changed.at, changed.removed, changed.added);
    let kept = |before: &BlockLook, after: &BlockLook| {
        before.range == after.range && before.line == after.line
    };
    if removed == 0 && added == 0 {
        assert_eq!(at, 0, "an empty run away from 0{context}");
    } else if removed > 0 && added > 0 {
        assert!(
            !kept(&old[at], &new[at]),
            "the run starts on a kept block{context}"
        );
        let (last_old, last_new) = (&old[at + removed - 1], &new[at + added - 1]);
        assert!(
            !kept(last_old, last_new),
            "the run ends on a kept block{context}"
        );
    }
}

/// Texts the key sweep runs over, on top of random ones.
const KEY_TEXTS: &[&str] = &[
    "- a\n\n- b\n\n  c\n\n- d",
    "1. one\n\n2. two\n\n10. ten",
    "- [ ] a\n- [x] b\n\n- [ ] c",
    "> a\n>\n> - b\n\nc",
    "[^n]: - a\n\n    - b",
    "- a\n  - b\n\n    c\n\nd",
    "- ```\n  a\n\nb\n\n- c",
    "$$\n- a\n\n- b\n$$\n\n- c",
    "$$x$\n\n- a\n\n- b",
    "- a\r\n\r\n- b\r\n  - c",
    "% - 😀\n\n- é\n\n\t- tab",
    "a\n- \n\n- b\n  -\n\n2. x",
    "Title\n-\n\n- a",
    "<details>\n\n- a\n\n- b\n\n</details>",
    "- a\n\n\n- b\n\n   \n- c",
    "- a\n\np\n2. two\n\n3. three",
    "1. a\n\nx\n-\n\n- b\n\n* c\n\n  more",
    "[^n]: a\n\nq\n3. three\n\n- [ ] t",
];

#[test]
fn keys_do_what_they_do_in_the_whole_text() {
    let mut rng = Rng::new(env("QUIETMARK_SEED", 0x6e7));
    let random = env("QUIETMARK_KEY_TEXTS", 30);
    let mut texts: Vec<String> = KEY_TEXTS.iter().map(|&text| text.to_owned()).collect();
    for _ in 0..random {
        texts.push(text_of(&mut rng, 4));
    }
    let sets = [
        Options::note(),
        Options {
            math: false,
            ..Options::note()
        },
    ];
    let keys = [Key::Enter, Key::Tab, Key::ShiftTab, Key::Backspace];
    for text in &texts {
        if crate::edit::unreadable(text) {
            continue;
        }
        for options in &sets {
            let document = Document::new(text, options.clone());
            for from in 0..=text.len() + 1 {
                assert_eq!(
                    document.toggle_task(from),
                    crate::toggle_task(text, from),
                    "toggle at {from} in {text:?} with {options:?}"
                );
                for width in 0..=3 {
                    let selection = Range::new(from, from + width);
                    for key in keys {
                        assert_eq!(
                            document.key(selection, key),
                            crate::key(text, selection, key),
                            "{key:?} at {selection:?} in {text:?} with {options:?}"
                        );
                    }
                }
            }
        }
    }
}

fn pill(id: &str, from: usize, to: usize) -> Mark {
    Mark {
        id: id.to_owned(),
        range: Range::new(from, to),
        kind: "pill".to_owned(),
    }
}

#[test]
fn an_inserted_mark_reads_as_neutral_text() {
    let mut document = Document::new("Ask  now", Options::note());
    document.insert_mark(Range::caret(4), "f", "file", "*x*");
    assert_eq!(document.text(), "Ask *x* now");
    assert_eq!(document.marks(), [pill_of("f", 4, 7, "file")]);
    assert!(document.look().spans.is_empty());
    // Over a selection that reaches into another mark, it takes that one.
    document.insert_mark(Range::new(1, 5), "g", "user", "@g");
    assert_eq!(document.text(), "A@g now");
    assert_eq!(document.marks(), [pill_of("g", 1, 3, "user")]);
    assert_eq!(
        document.insert_mark(Range::caret(9), "h", "user", "@h"),
        Changed::default()
    );
}

#[test]
fn a_fence_gives_back_a_read_only_of_the_text_as_it_reads_now() {
    // The fence keeps the paragraph's read with `*b*` as emphasis. Made a
    // mark while the fence holds it, `*b*` is the same text but reads as
    // neutral, so the read can't come back.
    let text = "a\n\nsee *b* here\n\nend";
    let mut document = Document::new(text, Options::note());
    document.replace(Range::caret(0), "```\n");
    let at = document.text().find("*b*").expect("the text holds it");
    document.insert_mark(Range::new(at, at + 3), "m", "pill", "*b*");
    assert_eq!(document.text(), format!("```\n{text}"));
    document.replace(Range::new(0, 4), "");
    let mut fresh = Document::new(document.text(), Options::note());
    fresh.set_marks(document.marks().to_vec());
    assert_eq!(document.blocks(), fresh.blocks());
    assert!(document.look().spans.is_empty());
    assert_reads_whole(&document, "");
}

#[test]
fn a_fence_gives_back_a_read_only_with_the_marks_as_they_are() {
    // The fence keeps the directive's read with `@x` masked. While the
    // fence holds it, the mark goes, or another as long takes its place,
    // and either way the read can't come back.
    let options = option_sets()[2].clone();
    let text = "a\n\nsee :abbr[@x] here\n\nend";
    let at = text.find("@x").expect("the text holds it") + 4;
    for swap in [false, true] {
        let mut document = Document::new(text, options.clone());
        document.set_marks(vec![pill("x", at - 4, at - 2)]);
        document.replace(Range::caret(0), "```\n");
        if swap {
            document.insert_mark(Range::new(at, at + 2), "y", "pill", "@y");
        } else {
            document.set_marks(Vec::new());
        }
        document.replace(Range::new(0, 4), "");
        let mut fresh = Document::new(document.text(), options.clone());
        fresh.set_marks(document.marks().to_vec());
        assert_eq!(document.blocks(), fresh.blocks(), "swapped: {swap}");
        assert_reads_whole(&document, "");
        assert_written(&document.look(), "");
    }
}

fn pill_of(id: &str, from: usize, to: usize, kind: &str) -> Mark {
    Mark {
        kind: kind.to_owned(),
        ..pill(id, from, to)
    }
}

#[test]
fn an_edit_keeps_the_marks_between_its_changes() {
    let mut document = Document::new("- a @x\n- b @y", Options::note());
    document.set_marks(vec![pill("x", 4, 6), pill("y", 11, 13)]);
    let indent = |at: usize| Change {
        range: Range::caret(at),
        insert: "  ".to_owned(),
    };
    document.apply(&Edit {
        changes: vec![indent(0), indent(7)],
        selection: Range::caret(0),
    });
    assert_eq!(document.text(), "  - a @x\n  - b @y");
    assert_eq!(document.marks(), [pill("x", 6, 8), pill("y", 15, 17)]);
}

#[test]
fn each_change_of_an_edit_takes_the_marks_it_reaches_into() {
    let mut document = Document::new("a @xy b @z c", Options::note());
    document.set_marks(vec![pill("x", 2, 5), pill("z", 8, 10)]);
    let change = |from: usize, to: usize, insert: &str| Change {
        range: Range::new(from, to),
        insert: insert.to_owned(),
    };
    document.apply(&Edit {
        changes: vec![change(3, 3, "1"), change(4, 4, "2"), change(12, 12, "!")],
        selection: Range::caret(0),
    });
    assert_eq!(document.text(), "a 12 b @z c!");
    assert_eq!(document.marks(), [pill("z", 7, 9)]);
}

/// What `insert_mark` puts in the text in the sweep.
const MARKED: &[&str] = &["@a", "*b*", "[c", "#", ":abbr[x]", "x\ny", "😀", "- "];

#[test]
fn marks_hold_through_edits() {
    let seed = env("QUIETMARK_SEED", 0x3a7c);
    let rounds = env("QUIETMARK_ROUNDS", 60);
    let steps = env("QUIETMARK_STEPS", 40);
    let sets = option_sets();
    let keys = [
        Key::Enter,
        Key::Tab,
        Key::ShiftTab,
        Key::Backspace,
        Key::Delete,
        Key::Left,
        Key::Right,
    ];
    let mut rng = Rng::new(seed);
    for round in 0..rounds {
        let options = rng.pick(&sets).clone();
        let text = text_of(&mut rng, 5);
        let mut document = Document::new(&text, options.clone());
        let mut made = 0;
        let mut marks = Vec::new();
        for _ in 0..1 + rng.below(4) {
            let from = floor(&text, rng.below(text.len() + 1));
            let to = floor(&text, from + 1 + rng.below(8));
            made += 1;
            marks.push(pill(&format!("m{made}"), from, to));
        }
        document.set_marks(marks);
        // What each mark holds, which only its going can change.
        let mut held: HashMap<String, String> = document
            .marks()
            .iter()
            .map(|mark| {
                (
                    mark.id.clone(),
                    text[mark.range.from..mark.range.to].to_owned(),
                )
            })
            .collect();
        for step in 0..steps {
            let before = document.text().to_owned();
            let old = document.blocks().to_vec();
            let context = format!(
                "\nround {round} step {step}, seed {seed}, before {before:?}, marks {:?}, options {options:?}",
                document.marks()
            );
            let from = floor(&before, rng.below(before.len() + 1));
            let to = floor(&before, from + rng.below(6)).max(from);
            let selection = document.snap(Range::new(from, to));
            let choice = rng.below(100);
            let (changed, shift) = if choice < 30 {
                let key = *rng.pick(&keys);
                let Some(edit) = document.key(selection, key) else {
                    continue;
                };
                let widened = edit
                    .changes
                    .iter()
                    .all(|change| document.widen(change.range) == change.range);
                let changed = document.apply(&edit);
                if !widened || edit.changes.is_empty() {
                    continue;
                }
                let first = edit.changes[0].range;
                let last = edit.changes[edit.changes.len() - 1].range;
                let mut insert = String::new();
                let mut at = first.from;
                for change in &edit.changes {
                    insert.push_str(&before[at..change.range.from]);
                    insert.push_str(&change.insert);
                    at = change.range.to;
                }
                (
                    changed,
                    shift_of(&before, Range::new(first.from, last.to), &insert),
                )
            } else if choice < 45 {
                let inserted = *rng.pick(MARKED);
                made += 1;
                let id = format!("m{made}");
                held.insert(id.clone(), inserted.to_owned());
                let range = document.widen(selection);
                (
                    document.insert_mark(selection, &id, "pill", inserted),
                    shift_of(&before, range, inserted),
                )
            } else {
                let insert = if rng.chance(15) {
                    *rng.pick(SNIPPETS)
                } else if rng.chance(15) {
                    ""
                } else {
                    *rng.pick(TYPED)
                };
                // Unsnapped, so a change can reach into a mark.
                let range = Range::new(from, to);
                let widened = document.widen(range);
                if widened.is_empty() && insert.is_empty() {
                    continue;
                }
                (
                    document.replace(range, insert),
                    shift_of(&before, widened, insert),
                )
            };
            let text = document.text();
            let mut end = 0;
            for mark in document.marks() {
                assert!(
                    mark.range.from >= end && mark.range.from < mark.range.to,
                    "marks out of order or empty: {:?}{context}",
                    document.marks()
                );
                end = mark.range.to;
                assert_eq!(
                    &text[mark.range.from..mark.range.to],
                    held[&mark.id],
                    "mark {} holds other text in {text:?}{context}",
                    mark.id
                );
            }
            let mut fresh = Document::new(text, options.clone());
            fresh.set_marks(document.marks().to_vec());
            assert_eq!(
                document.blocks(),
                fresh.blocks(),
                "blocks differ from a new document's for {text:?}{context}"
            );
            assert_reads_whole(&document, &context);
            assert_written(&document.look(), &context);
            if !(before == text && changed == Changed::default()) {
                assert_changed(&old, document.blocks(), &changed, &shift, &context);
            }
        }
    }
}

/// Marks set on `text` in turn: the blocks around what each set changes
/// read again, and none further off.
#[test]
fn setting_marks_reads_only_around_what_they_change() {
    let text = "a\n\nb *x* c\n\nd\n\ne *y* f\n\ng";
    let options = Options::note();
    let mut document = Document::new(text, options.clone());
    let x = text.find("*x*").unwrap();
    let y = text.find("*y*").unwrap();
    for marks in [
        vec![pill("x", x, x + 3)],
        vec![pill("x", x, x + 3), pill("y", y, y + 3)],
        vec![pill("y", y, y + 3)],
        vec![pill("y", y, y + 3)],
        Vec::new(),
    ] {
        let (old, old_marks) = (document.blocks().to_vec(), document.marks().to_vec());
        let changed = document.set_marks(marks);
        let context = format!(", marks {:?}", document.marks());
        assert_marks_changed(&old, &old_marks, &document, &changed, &context);
        let last = document.blocks().len() - 1;
        let touched = |index: usize| {
            changed.reread.contains(&index)
                || (changed.at..changed.at + changed.added).contains(&index)
        };
        assert!(!touched(0) && !touched(last), "{changed:?}{context}");
        let fresh = Document::with_marks(text, options.clone(), document.marks().to_vec());
        assert_eq!(document.blocks(), fresh.blocks(), "{context}");
        assert_reads_whole(&document, &context);
    }
}

/// A mark over plain words reads as the words did, but a view draws it, so
/// setting marks names each block a mark came or went on, one or many, far
/// apart or side by side, and no other.
#[test]
fn setting_marks_names_each_block_a_mark_came_or_went_on() {
    let text = (0..40)
        .map(|n| format!("p{n} word"))
        .collect::<Vec<_>>()
        .join("\n\n");
    let word = |n: usize| {
        let at = text.find(&format!("p{n} word")).unwrap() + format!("p{n} ").len();
        pill(&format!("m{n}"), at, at + "word".len())
    };
    let mut document = Document::new(&text, Options::note());
    let mut set = |marks: Vec<Mark>| {
        let (old, old_marks) = (document.blocks().to_vec(), document.marks().to_vec());
        let changed = document.set_marks(marks);
        let context = format!(", marks {old_marks:?} then {:?}", document.marks());
        assert_marks_changed(&old, &old_marks, &document, &changed, &context);
        assert_eq!(
            (changed.at, changed.removed, changed.added),
            (0, 0, 0),
            "{context}"
        );
        changed.reread
    };
    // One block, then two far apart, each way.
    assert_eq!(set(vec![word(7)]), [7]);
    assert_eq!(set(Vec::new()), [7]);
    assert_eq!(set(vec![word(0), word(20)]), [0, 20]);
    assert_eq!(set(Vec::new()), [0, 20]);
    assert_eq!(set(vec![word(0)]), [0]);
    assert_eq!(set(vec![word(0), word(20)]), [20]);
    // One goes and one comes at once.
    assert_eq!(set(vec![word(20), word(30)]), [0, 30]);
    // Blocks side by side, which read again together.
    assert_eq!(set(vec![word(3), word(4), word(20), word(30)]), [3, 4]);
    assert_eq!(set(vec![word(4), word(20), word(30)]), [3]);
    // The same marks again change nothing.
    assert_eq!(set(vec![word(4), word(20), word(30)]), Vec::<usize>::new());
    // A mark that keeps its range but not its id or kind came anew.
    let renamed = Mark {
        id: "other".into(),
        ..word(20)
    };
    assert_eq!(set(vec![word(4), renamed.clone(), word(30)]), [20]);
    let kind = Mark {
        kind: "file".into(),
        ..word(30)
    };
    assert_eq!(set(vec![word(4), renamed, kind]), [30]);
    // A mark over a break between blocks touches both.
    let across = Range::new(word(5).range.from, word(6).range.to);
    assert_eq!(
        set(vec![pill("x", across.from, across.to)]),
        [4, 5, 6, 20, 30]
    );
}

#[test]
fn a_mark_over_a_fence_gives_back_what_it_took() {
    let text = "a\n\n```\nb\n\n- c\n\nd";
    let options = Options::note();
    let mut document = Document::new(text, options.clone());
    let fence = text.find("```").unwrap();
    let old = document.blocks().to_vec();
    let changed = document.set_marks(vec![pill("f", fence, fence + 3)]);
    assert_marks_changed(&old, &[], &document, &changed, "");
    // The opener reads as text, so `b` joins it and the rest split out.
    assert_eq!(document.blocks().len(), 4);
    let fresh = Document::with_marks(text, options.clone(), document.marks().to_vec());
    assert_eq!(document.blocks(), fresh.blocks());
    assert_reads_whole(&document, "");
    let (old, old_marks) = (document.blocks().to_vec(), document.marks().to_vec());
    let changed = document.set_marks(Vec::new());
    assert_marks_changed(&old, &old_marks, &document, &changed, "");
    assert_eq!(document.blocks(), Document::new(text, options).blocks());
}

#[test]
fn setting_marks_reads_as_a_new_document_does() {
    let seed = env("QUIETMARK_SEED", 0x5e7);
    let rounds = env("QUIETMARK_ROUNDS", 200);
    let sets = option_sets();
    let mut rng = Rng::new(seed);
    for round in 0..rounds {
        let options = rng.pick(&sets).clone();
        let text = text_of(&mut rng, 6);
        let mut document = Document::new(&text, options.clone());
        let mut made = 0;
        for step in 0..6 {
            let mut marks = Vec::new();
            if !rng.chance(15) {
                for mark in document.marks() {
                    if rng.chance(60) {
                        marks.push(mark.clone());
                    }
                }
                for _ in 0..rng.below(5) {
                    let from = floor(&text, rng.below(text.len() + 1));
                    let to = floor(&text, from + 1 + rng.below(8));
                    made += 1;
                    marks.push(pill(&format!("m{made}"), from, to));
                }
            }
            let (old, old_marks) = (document.blocks().to_vec(), document.marks().to_vec());
            let context = format!(
                "\nround {round} step {step}, seed {seed}, text {text:?}, marks {old_marks:?} then {marks:?}, options {options:?}"
            );
            let changed = document.set_marks(marks.clone());
            let fresh = Document::with_marks(&text, options.clone(), marks);
            assert_eq!(document.marks(), fresh.marks(), "{context}");
            assert_eq!(document.blocks(), fresh.blocks(), "{context}");
            assert_reads_whole(&document, &context);
            assert_reads_whole(&fresh, &context);
            assert_written(&document.look(), &context);
            assert_marks_changed(&old, &old_marks, &document, &changed, &context);
        }
    }
}

#[test]
fn a_look_hands_out_marks_as_written() {
    let text = ":abbr[a @p b]{#@p .x .@p k@p=@p title=\"@p q\"}\n\n::video[@p]{src=@p}\n\n\
                :::toc{.k}\n@p body\n:::\n\n$$\n@p\n$$\n\nA $@p$ formula.\n\n\
                ```@p\ncode @p\n```\n\n![@p alt](u)\n\n\
                [link @p](u) and [d @p] and[^@p]\n\n[d @p]: u\n\n[^@p]: note\n\n\
                ```mm @p\ngraph @p\n```\n\n<details>\n@p\n</details>\n";
    let marks = (text.match_indices("@p").enumerate())
        .map(|(n, (at, _))| pill(&format!("m{n}"), at, at + 2))
        .collect();
    let mut options = option_sets()[2].clone();
    options.blocks.push(BlockRule::fence("mm"));
    let mut document = Document::new(text, options);
    document.set_marks(marks);
    let look = document.look();
    assert_written(&look, "");
    assert_reads_whole(&document, "");
    let mut directives = Vec::new();
    let mut sources = Vec::new();
    for marker in &look.markers {
        match &marker.glyph {
            Some(Glyph::Directive(directive)) => directives.push(directive.clone()),
            Some(Glyph::Formula { source }) => sources.push(source.clone()),
            Some(Glyph::Block(block)) => {
                sources.push(block.source.clone());
                match &block.kind {
                    BlockKind::Directive(directive) => directives.push(directive.clone()),
                    BlockKind::Image { alt, .. } => sources.push(alt.clone()),
                    _ => {}
                }
            }
            _ => {}
        }
    }
    let [abbr, video, toc] = directives.as_slice() else {
        panic!("three directives read: {directives:?}");
    };
    let label = abbr.label.as_ref().map(|label| label.text.as_str());
    assert_eq!(label, Some("a @p b"));
    assert_eq!(abbr.attributes.id.as_deref(), Some("@p"));
    assert_eq!(abbr.attributes.classes, ["x", "@p"]);
    let pairs =
        [("k@p", "@p"), ("title", "@p q")].map(|(key, value)| (key.to_owned(), value.to_owned()));
    assert_eq!(abbr.attributes.pairs, pairs);
    assert_eq!(abbr.raw_attributes, "{#@p .x .@p k@p=@p title=\"@p q\"}");
    let label = video.label.as_ref().map(|label| label.text.as_str());
    assert_eq!(label, Some("@p"));
    assert_eq!(
        video.attributes.pairs,
        [("src".to_owned(), "@p".to_owned())]
    );
    assert_eq!(video.raw_attributes, "{src=@p}");
    assert_eq!(toc.raw_attributes, "{.k}");
    assert_eq!(
        sources,
        [
            "@p",
            "@p body",
            "@p",
            "@p",
            "![@p alt](u)",
            "@p alt",
            "graph @p",
            "<details>\n@p\n</details>"
        ]
    );
    let langs: Vec<&str> = look.code.iter().map(|code| code.lang.as_str()).collect();
    assert_eq!(langs, ["@p", "mm"]);
    let infos: Vec<&str> = (look.markers.iter())
        .filter_map(|marker| match &marker.glyph {
            Some(Glyph::Block(crate::Block {
                kind: BlockKind::Fence { info },
                ..
            })) => Some(info.as_str()),
            _ => None,
        })
        .collect();
    assert_eq!(infos, ["mm @p"]);
    let defined = &look.defines;
    assert_eq!(defined.links[0].label, "d @p");
    assert_eq!(defined.notes[0].label, "@p");
    // The identifiers stay as the text reads, since references match on
    // them across blocks.
    assert_eq!(defined.links[0].id, "d \u{1}\u{1}");
}
