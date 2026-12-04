// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

//! Raw HTML that a rendered reply draws: a paired tag in a sentence, a
//! `<br>`, and a block such as `<details>` on lines of its own.

use std::borrow::Cow;
use std::collections::HashMap;

use markdown::mdast::Node;

use super::Builder;
use crate::{BlockKind, Glyph, Range, SpanStyle};

/// The tags a rendered reply draws.
const SHOWN: &[&str] = &[
    "a",
    "b",
    "blockquote",
    "br",
    "code",
    "dd",
    "del",
    "details",
    "div",
    "dl",
    "dt",
    "em",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "hr",
    "i",
    "img",
    "input",
    "ins",
    "kbd",
    "li",
    "mark",
    "ol",
    "p",
    "pre",
    "q",
    "rp",
    "rt",
    "ruby",
    "s",
    "samp",
    "section",
    "span",
    "strike",
    "strong",
    "sub",
    "summary",
    "sup",
    "table",
    "tbody",
    "td",
    "tfoot",
    "th",
    "thead",
    "tr",
    "tt",
    "ul",
    "var",
];

/// Drawn tags that stand alone or that HTML lets go unclosed, which a pair
/// can't be read from.
const NEEDS_NO_PAIR: &[&str] = &[
    "br", "hr", "img", "input", "li", "p", "dt", "dd", "tr", "td", "th", "thead", "tbody", "tfoot",
    "rp", "rt",
];

/// Whether a reply draws a tag and it comes in a pair.
fn draws_paired_tag(name: &str) -> bool {
    SHOWN.contains(&name) && !NEEDS_NO_PAIR.contains(&name)
}

/// A tag's name: a letter, then letters, digits and dashes.
fn tag_name(text: &str) -> usize {
    let bytes = text.as_bytes();
    if !bytes.first().is_some_and(u8::is_ascii_alphabetic) {
        return 0;
    }
    bytes
        .iter()
        .take_while(|byte| byte.is_ascii_alphanumeric() || **byte == b'-')
        .count()
}

/// Whether some raw HTML is one `<br>`.
fn line_break(html: &str) -> bool {
    let Some(rest) = html
        .get(..3)
        .filter(|start| start.eq_ignore_ascii_case("<br"))
        .and_then(|_| html.get(3..))
    else {
        return false;
    };
    let rest = rest.trim_start();
    let rest = rest.strip_prefix('/').unwrap_or(rest);
    rest == ">"
}

/// Some raw HTML that is one whole tag, as whether it closes and its name
/// in lower case.
fn whole_tag(html: &str) -> Option<(bool, String)> {
    let rest = html.strip_prefix('<')?;
    let (closing, rest) = match rest.strip_prefix('/') {
        Some(rest) => (true, rest),
        None => (false, rest),
    };
    let length = tag_name(rest);
    if length == 0 {
        return None;
    }
    let after = rest.get(length..)?;
    let whole = after == ">"
        || after.starts_with(char::is_whitespace)
            && after.ends_with('>')
            && !after[..after.len() - 1].contains('>');
    whole.then(|| (closing, rest[..length].to_ascii_lowercase()))
}

/// The drawn, paired tag some HTML on lines of its own opens with.
pub(crate) fn opening_tag(html: &str) -> Option<String> {
    let spaces = html
        .bytes()
        .take(4)
        .take_while(|&byte| byte == b' ')
        .count();
    let rest = html
        .get(spaces..)?
        .strip_prefix('<')
        .filter(|_| spaces <= 3)?;
    let length = tag_name(rest);
    let next = rest.get(length..)?.chars().next();
    let ends = next.is_none_or(|c| c.is_whitespace() || c == '/' || c == '>');
    let name = rest.get(..length)?.to_ascii_lowercase();
    (length > 0 && ends && draws_paired_tag(&name)).then_some(name)
}

/// How many more `name` tags some HTML opens than it closes, leaving out
/// comments and tags that close themselves.
pub(crate) fn depth_of(html: &str, name: &str) -> isize {
    let html = without_comments(html);
    // Which states each byte was scanned in by a tag that never closed. A
    // later tag that gets there in the same state can't close either, so
    // it stops there, and no byte is scanned more than once in each state.
    let mut tried = vec![0u8; html.len()];
    let mut depth = 0;
    let mut at = 0;
    while let Some(found) = html.get(at..).and_then(|rest| rest.find('<')) {
        let start = at + found;
        match tag_at(&html, start, &mut tried) {
            Some((end, closing, tag, self_closing)) => {
                if tag.eq_ignore_ascii_case(name) && !self_closing {
                    depth += if closing { -1 } else { 1 };
                }
                at = end;
            }
            None => at = start + 1,
        }
    }
    depth
}

/// Some HTML without its closed comments, as a reply matches tags in it.
/// An open comment is text.
fn without_comments(html: &str) -> Cow<'_, str> {
    if !html.contains("<!--") {
        return Cow::Borrowed(html);
    }
    let mut kept = String::with_capacity(html.len());
    let mut rest = html;
    while let Some(open) = rest.find("<!--") {
        // With no `-->` after this comment, none comes after a later one.
        let Some(close) = rest.get(open + 4..).and_then(|after| after.find("-->")) else {
            break;
        };
        kept.push_str(&rest[..open]);
        rest = &rest[open + 4 + close + 3..];
    }
    kept.push_str(rest);
    Cow::Owned(kept)
}

const OUTSIDE: u8 = 1;
const IN_DOUBLE: u8 = 2;
const IN_SINGLE: u8 = 4;

/// The tag at `from` in `text`: where it ends, whether it closes, its name
/// and whether it closes itself. Quoted values may hold `>`. `tried` is
/// [`depth_of`]'s record of where tags that never closed went.
fn tag_at<'t>(
    text: &'t str,
    from: usize,
    tried: &mut [u8],
) -> Option<(usize, bool, &'t str, bool)> {
    let bytes = text.as_bytes();
    let mut at = from + 1;
    let closing = bytes.get(at) == Some(&b'/');
    if closing {
        at += 1;
    }
    let length = tag_name(text.get(at..)?);
    if length == 0 {
        return None;
    }
    let name = text.get(at..at + length)?;
    at += length;
    let mut state = OUTSIDE;
    loop {
        let byte = *bytes.get(at)?;
        let seen = tried.get_mut(at)?;
        if *seen & state != 0 {
            return None;
        }
        *seen |= state;
        match (state, byte) {
            (OUTSIDE, b'>') => return Some((at + 1, closing, name, false)),
            (OUTSIDE, b'/') if bytes.get(at + 1) == Some(&b'>') => {
                return Some((at + 2, closing, name, true));
            }
            (OUTSIDE, b'"') => state = IN_DOUBLE,
            (OUTSIDE, b'\'') => state = IN_SINGLE,
            (IN_DOUBLE, b'"') | (IN_SINGLE, b'\'') => state = OUTSIDE,
            _ => {}
        }
        at += 1;
    }
}

/// Whether some HTML could carry a picture, which a drawing leaves out.
pub(super) fn embeds(html: &str) -> bool {
    let lower = html.to_ascii_lowercase();
    ["<img", "<video", "<picture"].iter().any(|tag| {
        lower.match_indices(tag).any(|(at, _)| {
            !lower
                .as_bytes()
                .get(at + tag.len())
                .is_some_and(|&byte| byte.is_ascii_alphanumeric() || byte == b'-')
        })
    })
}

impl Builder<'_> {
    /// Raw HTML in a sentence. A drawn tag and its closing tag, side by
    /// side in one parent, hide around what they hold, which takes the
    /// tag's style. Any other tag stays as text, as a reply shows it. A
    /// `<br>` breaks the line while it hides.
    pub(super) fn pair_tags(&mut self, children: &[Node]) {
        // The tags still open, and where each name's are among them, so a
        // closing tag finds its own without a scan.
        let mut open: Vec<(String, Range)> = Vec::new();
        let mut by_name: HashMap<String, Vec<usize>> = HashMap::new();
        for child in children {
            let Node::Html(html) = child else {
                continue;
            };
            let Some(tag) = self.range_of(child) else {
                continue;
            };
            if html.value.contains('\n') {
                continue;
            }
            if line_break(&html.value) {
                self.marker_with(tag.from, tag.to, Some(tag), Some(Glyph::LineBreak), None);
                continue;
            }
            let Some((closing, name)) = whole_tag(&html.value) else {
                continue;
            };
            if html.value.ends_with("/>") || !draws_paired_tag(&name) {
                continue;
            }
            if !closing {
                by_name.entry(name.clone()).or_default().push(open.len());
                open.push((name, tag));
                continue;
            }
            let Some(&at) = by_name.get(&name).and_then(|each| each.last()) else {
                continue;
            };
            let opener = open[at].1;
            // The tags opened inside it close with it.
            for (each, _) in open.drain(at..) {
                if let Some(places) = by_name.get_mut(&each) {
                    places.pop();
                }
            }
            let within = Range::new(opener.from, tag.to);
            self.span(opener.to, tag.from, SpanStyle::Tag { name });
            self.marker(opener.from, opener.to, Some(within));
            self.marker(tag.from, tag.to, Some(within));
        }
    }

    /// Raw HTML on lines of its own, such as `<details>`, draws as a reply
    /// shows it, from its opening tag through its closing one. Markdown
    /// after a blank line inside it reads as blocks of their own, so the
    /// closing tag can be several nodes on. Says whether a block opens
    /// that nothing in `nodes` closes, which a later node might.
    pub(super) fn html_blocks(&mut self, nodes: &[&Node]) -> bool {
        let mut unclosed = false;
        let mut closes: HashMap<String, Vec<Option<usize>>> = HashMap::new();
        let mut index = 0;
        while index < nodes.len() {
            let opener = nodes[index];
            let name = match opener {
                Node::Html(html) => opening_tag(&html.value),
                _ => None,
            };
            let (Some(name), Some(start)) = (name, self.range_of(opener)) else {
                index += 1;
                continue;
            };
            let close = closes
                .entry(name)
                .or_insert_with_key(|name| closing_nodes(nodes, name))
                .get(index)
                .copied()
                .flatten();
            let end = close.and_then(|close| Some((close, self.range_of(nodes[close])?)));
            let Some((close, end)) = end else {
                unclosed = true;
                index += 1;
                continue;
            };
            let range = Range::new(start.from, end.to);
            let source = self.slice(range).to_owned();
            let first = self.lines.of(start.from);
            let last = self.lines.of(end.to);
            let caret = self.lines.start(first);
            self.block(true, BlockKind::Html, (source, range), (first, last), caret);
            index = close + 1;
        }
        unclosed
    }
}

/// For each node, the node where a block of `name` tags opened in it
/// closes: the first, counting from it, after which no more are open than
/// before it. That's the next point the running count falls back to, which
/// one pass from the end finds for every node, rather than a count from
/// each opener that never closes.
fn closing_nodes(nodes: &[&Node], name: &str) -> Vec<Option<usize>> {
    let mut open = Vec::with_capacity(nodes.len() + 1);
    let mut depth = 0;
    open.push(depth);
    for node in nodes {
        if let Node::Html(html) = node {
            depth += depth_of(&html.value, name);
        }
        open.push(depth);
    }
    let mut closes = vec![None; nodes.len()];
    let mut lower: Vec<usize> = Vec::new();
    for at in (0..open.len()).rev() {
        while lower.last().is_some_and(|&next| open[next] > open[at]) {
            lower.pop();
        }
        if let Some(close) = closes.get_mut(at) {
            *close = lower.last().map(|&next| next - 1);
        }
        lower.push(at);
    }
    closes
}
