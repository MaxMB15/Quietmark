// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

//! Whether a text ends inside a block that a later line could still be part
//! of. A fence, a formula block and some raw HTML run on past blank lines
//! until their closing line, so a document that reads its text block by
//! block reads such a block together with the ones after it.

use markdown::mdast::Node;

use super::Builder;

/// How deep the check follows the last node's last child. Past this, the
/// text counts as open, which only costs reading more of it at once.
const DEEPEST: usize = 256;

impl Builder<'_> {
    /// Whether the text ends inside a fence, a formula block or raw HTML
    /// that hasn't closed. Only a block that reaches the text's end can be
    /// open, so the check follows the last node's last child down.
    pub(super) fn ends_open(&self, nodes: &[&Node]) -> bool {
        let mut node = nodes.last().copied();
        for _ in 0..DEEPEST {
            let Some(current) = node else {
                return false;
            };
            let Some(range) = self.range_of(current) else {
                return false;
            };
            let after = self.text.get(range.to..).unwrap_or("");
            if !after.bytes().all(|byte| byte.is_ascii_whitespace()) {
                return false;
            }
            match current {
                Node::Code(code) => return fence_open(self.slice(range), &code.value, false),
                Node::Math(math) => return fence_open(self.slice(range), &math.value, true),
                Node::Html(html) => return raw_open(&html.value),
                Node::List(_)
                | Node::ListItem(_)
                | Node::Blockquote(_)
                | Node::FootnoteDefinition(_) => {
                    node = current.children().and_then(|children| children.last());
                }
                _ => return false,
            }
        }
        true
    }

    /// Whether the text ends inside a list item or a footnote's text, which
    /// blank lines don't end, so the next block's first line ends it. The
    /// parser then lets that block's second line start a list item that
    /// couldn't break into a paragraph elsewhere, such as `2.` or an empty
    /// one, or indented code. A list item whose only line is its marker
    /// ends at a blank line, so it doesn't count.
    pub(super) fn ends_held(&self, nodes: &[&Node]) -> bool {
        match nodes.last() {
            Some(Node::FootnoteDefinition(_)) => true,
            Some(Node::List(list)) => list
                .children
                .last()
                .and_then(|item| self.range_of(item))
                .is_some_and(|range| filled(self.slice(range))),
            _ => false,
        }
    }
}

/// Whether a list item holds anything past its marker.
fn filled(item: &str) -> bool {
    let rest = item.trim_start_matches([' ', '\t']);
    let marker = match rest.bytes().next() {
        Some(b'-' | b'*' | b'+') => 1,
        _ => rest.bytes().take_while(u8::is_ascii_digit).count() + 1,
    };
    rest.get(marker..)
        .is_some_and(|after| after.bytes().any(|byte| !byte.is_ascii_whitespace()))
}

/// Whether a code or formula block is a fence with no closing line. Its
/// value holds one line for each line between its fence lines, so a block
/// with no closing line has one line break fewer around its value than a
/// closed one. Indented code ends at the first line that isn't, so it's
/// never open.
fn fence_open(source: &str, value: &str, math: bool) -> bool {
    let spaces = source
        .bytes()
        .take(3)
        .take_while(|&byte| byte == b' ')
        .count();
    let rest = source.as_bytes().get(spaces..).unwrap_or_default();
    let mark = rest.first().copied();
    let run = rest.iter().take_while(|&&byte| Some(byte) == mark).count();
    let fenced = match mark {
        Some(b'`' | b'~') => run >= 3,
        Some(b'$') => math && run >= 2,
        _ => false,
    };
    if !fenced {
        return false;
    }
    // A text that ends in a `\r` ends a line there, though no line
    // follows it, so that `\r` belongs to no line of the block.
    let around = breaks(source.strip_suffix('\r').unwrap_or(source));
    let inside = if value.is_empty() {
        0
    } else {
        breaks(value) + 1
    };
    // An empty value on one line is either a closed fence with nothing
    // in it or an open one whose line holds only a quote's mark, so it
    // counts as open.
    around != inside + 1 || (value.is_empty() && around == 1)
}

/// How many line breaks some text holds, each a `\r\n`, a `\n` or a `\r`.
fn breaks(text: &str) -> usize {
    let bytes = text.as_bytes();
    bytes
        .iter()
        .enumerate()
        .filter(|&(at, &byte)| {
            byte == b'\n' || (byte == b'\r' && bytes.get(at + 1) != Some(&b'\n'))
        })
        .count()
}

/// Whether raw HTML that runs past blank lines until its own end, such as a
/// comment or a `<pre>`, hasn't reached that end.
fn raw_open(value: &str) -> bool {
    match raw_end(value) {
        Some(end) => !contains_ignoring_case(value, end),
        None => false,
    }
}

/// What ends raw HTML that blank lines don't end, by how it starts: the
/// closing tag of a `<pre>`, `<script>`, `<style>` or `<textarea>`, or the
/// end of a comment, a processing instruction, a declaration or a CDATA
/// section. Other raw HTML ends at a blank line.
pub(crate) fn raw_end(html: &str) -> Option<&'static str> {
    let spaces = html
        .bytes()
        .take(4)
        .take_while(|&byte| byte == b' ')
        .count();
    if spaces > 3 {
        return None;
    }
    let rest = html.get(spaces..)?;
    let bytes = rest.as_bytes();
    if rest.starts_with("<!--") {
        return Some("-->");
    }
    if rest.starts_with("<?") {
        return Some("?>");
    }
    if rest.starts_with("<![CDATA[") {
        return Some("]]>");
    }
    if rest.starts_with("<!") && bytes.get(2).is_some_and(u8::is_ascii_alphabetic) {
        return Some(">");
    }
    for (tag, end) in [
        ("<pre", "</pre>"),
        ("<script", "</script>"),
        ("<style", "</style>"),
        ("<textarea", "</textarea>"),
    ] {
        let starts = rest
            .get(..tag.len())
            .is_some_and(|start| start.eq_ignore_ascii_case(tag));
        let ends = rest
            .as_bytes()
            .get(tag.len())
            .is_none_or(|&byte| byte == b'>' || byte.is_ascii_whitespace());
        if starts && ends {
            return Some(end);
        }
    }
    None
}

/// Whether `text` holds `needle`, in any case. Every needle is ASCII.
pub(crate) fn contains_ignoring_case(text: &str, needle: &str) -> bool {
    let needle = needle.as_bytes();
    text.as_bytes()
        .windows(needle.len())
        .any(|window| window.eq_ignore_ascii_case(needle))
}
