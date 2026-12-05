// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

//! Where a text splits into blocks. A block starts on a line after a blank
//! one that starts in the first column, since nothing above a blank line
//! can take in a line that isn't indented, except a fence, a formula block,
//! raw HTML that runs to its own end, or a `:::` container. The split keeps
//! those together as best a line at a time can tell. The read of each block
//! has the last word: a block that reads as still open takes in the next.

use crate::look::{
    contains_ignoring_case, depth_of, directive_closer, directive_opener, opening_tag, raw_end,
};
use crate::{Form, Options};

/// A run of lines from one line that starts a block up to the next, without
/// the blank lines after it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) struct Piece {
    pub from: usize,
    pub to: usize,
    /// The line it starts on.
    pub line: usize,
}

/// The pieces of a text from a line where one starts.
#[derive(Clone, Copy)]
pub(super) struct Split<'a> {
    text: &'a str,
    math: bool,
    html: bool,
    directives: bool,
    /// The next line's start and number.
    at: usize,
    line: usize,
}

impl<'a> Split<'a> {
    /// The pieces from `at`, the start of line `line`, where a piece starts
    /// or only blank lines come before the next.
    pub fn new(text: &'a str, options: &Options, at: usize, line: usize) -> Self {
        Self {
            text,
            math: options.math,
            html: options.html,
            directives: options.draws_any(Form::Container),
            at: at.min(text.len()),
            line,
        }
    }

    /// The next line from `self.at`: its text without the line break, and
    /// where the line after it starts. `None` past the text's end.
    fn peek(&self) -> Option<(&'a str, usize)> {
        let rest = self.text.get(self.at..)?;
        if rest.is_empty() {
            return None;
        }
        Some(match rest.find('\n') {
            Some(end) => (&rest[..end], self.at + end + 1),
            None => (rest, self.text.len()),
        })
    }

    fn advance(&mut self, next: usize) {
        self.at = next;
        self.line += 1;
    }
}

impl Iterator for Split<'_> {
    type Item = Piece;

    fn next(&mut self) -> Option<Piece> {
        // Blank lines before a piece belong to none.
        loop {
            let (line, next) = self.peek()?;
            if !blank(line) {
                break;
            }
            self.advance(next);
        }
        let from = self.at;
        let first = self.line;
        let mut to = from;
        let mut hold = Hold::default();
        let mut blanks = 0;
        let mut joined = false;
        while let Some((line, next)) = self.peek() {
            if blank(line) {
                blanks += 1;
                self.advance(next);
                continue;
            }
            let starts = blanks > 0
                && hold.idle()
                && !joined
                && !line
                    .bytes()
                    .next()
                    .is_some_and(|byte| matches!(byte, b' ' | b'\t' | b'\r' | b'\x0b' | b'\x0c'));
            if starts {
                break;
            }
            // A piece keeps its last line's `\r`, which the whole text's
            // read counts in a container's range, but the line's own text
            // goes without it.
            to = self.at + line.len();
            let line = line.strip_suffix('\r').unwrap_or(line);
            hold.feed(line, self);
            // A `$` that opens math looks past a line ending in a backslash
            // and one blank line for the `$` that closes it, so the lines
            // on both sides of that blank line stay together.
            joined = self.math && line.ends_with('\\');
            blanks = 0;
            self.advance(next);
            if joined {
                // Two blank lines stop that look, so only one keeps the
                // next line here.
                let mut ahead = *self;
                let mut count = 0;
                while let Some((line, next)) = ahead.peek() {
                    if !blank(line) {
                        break;
                    }
                    count += 1;
                    ahead.advance(next);
                }
                joined = count == 1;
            }
        }
        Some(Piece {
            from,
            to,
            line: first,
        })
    }
}

/// Whether a line is blank, both to Markdown and to the look's check for a
/// `$` that closes math, which looks only so far along a line.
pub(super) fn blank(line: &str) -> bool {
    line.len() < 255
        && line
            .bytes()
            .all(|byte| matches!(byte, b' ' | b'\t' | b'\r'))
}

/// What the split is inside of, which a blank line doesn't end.
#[derive(Default)]
struct Hold {
    kind: Kind,
    /// The colons of each `:::` container open, outermost first.
    containers: Vec<usize>,
}

#[derive(Default)]
enum Kind {
    #[default]
    None,
    /// A fence of `count` or more of `mark`.
    Fence { mark: u8, count: usize },
    /// Raw HTML that runs until a line holds `end`.
    Raw { end: &'static str },
    /// A drawn HTML tag that opened `depth` more times than it closed.
    Tag { name: String, depth: isize },
}

impl Hold {
    fn idle(&self) -> bool {
        matches!(self.kind, Kind::None) && self.containers.is_empty()
    }

    fn feed(&mut self, line: &str, split: &Split<'_>) {
        match &mut self.kind {
            Kind::Fence { mark, count } => {
                if closes_fence(line, *mark, *count) {
                    self.kind = Kind::None;
                }
                return;
            }
            Kind::Raw { end } => {
                if contains_ignoring_case(line, end) {
                    self.kind = Kind::None;
                }
                return;
            }
            Kind::Tag { name, depth } => {
                *depth += depth_of(line, name);
                if *depth <= 0 {
                    self.kind = Kind::None;
                }
                return;
            }
            Kind::None => {}
        }
        if let Some((mark, count)) = opens_fence(line, split.math) {
            self.kind = Kind::Fence { mark, count };
            return;
        }
        if let Some(end) = raw_end(line) {
            if !contains_ignoring_case(line, end) {
                self.kind = Kind::Raw { end };
            }
            return;
        }
        if split.html
            && let Some(name) = opens_tag(line)
        {
            let depth = depth_of(line, &name);
            if depth > 0 {
                self.kind = Kind::Tag { name, depth };
                return;
            }
        }
        if !split.directives {
            return;
        }
        if let Some(opener) = directive_opener(line) {
            self.containers.push(opener.colons);
        } else if let Some(colons) = directive_closer(line)
            && self
                .containers
                .last()
                .is_some_and(|&opened| colons >= opened)
        {
            self.containers.pop();
        }
    }
}

/// The fence a line opens: up to three spaces, then three or more backticks
/// or tildes, or two or more dollars when math is on. A backtick fence's
/// info can't hold a backtick, nor a formula's a dollar.
fn opens_fence(line: &str, math: bool) -> Option<(u8, usize)> {
    let spaces = line
        .bytes()
        .take(4)
        .take_while(|&byte| byte == b' ')
        .count();
    if spaces > 3 {
        return None;
    }
    let rest = &line.as_bytes()[spaces..];
    let mark = *rest.first()?;
    let count = rest.iter().take_while(|&&byte| byte == mark).count();
    let enough = match mark {
        b'`' | b'~' => count >= 3,
        b'$' => math && count >= 2,
        _ => false,
    };
    let info = &rest[count..];
    (enough && (mark == b'~' || !info.contains(&mark))).then_some((mark, count))
}

/// Whether a line closes a fence of `count` or more of `mark`.
fn closes_fence(line: &str, mark: u8, count: usize) -> bool {
    let spaces = line
        .bytes()
        .take(4)
        .take_while(|&byte| byte == b' ')
        .count();
    if spaces > 3 {
        return false;
    }
    let rest = &line.as_bytes()[spaces..];
    let run = rest.iter().take_while(|&&byte| byte == mark).count();
    run >= count
        && rest[run..]
            .iter()
            .all(|&byte| byte == b' ' || byte == b'\t')
}

/// Where the line after a fence that nothing in `text` closes starts, in
/// `text`, a block from a line where one starts: the fence that takes in
/// the rest of a note.
pub(super) fn unclosed_fence(text: &str, math: bool) -> Option<usize> {
    let mut open = None;
    let mut at = 0;
    for line in text.split_inclusive('\n') {
        at += line.len();
        let line = line.strip_suffix('\n').unwrap_or(line);
        let line = line.strip_suffix('\r').unwrap_or(line);
        match open {
            Some((mark, count, _)) if closes_fence(line, mark, count) => open = None,
            Some(_) => {}
            None => open = opens_fence(line, math).map(|(mark, count)| (mark, count, at)),
        }
    }
    open.map(|(_, _, after)| after)
}

/// The block-level HTML tags whose blocks a reply draws, which hold
/// Markdown between them over blank lines.
const BLOCK_TAGS: &[&str] = &[
    "blockquote",
    "details",
    "div",
    "dl",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "ol",
    "section",
    "summary",
    "table",
    "tbody",
    "tfoot",
    "thead",
    "ul",
];

/// The drawn tag a line opens a held block with: a block-level one, or any
/// drawn one alone on its line.
fn opens_tag(line: &str) -> Option<String> {
    let name = opening_tag(line)?;
    (BLOCK_TAGS.contains(&name.as_str()) || tag_alone(line)).then_some(name)
}

/// Whether a line is one opening tag and nothing else: up to three spaces,
/// `<`, a name, then anything up to the first `>`, and only white space
/// after it.
fn tag_alone(line: &str) -> bool {
    let spaces = line
        .bytes()
        .take(4)
        .take_while(|&byte| byte == b' ')
        .count();
    if spaces > 3 {
        return false;
    }
    let Some(rest) = line[spaces..].strip_prefix('<') else {
        return false;
    };
    let bytes = rest.as_bytes();
    if !bytes.first().is_some_and(u8::is_ascii_alphabetic) {
        return false;
    }
    let name = bytes
        .iter()
        .take_while(|byte| byte.is_ascii_alphanumeric() || **byte == b'-')
        .count();
    let after = &rest[name..];
    let Some(close) = after.find('>') else {
        return false;
    };
    let attributes = &after[..close];
    (attributes.is_empty() || attributes.starts_with(char::is_whitespace))
        && after[close + 1..].trim().is_empty()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pieces<'a>(text: &'a str, options: &Options) -> Vec<&'a str> {
        Split::new(text, options, 0, 0)
            .map(|piece| &text[piece.from..piece.to])
            .collect()
    }

    #[test]
    fn blank_lines_split_blocks() {
        let options = Options::note();
        assert_eq!(pieces("a\n\n\nb\n", &options), ["a", "b"]);
        assert_eq!(pieces("\n\na\r\n\r\nb", &options), ["a\r", "b"]);
        assert_eq!(pieces("- a\n\n  b\n\nc", &options), ["- a\n\n  b", "c"]);
    }

    #[test]
    fn fences_and_held_blocks_stay_whole() {
        let options = Options::note();
        assert_eq!(
            pieces("```\na\n\nb\n```\n\nc", &options),
            ["```\na\n\nb\n```", "c"]
        );
        assert_eq!(
            pieces("$$\na\n\nb\n$$\n\nc", &options),
            ["$$\na\n\nb\n$$", "c"]
        );
        assert_eq!(
            pieces("<details>\n\na\n\n</details>\n\nc", &options),
            ["<details>\n\na\n\n</details>", "c"]
        );
        assert_eq!(pieces("<!--\n\n-->\n\nc", &options), ["<!--\n\n-->", "c"]);
        assert_eq!(pieces("$$\na\n\nb", &Options::message()), ["$$\na\n\nb"]);
    }

    #[test]
    fn a_fence_nothing_closes_is_found() {
        assert_eq!(unclosed_fence("~~~\na\n\nb", false), Some(4));
        assert_eq!(unclosed_fence("a\n```rust\nb", false), Some(10));
        assert_eq!(unclosed_fence("```\na\n```\n~~~\r\nb", false), Some(15));
        assert_eq!(unclosed_fence("````\n```\n", false), Some(5));
        assert_eq!(unclosed_fence("```\na\n```\n\nb", false), None);
        assert_eq!(unclosed_fence("$$\na", true), Some(3));
        assert_eq!(unclosed_fence("$$\na", false), None);
        assert_eq!(unclosed_fence("    ```\na", false), None);
    }

    #[test]
    fn a_backslash_before_one_blank_line_keeps_the_lines_together() {
        let options = Options::note();
        assert_eq!(pieces("$a\\\n\nb$", &options), ["$a\\\n\nb$"]);
        assert_eq!(pieces("$a\\\n\n\nb$", &options), ["$a\\", "b$"]);
    }
}
