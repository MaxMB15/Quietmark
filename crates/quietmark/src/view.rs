// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

use crate::{BlockKind, Form, Glyph, Look, Range};

/// The caret, and each end of a selection, in a view.
pub const CARET: char = '‸';

/// The text as a view shows it, in plain text, for tests and tools: each
/// hidden marker gives way to its glyph, a folded line goes, and `‸` marks
/// the selection's ends. A glyph prints as one of `•`, `☐`, `☑`, `───`,
/// `│` or `↵`, and anything drawn bigger as its kind in `⟦ ⟧`, such as
/// `⟦math⟧` or `⟦^1⟧` for a footnote's number.
pub fn view(text: &str, look: &Look, selection: Range) -> String {
    let mut hidden: Vec<(Range, String)> = look
        .markers
        .iter()
        .filter(|marker| !marker.shows(selection) && !marker.range.is_empty())
        .map(|marker| {
            let range = match marker.fold {
                Some(_) => with_line_break(text, marker.range),
                None => marker.range,
            };
            (
                range,
                marker.glyph.as_ref().map(glyph_text).unwrap_or_default(),
            )
        })
        .collect();
    hidden.sort_by(|(a, _), (b, _)| a.from.cmp(&b.from).then(b.to.cmp(&a.to)));

    let mut carets = if selection.is_empty() {
        vec![selection.from]
    } else {
        vec![selection.from, selection.to]
    }
    .into_iter()
    .peekable();
    let mut out = String::with_capacity(text.len() + 8);
    let mut at = 0;
    for (range, glyph) in hidden {
        // A marker inside one already hidden goes with it.
        if range.to <= at {
            continue;
        }
        let from = range.from.max(at);
        push_text(&mut out, text, at, from, &mut carets);
        while carets.next_if(|&caret| caret == from).is_some() {
            out.push(CARET);
        }
        out.push_str(&glyph);
        while carets.next_if(|&caret| caret < range.to).is_some() {
            out.push(CARET);
        }
        at = range.to;
    }
    push_text(&mut out, text, at, text.len(), &mut carets);
    for _ in carets {
        out.push(CARET);
    }
    out
}

/// Copies `text[from..to]`, with a caret mark before each caret in it.
fn push_text(
    out: &mut String,
    text: &str,
    from: usize,
    to: usize,
    carets: &mut std::iter::Peekable<std::vec::IntoIter<usize>>,
) {
    let mut at = from;
    while let Some(caret) = carets.next_if(|&caret| caret < to) {
        let caret = caret.max(at);
        out.push_str(&text[at..caret]);
        out.push(CARET);
        at = caret;
    }
    out.push_str(&text[at..to]);
}

/// A folded line's range, with the line break that goes with it.
fn with_line_break(text: &str, line: Range) -> Range {
    if text[line.to..].starts_with('\n') {
        Range::new(line.from, line.to + 1)
    } else if line.from > 0 && text[..line.from].ends_with('\n') {
        Range::new(line.from - 1, line.to)
    } else {
        line
    }
}

fn glyph_text(glyph: &Glyph) -> String {
    match glyph {
        Glyph::Bullet => "•".into(),
        Glyph::TaskBox { checked: false } => "☐".into(),
        Glyph::TaskBox { checked: true } => "☑".into(),
        Glyph::Rule => "───".into(),
        Glyph::CellBorder => "│".into(),
        Glyph::LineBreak => "↵".into(),
        Glyph::Footnote { number, .. } => format!("⟦^{number}⟧"),
        Glyph::Formula { .. } => "⟦formula⟧".into(),
        Glyph::Directive(directive) => format!("⟦:{}⟧", directive.name),
        Glyph::Block(block) => match &block.kind {
            BlockKind::Math => "⟦math⟧".into(),
            BlockKind::Image { .. } => "⟦image⟧".into(),
            BlockKind::Callout { kind } => format!("⟦{kind}⟧"),
            BlockKind::Html => "⟦html⟧".into(),
            BlockKind::Fence { info } => format!("⟦{info}⟧"),
            BlockKind::Directive(directive) => match directive.form {
                Form::Leaf => format!("⟦::{}⟧", directive.name),
                _ => format!("⟦:::{}⟧", directive.name),
            },
        },
    }
}

#[cfg(test)]
mod tests {
    use super::view;
    use crate::{Glyph, Look, Marker, Range};

    fn marker(from: usize, to: usize, reveal: Option<Range>, glyph: Option<Glyph>) -> Marker {
        Marker {
            range: Range::new(from, to),
            reveal,
            glyph,
            fold: None,
        }
    }

    #[test]
    fn hides_a_marker_off_the_caret_and_shows_it_on() {
        let text = "**bold** x";
        let whole = Some(Range::new(0, 8));
        let look = Look {
            markers: vec![marker(0, 2, whole, None), marker(6, 8, whole, None)],
            ..Look::default()
        };
        assert_eq!(view(text, &look, Range::caret(10)), "bold x‸");
        assert_eq!(view(text, &look, Range::caret(4)), "**bo‸ld** x");
        assert_eq!(view(text, &look, Range::new(9, 10)), "bold ‸x‸");
    }

    #[test]
    fn draws_a_glyph_and_keeps_a_caret_at_its_end() {
        let text = "- milk";
        let look = Look {
            markers: vec![marker(0, 1, Some(Range::new(0, 1)), Some(Glyph::Bullet))],
            ..Look::default()
        };
        assert_eq!(view(text, &look, Range::caret(2)), "• ‸milk");
        assert_eq!(view(text, &look, Range::caret(1)), "-‸ milk");
    }

    #[test]
    fn folds_a_line_with_its_break() {
        let text = "```\ncode\n```\nafter";
        let block = Some(Range::new(0, 12));
        let fold = |from, to, line| Marker {
            fold: Some(line),
            ..marker(from, to, block, None)
        };
        let look = Look {
            markers: vec![fold(0, 3, 0), fold(9, 12, 2)],
            ..Look::default()
        };
        assert_eq!(view(text, &look, Range::caret(0)), "‸```\ncode\n```\nafter");
        assert_eq!(view(text, &look, Range::caret(18)), "code\nafter‸");
    }
}
