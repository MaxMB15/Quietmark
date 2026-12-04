// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

//! Which `$` are math. GFM's math reads any pair of dollars as a formula,
//! so `$5 and $10` would be one. A rendered reply only reads a pair with no
//! space just inside it and no letter or digit just outside it, so the
//! other dollars are swapped for a stand-in while the text parses, and put
//! back in every value read from the tree.

use std::borrow::Cow;

/// Characters that mean nothing to GFM, math or directives, tried in turn
/// as the stand-in, and one byte each as the `$` is, so every offset still
/// holds. ASCII punctuation goes first, since a `$` is punctuation too,
/// which keeps how `*` and `_` pair around it. A text that holds them all
/// falls back to a control character, though not `\x01`, which masks a
/// mark's bytes.
const STAND_INS: &[u8] = b"%,\x02\x03\x04\x05\x06\x07\x08\x0e\x0f\x10\x11\x12\x13\x14\x15\x16\x17\x18\x19\x1a\x1b\x1c\x1d\x1e\x1f\x7f";

/// A stand-in that none of `texts` hold, or `None` when they hold no `$`
/// or every candidate.
pub(super) fn stand_in(texts: &[&str]) -> Option<u8> {
    if !texts.iter().any(|text| text.contains('$')) {
        return None;
    }
    let mut seen = [false; 128];
    for text in texts {
        for byte in text.bytes().filter(u8::is_ascii) {
            seen[usize::from(byte)] = true;
        }
    }
    STAND_INS
        .iter()
        .copied()
        .find(|&byte| !seen[usize::from(byte)])
}

/// The stand-in [`stand_in`] picks for a text, from how many of each ASCII
/// byte it holds, which a document keeps up to date as it changes.
pub(super) fn stand_in_of(counts: &[usize; 128]) -> Option<u8> {
    if counts[usize::from(b'$')] == 0 {
        return None;
    }
    STAND_INS
        .iter()
        .copied()
        .find(|&byte| counts[usize::from(byte)] == 0)
}

/// `text` with each `$` that isn't around math swapped for `stand_in`.
/// `$$` is left to the parser.
pub(super) fn guard(text: &str, stand_in: Option<u8>) -> Cow<'_, str> {
    let Some(stand_in) = stand_in else {
        return Cow::Borrowed(text);
    };
    if !text.contains('$') {
        return Cow::Borrowed(text);
    }
    let bytes = text.as_bytes();
    let mut guarded = bytes.to_vec();
    let mut at = 0;
    while at < bytes.len() {
        match bytes[at] {
            b'\\' => at += 2,
            b'$' if bytes.get(at + 1) == Some(&b'$') => {
                at += bytes[at..].iter().take_while(|&&byte| byte == b'$').count();
            }
            b'$' => {
                let opens = !is_word(before(text, at)) && !is_space(after(text, at + 1));
                match opens.then(|| closing_dollar(text, at)).flatten() {
                    Some(closing) => at = closing + 1,
                    None => {
                        guarded[at] = stand_in;
                        at += 1;
                    }
                }
            }
            _ => at += 1,
        }
    }
    // Only an ASCII `$` changed, for another ASCII byte.
    String::from_utf8(guarded).map_or(Cow::Borrowed(text), Cow::Owned)
}

/// Puts back each `$` that [`guard`] swapped.
pub(super) fn restore(value: &str, stand_in: Option<u8>) -> String {
    match stand_in {
        Some(stand_in) => value.replace(char::from(stand_in), "$"),
        None => value.to_owned(),
    }
}

/// Where the math that a `$` at `open` opens ends. Math can't hold another
/// `$`, so the next one closes it or nothing does, and a blank line ends
/// the paragraph it's in.
fn closing_dollar(text: &str, open: usize) -> Option<usize> {
    let bytes = text.as_bytes();
    let mut at = open + 1;
    while at < bytes.len() {
        match bytes[at] {
            b'\\' => at += 2,
            b'\n' if blank_line_after(text, at + 1) => return None,
            b'$' => {
                return (!is_space(before(text, at)) && !is_word(after(text, at + 1)))
                    .then_some(at);
            }
            _ => at += 1,
        }
    }
    None
}

/// Whether only white space comes before the next line break, looking a
/// short way ahead.
fn blank_line_after(text: &str, from: usize) -> bool {
    let ahead = text.get(from..).unwrap_or("");
    for (at, c) in ahead.char_indices() {
        if at >= 255 {
            return false;
        }
        if c == '\n' {
            return true;
        }
        if !c.is_whitespace() {
            return false;
        }
    }
    false
}

fn before(text: &str, at: usize) -> Option<char> {
    text.get(..at)?.chars().next_back()
}

fn after(text: &str, at: usize) -> Option<char> {
    text.get(at..)?.chars().next()
}

fn is_word(c: Option<char>) -> bool {
    c.is_some_and(|c| c.is_alphabetic() || c.is_numeric())
}

fn is_space(c: Option<char>) -> bool {
    c.is_none_or(char::is_whitespace)
}
