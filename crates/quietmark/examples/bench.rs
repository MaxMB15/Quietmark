// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

//! Times the edits a person makes most in notes of 5, 20 and 100 KB, each
//! through a document and, to compare, by reading the whole text again.
//! Run it with `cargo run --release --example bench`.
//!
//! Each edit is undone outside the timing, so every round starts from the
//! same text.

use std::hint::black_box;
use std::time::{Duration, Instant};

use quietmark::{Document, Key, Options, Range, look};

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
        let mut cold: Vec<Duration> = (0..ROUNDS.min(20))
            .map(|_| {
                let mut document = Document::new(&held, options.clone());
                let start = Instant::now();
                document.replace(Range::new(line + 4, line + 5), "");
                start.elapsed()
            })
            .collect();
        cold.sort();
        report("take off a fence it opened with", size, &cold, whole);
    }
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
