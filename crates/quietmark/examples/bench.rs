// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

//! Times the edits a person makes most in notes of 5, 20 and 100 KB, each
//! through a document and, to compare, by reading the whole text again;
//! then a keystroke in a 100 KB note that draws 200 directives, one in a
//! 10 KB message full of marks, and a mark added to a 100 KB note, all its
//! marks set at once and the note opened with and without them. Run it with
//! `cargo run --release --example bench`.
//!
//! Each edit is undone outside the timing, so every round starts from the
//! same text.

use std::hint::black_box;
use std::time::{Duration, Instant};

use quietmark::{
    Block, BlockKind, DirectiveRule, Document, Form, Glyph, Key, Mark, Options, Range, look,
};

/// One section of a note, repeated until the note is long enough.
const SECTION: &str = "## Week notes

Planning went well. We agreed on the **next steps** and wrote them down in
the [tracker][t], with a few open questions for later.[^q]

- [ ] Write the summary
- [x] Send the invites
- [ ] Book a room for *Thursday*
  - with a screen

1. Read the draft
2. Leave comments

> A quote someone said in the meeting,
> over two lines.

```rust
fn main() {
    println!(\"hello\");
}
```

| Name | Role |
| --- | --- |
| Ana | Lead |
| Ben | Design |

Some `inline code`, a link to <https://example.com>, and ~~old~~ text.

[t]: https://example.com/tracker
[^q]: Open questions go here.

";

/// A text directive and a leaf one, after each section until a note has
/// 200.
const DIRECTIVES: &str = "See :abbr[HTML]{title=\"HyperText\"} in a sentence.

::video[Intro]{#intro src=intro.mp4}

";

/// A paragraph of a message, repeated until it is long enough, with a mark
/// on each `@` and `/` word.
const MESSAGE_LINE: &str = "Look at @src/main.rs and @src/lib.rs, then /review the **diff**.\n\n";

const ROUNDS: usize = 200;

fn main() {
    let options = Options::note();
    println!(
        "{:<32} {:>7} {:>12} {:>12} {:>12}",
        "edit", "size", "median", "95th", "whole text"
    );
    for size in [5, 20, 100] {
        let text = note(size * 1024);
        let whole = time(ROUNDS.min(50), || {
            black_box(look(black_box(&text), &options));
        });
        let mut document = Document::new(&text, options.clone());

        // A letter typed in a paragraph halfway down.
        let paragraph = text[text.len() / 2..]
            .find("Planning went well")
            .map(|at| text.len() / 2 + at + "Planning".len())
            .expect("the note has a paragraph");
        let typed = rounds(&mut document, |document| {
            let start = Instant::now();
            document.replace(Range::caret(paragraph), "x");
            let took = start.elapsed();
            document.replace(Range::new(paragraph, paragraph + 1), "");
            took
        });
        report("type in a paragraph", size, &typed, whole);

        // Enter at the end of a task halfway down.
        let task = text[text.len() / 2..]
            .find("- [ ] Write the summary")
            .map(|at| text.len() / 2 + at + "- [ ] Write the summary".len())
            .expect("the note has a task");
        let entered = rounds(&mut document, |document| {
            let start = Instant::now();
            let edit = document
                .key(Range::caret(task), Key::Enter)
                .expect("Enter continues the list");
            document.apply(&edit);
            let took = start.elapsed();
            let added = document.text().len() - text.len();
            document.replace(Range::new(task, task + added), "");
            took
        });
        report("Enter in a list", size, &entered, whole);

        // An opening fence typed near the top takes in all the rest, and
        // its last mark taken off gives it back. It's made of tildes, since
        // the first backtick fence in the note would close a backtick one.
        let top = text.find("Planning").expect("the note has a paragraph");
        let line = top - 1;
        document.replace(Range::caret(line), "\n\n~~");
        let opened = rounds(&mut document, |document| {
            let start = Instant::now();
            document.replace(Range::caret(line + 4), "~");
            let took = start.elapsed();
            document.replace(Range::new(line + 4, line + 5), "");
            took
        });
        report("type a fence near the top", size, &opened, whole);
        let closed = rounds(&mut document, |document| {
            document.replace(Range::caret(line + 4), "~");
            let start = Instant::now();
            document.replace(Range::new(line + 4, line + 5), "");
            start.elapsed()
        });
        report("take that fence off again", size, &closed, whole);
        document.replace(Range::new(line, line + 4), "");
        assert_eq!(document.text(), text, "every edit was undone");

        // The same fence in a note that was opened with it, so no read of
        // the text it held is at hand.
        let mut held = text.clone();
        held.insert_str(line, "\n\n~~~");
        let (mut opening, mut cold): (Vec<Duration>, Vec<Duration>) = (0..ROUNDS.min(20))
            .map(|_| {
                let start = Instant::now();
                let mut document = Document::new(&held, options.clone());
                let opened = start.elapsed();
                let start = Instant::now();
                document.replace(Range::new(line + 4, line + 5), "");
                (opened, start.elapsed())
            })
            .unzip();
        opening.sort();
        cold.sort();
        report("open it with that fence", size, &opening, whole);
        report("take off a fence it opened with", size, &cold, whole);
    }
    directives();
    marks();
    set_marks();
}

/// A letter typed halfway down a 100 KB note with 200 directives, in a
/// sentence that holds one.
fn directives() {
    let mut options = Options::note();
    options
        .directives
        .push(DirectiveRule::new("abbr", &[Form::Text]));
    options
        .directives
        .push(DirectiveRule::new("video", &[Form::Leaf]));
    let mut text = String::new();
    let mut count = 0;
    while text.len() < 100 * 1024 {
        text.push_str(SECTION);
        if count < 200 {
            text.push_str(DIRECTIVES);
            count += 2;
        }
    }
    let whole = time(50, || {
        black_box(look(black_box(&text), &options));
    });
    let drawn = look(&text, &options)
        .markers
        .iter()
        .filter(|marker| {
            matches!(
                &marker.glyph,
                Some(Glyph::Directive(_))
                    | Some(Glyph::Block(Block {
                        kind: BlockKind::Directive(_),
                        ..
                    }))
            )
        })
        .count();
    assert_eq!(drawn, 200, "the note draws 200 directives");
    let mut document = Document::new(&text, options);
    let sentence = text[text.len() / 2..]
        .find(" in a sentence")
        .map(|at| text.len() / 2 + at + " in a".len())
        .expect("the note has a directive halfway down");
    let typed = rounds(&mut document, |document| {
        let start = Instant::now();
        document.replace(Range::caret(sentence), "x");
        let took = start.elapsed();
        document.replace(Range::new(sentence, sentence + 1), "");
        took
    });
    report("type by 200 directives", 100, &typed, whole);
    assert_eq!(document.text(), text, "every edit was undone");
}

/// A letter typed at the start of a 10 KB message, which moves every mark
/// after it, and one typed at its end, which moves none, to compare with
/// the same letter typed with no marks.
fn marks() {
    let options = Options::message();
    let mut text = String::new();
    let mut marks = Vec::new();
    while text.len() < 10 * 1024 {
        for word in ["@src/main.rs", "@src/lib.rs", "/review"] {
            let at = text.len() + MESSAGE_LINE.find(word).expect("the line holds the word");
            marks.push(Mark {
                id: format!("m{}", marks.len()),
                range: Range::new(at, at + word.len()),
                kind: "file".into(),
            });
        }
        text.push_str(MESSAGE_LINE);
    }
    let whole = time(50, || {
        black_box(look(black_box(&text), &options));
    });
    let mut document = Document::new(&text, options);
    document.set_marks(marks.clone());
    assert_eq!(document.marks(), marks.as_slice(), "every mark holds");
    let label = format!("type before {} marks", marks.len());
    let first = rounds(&mut document, |document| {
        let start = Instant::now();
        document.replace(Range::caret(0), "x");
        let took = start.elapsed();
        document.replace(Range::new(0, 1), "");
        took
    });
    report(&label, 10, &first, whole);
    let end = text.len();
    let last = rounds(&mut document, |document| {
        let start = Instant::now();
        document.replace(Range::caret(end), "x");
        let took = start.elapsed();
        document.replace(Range::new(end, end + 1), "");
        took
    });
    report("type after them", 10, &last, whole);
    assert_eq!(document.text(), text, "every edit was undone");
    assert_eq!(
        document.marks(),
        marks.as_slice(),
        "the marks came back to where they were"
    );
    document.set_marks(Vec::new());
    let unmarked = rounds(&mut document, |document| {
        let start = Instant::now();
        document.replace(Range::caret(0), "x");
        let took = start.elapsed();
        document.replace(Range::new(0, 1), "");
        took
    });
    report("type there with no marks", 10, &unmarked, whole);
}

/// A mark added halfway down a 100 KB note with a mark in each section, as
/// an app adds one, then all its marks set at once, and the note opened
/// with its marks and, to compare, without.
fn set_marks() {
    let options = Options::note();
    let text = note(100 * 1024);
    let mark = |id: String, at: usize, len: usize| Mark {
        id,
        range: Range::new(at, at + len),
        kind: "pill".into(),
    };
    // The word in each section's link text, not the one in its definition,
    // whose url a mark would stop from reading.
    let marks: Vec<Mark> = (text.match_indices("[tracker]").enumerate())
        .map(|(n, (at, _))| mark(format!("m{n}"), at + 1, "tracker".len()))
        .collect();
    let half = text.len() / 2;
    let at = half
        + text[half..]
            .find("Planning")
            .expect("a section starts there");
    let mut more = marks.clone();
    more.push(mark("new".into(), at, "Planning".len()));
    more.sort_by_key(|mark| mark.range.from);
    let whole = time(20, || {
        black_box(look(black_box(&text), &options));
    });
    let mut document = Document::new(&text, options.clone());
    document.set_marks(marks.clone());
    let mut added: Vec<Duration> = (0..20)
        .map(|_| {
            let next = more.clone();
            let start = Instant::now();
            document.set_marks(next);
            let took = start.elapsed();
            document.set_marks(marks.clone());
            took
        })
        .collect();
    added.sort();
    report(
        &format!("add a mark by {}", marks.len()),
        100,
        &added,
        whole,
    );
    let mut document = Document::new(&text, options.clone());
    let mut all: Vec<Duration> = (0..20)
        .map(|_| {
            let next = marks.clone();
            let start = Instant::now();
            document.set_marks(next);
            let took = start.elapsed();
            document.set_marks(Vec::new());
            took
        })
        .collect();
    all.sort();
    report(
        &format!("set {} marks at once", marks.len()),
        100,
        &all,
        whole,
    );
    let mut opened: Vec<Duration> = (0..20)
        .map(|_| {
            let next = marks.clone();
            let start = Instant::now();
            black_box(Document::with_marks(&text, options.clone(), next));
            start.elapsed()
        })
        .collect();
    opened.sort();
    report("open it with its marks", 100, &opened, whole);
    let mut plain: Vec<Duration> = (0..20)
        .map(|_| {
            let start = Instant::now();
            black_box(Document::new(&text, options.clone()));
            start.elapsed()
        })
        .collect();
    plain.sort();
    report("open it with no marks", 100, &plain, whole);
}

/// A note of about `size` bytes, made of whole sections.
fn note(size: usize) -> String {
    let mut text = String::with_capacity(size + SECTION.len());
    while text.len() < size {
        text.push_str(SECTION);
    }
    text
}

fn rounds(
    document: &mut Document,
    mut round: impl FnMut(&mut Document) -> Duration,
) -> Vec<Duration> {
    let mut times: Vec<Duration> = (0..ROUNDS).map(|_| round(document)).collect();
    times.sort();
    times
}

/// The median time of `rounds` runs of `run`.
fn time(rounds: usize, mut run: impl FnMut()) -> Duration {
    let mut times: Vec<Duration> = (0..rounds)
        .map(|_| {
            let start = Instant::now();
            run();
            start.elapsed()
        })
        .collect();
    times.sort();
    times[times.len() / 2]
}

fn report(edit: &str, size: usize, sorted: &[Duration], whole: Duration) {
    println!(
        "{:<32} {:>5} KB {:>12} {:>12} {:>12}",
        edit,
        size,
        shown(sorted[sorted.len() / 2]),
        shown(sorted[sorted.len() * 95 / 100]),
        shown(whole)
    );
}

fn shown(duration: Duration) -> String {
    let micros = duration.as_secs_f64() * 1e6;
    if micros < 1000.0 {
        format!("{micros:.0} us")
    } else {
        format!("{:.2} ms", micros / 1000.0)
    }
}
