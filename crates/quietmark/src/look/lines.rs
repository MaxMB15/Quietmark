// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

//! The text's lines, and the bits of syntax read from a line's own text.

use crate::Range;

/// Where each line starts, found once, so a node's lines are a binary
/// search away. A line ends at `\n` only, and a `\r` before it stays part
/// of the line's range, so a line that folds takes it along.
pub(super) struct Lines<'a> {
    text: &'a str,
    starts: Vec<usize>,
}

impl<'a> Lines<'a> {
    pub fn new(text: &'a str) -> Self {
        let mut starts = vec![0];
        starts.extend(
            text.bytes()
                .enumerate()
                .filter(|&(_, byte)| byte == b'\n')
                .map(|(at, _)| at + 1),
        );
        Self { text, starts }
    }

    pub fn count(&self) -> usize {
        self.starts.len()
    }

    /// The line `offset` is on.
    pub fn of(&self, offset: usize) -> usize {
        self.starts
            .partition_point(|&start| start <= offset)
            .saturating_sub(1)
    }

    pub fn start(&self, line: usize) -> usize {
        self.starts.get(line).copied().unwrap_or(self.text.len())
    }

    /// Where a line ends, before its line break.
    pub fn end(&self, line: usize) -> usize {
        match self.starts.get(line + 1) {
            Some(&next) => next - 1,
            None => self.text.len(),
        }
    }

    /// The lines from the first through the last, as one range.
    pub fn range(&self, first: usize, last: usize) -> Range {
        let from = self.start(first);
        Range::new(from, self.end(last).max(from))
    }

    /// A line's text, without a `\r` at its end.
    pub fn content(&self, line: usize) -> &'a str {
        let content = self
            .text
            .get(self.start(line)..self.end(line))
            .unwrap_or("");
        content.strip_suffix('\r').unwrap_or(content)
    }

    /// Where a line's text ends, before a `\r` at its end.
    pub fn content_end(&self, line: usize) -> usize {
        self.start(line) + self.content(line).len()
    }
}

/// A line's leading run of quote marks, each from its `>` through the space
/// after it, if there is one.
pub(super) fn quote_marks(line: &str) -> Vec<Range> {
    let bytes = line.as_bytes();
    let mut marks = Vec::new();
    let mut at = 0;
    loop {
        let spaces = bytes[at..]
            .iter()
            .take(4)
            .take_while(|&&byte| byte == b' ')
            .count();
        if spaces > 3 || bytes.get(at + spaces) != Some(&b'>') {
            return marks;
        }
        let from = at + spaces;
        at = from + 1;
        if bytes.get(at) == Some(&b' ') {
            at += 1;
        }
        marks.push(Range::new(from, at));
    }
}

/// A fence's opening run of backticks or tildes, or of dollars for a
/// formula block, as the character and how many.
pub(super) fn opening_fence(text: &str, math: bool) -> Option<(u8, usize)> {
    let marks: &[u8] = if math { b"$" } else { b"`~" };
    let first = *text.as_bytes().first()?;
    if !marks.contains(&first) {
        return None;
    }
    let count = run_of(text, first);
    let least = if first == b'$' { 2 } else { 3 };
    (count >= least).then_some((first, count))
}

/// The run that closes a fence on a line of its own, after any spaces and
/// quote marks, as the character and how many.
pub(super) fn closing_fence(line: &str) -> Option<(u8, usize)> {
    let rest = line.trim_start_matches(|c: char| c.is_whitespace() || c == '>');
    let first = *rest.as_bytes().first()?;
    let least = match first {
        b'`' | b'~' => 3,
        b'$' => 2,
        _ => return None,
    };
    let count = run_of(rest, first);
    let after = rest.get(count..).unwrap_or("");
    (count >= least && after.trim().is_empty()).then_some((first, count))
}

fn run_of(text: &str, byte: u8) -> usize {
    text.bytes().take_while(|&each| each == byte).count()
}

/// Where a heading's underline of `=` or `-` starts on its line.
pub(super) fn setext_underline(line: &str) -> Option<usize> {
    let trimmed = line.trim_end_matches([' ', '\t']);
    let start = trimmed.trim_end_matches(['=', '-']).len();
    (start < trimmed.len()).then_some(start)
}

/// Where a task's box is in a list item's first line, which starts at the
/// item's mark, and whether it's ticked. A box with only spaces after it
/// is one only when `empty` says the tree read none, since GFM reads it
/// as text until a word follows, but it draws as soon as `- [ ] ` is typed.
pub(super) fn task_box(line: &str, empty: bool) -> Option<(usize, bool)> {
    let bytes = line.as_bytes();
    let mut at = bytes
        .iter()
        .take_while(|byte| byte.is_ascii_whitespace())
        .count();
    match bytes.get(at) {
        Some(b'-' | b'*' | b'+') => at += 1,
        Some(byte) if byte.is_ascii_digit() => {
            at += bytes[at..]
                .iter()
                .take_while(|byte| byte.is_ascii_digit())
                .count();
            if !matches!(bytes.get(at), Some(b'.' | b')')) {
                return None;
            }
            at += 1;
        }
        _ => return None,
    }
    let spaces = bytes
        .get(at..)
        .unwrap_or_default()
        .iter()
        .take_while(|byte| byte.is_ascii_whitespace())
        .count();
    if spaces == 0 {
        return None;
    }
    at += spaces;
    let mark = bytes.get(at + 1).copied()?;
    if bytes.get(at) != Some(&b'[')
        || !matches!(mark, b' ' | b'x' | b'X')
        || bytes.get(at + 2) != Some(&b']')
    {
        return None;
    }
    if empty {
        let after = bytes.get(at + 3..).unwrap_or_default();
        if after.is_empty() || !after.iter().all(|byte| matches!(byte, b' ' | b'\t')) {
            return None;
        }
    }
    Some((at, mark != b' '))
}

/// Whether a backslash escapes this character.
pub(super) fn escapable(byte: u8) -> bool {
    byte.is_ascii_punctuation()
}
