// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

//! A quote that opens with `[!NOTE]` or another callout's word.

/// A callout's opening mark, read from the start of its quote's text.
pub(super) struct Alert {
    /// The callout's kind, which several words can share, such as `tip`
    /// for `[!HINT]`.
    pub kind: &'static str,
    /// How long `[!NOTE]` is, with a `+` or `-` after it that says whether
    /// it starts folded.
    pub mark: usize,
}

/// Each word a callout opens with, and the kind it is.
const WORDS: &[(&str, &str)] = &[
    ("note", "note"),
    ("abstract", "abstract"),
    ("summary", "abstract"),
    ("tldr", "abstract"),
    ("info", "info"),
    ("todo", "todo"),
    ("tip", "tip"),
    ("hint", "tip"),
    ("success", "success"),
    ("check", "success"),
    ("done", "success"),
    ("question", "question"),
    ("help", "question"),
    ("faq", "question"),
    ("important", "important"),
    ("warning", "warning"),
    ("attention", "warning"),
    ("caution", "caution"),
    ("failure", "failure"),
    ("fail", "failure"),
    ("missing", "failure"),
    ("danger", "danger"),
    ("error", "danger"),
    ("bug", "bug"),
    ("example", "example"),
    ("quote", "quote"),
    ("cite", "quote"),
];

/// The callout mark `text` opens with: `[!WORD]` for a word callouts know,
/// in any case.
pub(super) fn alert(text: &str) -> Option<Alert> {
    let rest = text.strip_prefix("[!")?;
    let length = rest.bytes().take_while(u8::is_ascii_alphabetic).count();
    let word = rest.get(..length)?.to_ascii_lowercase();
    if length == 0 || rest.as_bytes().get(length) != Some(&b']') {
        return None;
    }
    let (_, kind) = WORDS.iter().find(|(each, _)| *each == word)?;
    let folds = matches!(rest.as_bytes().get(length + 1), Some(b'+' | b'-'));
    Some(Alert {
        kind,
        mark: length + 3 + usize::from(folds),
    })
}
