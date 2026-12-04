// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

//! How a text looks: its styles, its markers and what they draw.
//!
//! The text parses once with markdown-rs, and a walk over its tree turns
//! each construct into spans, line styles and markers. A few things the
//! tree doesn't hold, such as a table's delimiter row or a `:::` container,
//! come from the text's lines.

mod callout;
mod directive;
mod dollars;
mod html;
mod lines;
mod open;
mod table;
mod walk;

#[cfg(test)]
mod tests;

use std::collections::{BTreeMap, HashMap, HashSet};

use markdown::mdast::Node;
use markdown::{Constructs, ParseOptions};

use crate::{
    Block, BlockKind, Definitions, Fence, FenceCode, Form, Glyph, LineLook, Link, Look, Marker,
    Options, Range, Span, SpanStyle, Table,
};

use lines::Lines;

pub(crate) use directive::{closer as directive_closer, opener as directive_opener};
pub(crate) use html::{depth_of, opening_tag};
pub(crate) use open::{contains_ignoring_case, raw_end};

/// What each byte of a mark reads as. It is neither space nor punctuation,
/// so it opens, closes and continues nothing, and a mark reads as a word.
pub(crate) const MASK: u8 = 0x01;

/// How `text` looks.
pub fn look(text: &str, options: &Options) -> Look {
    // A block past the longest one stays plain, so a text that long reads
    // block by block, as a document does.
    if longer(text, options.max_block) {
        return crate::Document::new(text, options.clone()).look();
    }
    look_with(text, options, &Definitions::default())
}

/// How many masked bytes a value holds.
fn masked(value: &str) -> usize {
    value.bytes().filter(|&byte| byte == MASK).count()
}

/// Whether `text` has more than `max` characters.
fn longer(text: &str, max: usize) -> bool {
    text.len() > max && text.chars().count() > max
}

/// How `text` looks when it's one block of a longer text, whose other
/// blocks hold `defined`. A reference link or a footnote call only reads as
/// one when its definition is somewhere in the text.
pub fn look_with(text: &str, options: &Options, defined: &Definitions) -> Look {
    let prefix = Labels::new(defined).prefix(text);
    let dollar = if options.math {
        dollars::stand_in(&[&prefix, text])
    } else {
        None
    };
    parse(text, text, options, &prefix, dollar, "").look
}

/// How `text` looks with `marks`, in text order, read whole as one block.
/// A [`crate::Document`] with the same marks looks the same, which tests
/// check.
#[doc(hidden)]
pub fn look_marked(text: &str, marks: &[crate::Mark], options: &Options) -> Look {
    if longer(text, options.max_block) {
        let mut document = crate::Document::new(text, options.clone());
        document.set_marks(marks.to_vec());
        return document.look();
    }
    let mut bytes = text.as_bytes().to_vec();
    for mark in marks {
        let part = bytes.get_mut(mark.range.from..mark.range.to);
        for byte in part.into_iter().flatten() {
            if !matches!(*byte, b'\n' | b'\r') {
                *byte = MASK;
            }
        }
    }
    let Ok(masked) = String::from_utf8(bytes) else {
        return look(text, options);
    };
    let dollar = if options.math {
        dollars::stand_in(&["", &masked])
    } else {
        None
    };
    parse(&masked, text, options, "", dollar, "").look
}

/// What one block of a longer text reads as.
pub(crate) struct Read {
    pub look: Look,
    /// Its footnote calls in order, each as its identifier and whether it's
    /// in a footnote's own text, which the whole text numbers.
    pub calls: Vec<(String, bool)>,
    /// It ends inside something only a later line closes, such as a fence
    /// with no closing line, so the blocks after it may belong to it.
    pub open: bool,
    /// It ends inside a list item or a footnote's text that the next
    /// block's first line ends, which changes how that block reads.
    pub held: bool,
}

/// Reads one block of a longer text. `real` is the block as written, and
/// `text` is what reads, the same with each mark's bytes masked. `prefix`
/// is [`Labels::prefix`] of the definitions the text holds, `dollar` is the
/// stand-in the whole text takes, `after_held` says whether the block
/// before ends as [`Read::held`] says, and `after` is what the whole text
/// goes on with right after the block, which it parses before, as there:
/// its line break, and the blank lines after that when indented code could
/// take them in.
pub(crate) fn read(
    text: &str,
    real: &str,
    options: &Options,
    prefix: &str,
    dollar: Option<u8>,
    after_held: bool,
    after: &str,
) -> Read {
    if longer(text, options.max_block) {
        return read_long(text, real, options);
    }
    let prefix = if text.contains('[') { prefix } else { "" };
    let dollar = if options.math { dollar } else { None };
    if !after_held {
        return parse(text, real, options, prefix, dollar, after);
    }
    let lead = held_lead(text);
    let mut before = String::with_capacity(prefix.len() + lead.len() + 2);
    before.push_str(prefix);
    before.push_str(lead);
    before.push('\n');
    parse(text, real, options, &before, dollar, after)
}

/// Reads a block too long to parse on every change. A fence it starts with
/// reads from its lines, as code or as a block the app draws, and the rest
/// stays plain. A fence with no closing line reads as open, as the parser
/// would read it.
fn read_long(text: &str, real: &str, options: &Options) -> Read {
    let mut read = Read {
        look: Look::default(),
        calls: Vec::new(),
        open: false,
        held: false,
    };
    let Some((mark, length)) = lines::opening_fence(text, false) else {
        return read;
    };
    let first = text.split('\n').next().unwrap_or("");
    let info = first[length..].trim();
    if mark == b'`' && info.contains('`') {
        return read;
    }
    let closes = |line: &str| {
        let rest = line.trim_start_matches(' ');
        line.len() - rest.len() < 4
            && lines::opening_fence(rest, false).is_some_and(|(each, count)| {
                each == mark && count >= length && rest[count..].trim().is_empty()
            })
    };
    // The code runs from the line after the opening one to the closing
    // line, or to the end of the text when none closes it.
    let inside = (first.len() + 1).min(text.len());
    let mut at = inside;
    let mut close = None;
    for line in text[inside..].split_inclusive('\n') {
        let content = line.trim_end_matches(['\n', '\r']);
        if closes(content) {
            close = Some((at, at + content.len()));
            break;
        }
        at += line.len();
    }
    let (code_end, end) = close.unwrap_or((text.len(), text.len()));
    let code = &text[inside..code_end];
    let value = code.strip_suffix('\n').unwrap_or(code);
    let mut words = info.splitn(2, char::is_whitespace);
    let lang = words.next().filter(|lang| !lang.is_empty());
    let meta = words.next().map(str::trim).filter(|meta| !meta.is_empty());
    let lines_before = |offset: usize| text[..offset].matches('\n').count();
    let column = end - text[..end].rfind('\n').map_or(0, |at| at + 1);
    let node = Node::Code(markdown::mdast::Code {
        value: value.to_owned(),
        position: Some(markdown::unist::Position::new(
            1,
            1,
            0,
            lines_before(end) + 1,
            column + 1,
            end,
        )),
        lang: lang.map(str::to_owned),
        meta: meta.map(str::to_owned),
    });
    let mut builder = Builder::new(text, real, options, 0, None);
    builder.walk(&node, true, 0);
    read.look = builder.finish();
    read.open = close.is_none();
    read
}

/// A list item for a text to follow after a blank line, so the text's first
/// line ends it as a block that follows a [`Read::held`] one does. Its
/// marker is one the text doesn't start with, so the text's own list items
/// start a list of their own rather than go on with it.
pub(crate) fn held_lead(text: &str) -> &'static str {
    if text.starts_with('*') {
        "- x\n"
    } else {
        "* x\n"
    }
}

/// The whole text's stand-in for a `$` that isn't math, from how often each
/// ASCII byte appears in it, as [`dollars::stand_in`] picks it.
pub(crate) fn stand_in_of(counts: &[usize; 128]) -> Option<u8> {
    dollars::stand_in_of(counts)
}

/// Parses `text` after `prefix` and before `after`, with each `$` that
/// isn't math swapped for `dollar`, and walks what it holds. `real` is
/// `text` as written, before its marks were masked.
fn parse(
    text: &str,
    real: &str,
    options: &Options,
    prefix: &str,
    dollar: Option<u8>,
    after: &str,
) -> Read {
    // The other blocks' definitions go before the text, so a reference in
    // it finds them, and the nodes they make are left out by where they
    // start. Ahead of the text they can't change how it reads, as they
    // could after it if it ended in an open block.
    let mut source = String::with_capacity(prefix.len() + text.len() + after.len());
    source.push_str(&dollars::guard(prefix, dollar));
    source.push_str(&dollars::guard(text, dollar));
    // The parser reads a last line at the very end of what it parses
    // differently from one a line break ends: a lazy line that could start
    // a fence or raw HTML, such as a lone backtick under a quote, stays out
    // of the quote. So a block the whole text goes on past ends in its
    // line break, as it does there. `after` holds only white space and line
    // breaks, which have no `$` to guard.
    source.push_str(after);

    // An empty look is the safe answer for a text the parser can't read.
    let Some(root) = crate::parse::mdast(&source, &parse_options(options)) else {
        return Read {
            look: Look::default(),
            calls: Vec::new(),
            open: false,
            held: false,
        };
    };
    let nodes: Vec<&Node> = root
        .children()
        .map(|children| {
            children
                .iter()
                .filter(|node| {
                    node.position()
                        .is_some_and(|position| position.start.offset >= prefix.len())
                })
                .collect()
        })
        .unwrap_or_default();

    let mut builder = Builder::new(text, real, options, prefix.len(), dollar);
    for node in &nodes {
        builder.walk(node, true, 0);
    }
    let held = builder.ends_held(&nodes);
    // A node that reaches past the text into what comes after takes in the
    // lines there, as a fence in a quote whose last line is only a `>`
    // does with the blank line after it, or indented code with an indented
    // blank line: the whole text counts those lines in the code, blank as
    // they are. Read together with what follows, the block reads as it does
    // there, so it counts as open.
    let end = prefix.len() + text.len();
    let reaches = root
        .children()
        .and_then(|children| children.last())
        .and_then(Node::position)
        .is_some_and(|position| position.end.offset > end);
    let mut open = reaches || builder.ends_open(&nodes);
    if options.html {
        open |= builder.html_blocks(&nodes);
    }
    open |= builder.directives(&nodes);
    let calls = builder
        .calls
        .iter()
        .map(|call| (call.id.clone(), call.in_definition))
        .collect();
    Read {
        look: builder.finish(),
        calls,
        open,
        held,
    }
}

fn parse_options(options: &Options) -> ParseOptions {
    // A form of directive reads only while the app draws a name in it, so
    // a text without them reads as it always did.
    ParseOptions {
        constructs: Constructs {
            math_flow: options.math,
            math_text: options.math,
            directive_leaf: options.draws_any(Form::Leaf),
            directive_text: options.draws_any(Form::Text),
            ..Constructs::gfm()
        },
        ..ParseOptions::gfm()
    }
}

/// Whether the parser can't read `text` whole, so its look is empty.
#[cfg(test)]
pub(crate) fn unreadable(text: &str, options: &Options) -> bool {
    let dollar = if options.math {
        dollars::stand_in(&["", text])
    } else {
        None
    };
    crate::parse::mdast(&dollars::guard(text, dollar), &parse_options(options)).is_none()
}

/// The definitions of a longer text, written out to go before one of its
/// blocks, so a reference in the block finds a definition elsewhere.
///
/// A block reads after only the definitions it could use, so a note with
/// many of them doesn't parse them all again for every block, and one that
/// comes or goes reads again only the blocks that could use it. A reference
/// matches a definition when their labels give the same [`identifier`],
/// which collapses white space and folds case, and drops the first gap of a
/// label that starts with no white space, so `[r ef]` matches `[ref]`. Each
/// word of an identifier, folded, is then somewhere in the folded text of
/// any block that uses it once its white space is taken out. The longest
/// word rules out the most blocks.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(crate) struct Labels(Vec<Label>);

#[derive(Clone, Debug, PartialEq, Eq)]
struct Label {
    /// The definition as a line of its own, as `[ id]: x` or `[^id]: x`,
    /// and a blank line, since a link's definition right after a footnote's
    /// would go on the footnote's text.
    line: String,
    /// The identifier's longest word, folded.
    word: String,
}

impl Labels {
    pub fn new(defined: &Definitions) -> Self {
        let links = defined.links.iter().map(|link| {
            // A space before the identifier keeps the parser from dropping
            // its first gap again, and keeps one that starts with `^` a
            // link's rather than a footnote's.
            let space = if link.id.contains(' ') || link.id.starts_with('^') {
                " "
            } else {
                ""
            };
            (format!("[{space}{}]: x\n\n", link.id), &link.id)
        });
        let notes = defined
            .notes
            .iter()
            .map(|note| (format!("[^{}]: x\n\n", note.id), &note.id));
        let mut out = Vec::new();
        for (line, id) in links.chain(notes) {
            let Some(longest) = id.split(is_gap).max_by_key(|word| word.len()) else {
                continue;
            };
            if longest.is_empty() {
                continue;
            }
            out.push(Label {
                line,
                word: fold(longest),
            });
        }
        Self(out)
    }

    /// The lines of the definitions `text` could use, then a paragraph that
    /// ends any footnote they open, so a text that starts indented reads as
    /// it would on its own. Empty when it could use none.
    pub fn prefix(&self, text: &str) -> String {
        let mut prefix = String::new();
        if self.0.is_empty() || !text.contains('[') {
            return prefix;
        }
        let folded = fold(text);
        for label in self.0.iter().filter(|label| folded.contains(&label.word)) {
            prefix.push_str(&label.line);
        }
        if !prefix.is_empty() {
            prefix.push_str("x\n\n");
        }
        prefix
    }

    /// The words of the labels in one of the two but not the other: a
    /// block that holds none of them reads the same after either.
    pub fn changed(&self, other: &Self) -> Vec<String> {
        let lines = |labels: &Self| -> HashSet<String> {
            labels.0.iter().map(|label| label.line.clone()).collect()
        };
        let (mine, theirs) = (lines(self), lines(other));
        let mut words: Vec<String> = self
            .0
            .iter()
            .filter(|label| !theirs.contains(&label.line))
            .chain(other.0.iter().filter(|label| !mine.contains(&label.line)))
            .map(|label| label.word.clone())
            .collect();
        words.sort_unstable();
        words.dedup();
        words
    }
}

/// Whether `text` could use a definition whose label holds one of `words`,
/// as [`Labels::changed`] gives them.
pub(crate) fn could_use(text: &str, words: &[String]) -> bool {
    if words.is_empty() || !text.contains('[') {
        return false;
    }
    let folded = fold(text);
    words.iter().any(|word| folded.contains(word.as_str()))
}

/// The identifier the parser gives a label as written, which a reference
/// and a definition match on: its white space trimmed and collapsed to
/// single spaces, lower case, then upper case, then lower case again.
pub(crate) fn identifier(label: &str) -> String {
    let words: Vec<&str> = label
        .split(is_gap)
        .filter(|word| !word.is_empty())
        .collect();
    words.join(" ").to_lowercase().to_uppercase().to_lowercase()
}

/// The white space of a label, which is less than Unicode's.
fn is_gap(c: char) -> bool {
    matches!(c, '\t' | '\n' | '\r' | ' ')
}

/// `text` with its case folded as the parser folds a label: lower case,
/// then upper case, a character at a time, which gives what folding the
/// whole does, so a folded word is in the folded text whenever the word,
/// in any case, is in the text. Its white space is left out, since a
/// label's gaps collapse to one space whatever they hold.
fn fold(text: &str) -> String {
    if text.is_ascii() {
        return text
            .bytes()
            .filter(|&byte| !is_gap(char::from(byte)))
            .map(|byte| char::from(byte.to_ascii_uppercase()))
            .collect();
    }
    text.chars()
        .filter(|&c| !is_gap(c))
        .flat_map(char::to_lowercase)
        .flat_map(char::to_uppercase)
        .collect()
}

/// A footnote call, numbered once the whole text is read.
struct Call {
    range: Range,
    id: String,
    in_definition: bool,
}

/// What the walk has found so far.
struct Builder<'a> {
    /// What reads, with each mark's bytes masked.
    text: &'a str,
    /// The text as written, which every string the look hands out comes
    /// from.
    real: &'a str,
    lines: Lines<'a>,
    options: &'a Options,
    /// Where the text starts in what was parsed.
    base: usize,
    /// What stood in for each `$` that isn't math while the text parsed.
    dollar: Option<u8>,
    spans: Vec<Span>,
    looks: BTreeMap<usize, LineLook>,
    markers: Vec<Marker>,
    fences: Vec<Fence>,
    code: Vec<FenceCode>,
    tables: Vec<Table>,
    links: Vec<Link>,
    calls: Vec<Call>,
    defines: Definitions,
    link_ids: HashSet<String>,
    note_ids: HashSet<String>,
    /// How many quotes deep the walk is.
    quote_depth: usize,
    /// Whether the walk is in a footnote's own text.
    in_definition: bool,
}

impl<'a> Builder<'a> {
    fn new(
        text: &'a str,
        real: &'a str,
        options: &'a Options,
        base: usize,
        dollar: Option<u8>,
    ) -> Self {
        // A real text that isn't the same length can't stand in for this
        // one, so the look keeps what reads.
        let real = if real.len() == text.len() { real } else { text };
        Self {
            text,
            real,
            lines: Lines::new(text),
            options,
            base,
            dollar,
            spans: Vec::new(),
            looks: BTreeMap::new(),
            markers: Vec::new(),
            fences: Vec::new(),
            code: Vec::new(),
            tables: Vec::new(),
            links: Vec::new(),
            calls: Vec::new(),
            defines: Definitions::default(),
            link_ids: HashSet::new(),
            note_ids: HashSet::new(),
            quote_depth: 0,
            in_definition: false,
        }
    }

    /// Where a node is in the text, or `None` when it has no position or
    /// isn't in the text at all.
    fn range_of(&self, node: &Node) -> Option<Range> {
        let position = node.position()?;
        let from = position.start.offset.checked_sub(self.base)?;
        let to = position.end.offset.checked_sub(self.base)?;
        (from <= to && to <= self.text.len()).then_some(Range::new(from, to))
    }

    /// The text of a range, or nothing when the range isn't in it.
    fn slice(&self, range: Range) -> &'a str {
        self.text.get(range.from..range.to).unwrap_or("")
    }

    /// A value from the tree with each `$` the guard swapped put back.
    fn restore(&self, value: &str) -> String {
        dollars::restore(value, self.dollar)
    }

    /// The text of a range as written, with its marks as they are.
    fn written(&self, range: Range) -> String {
        self.real.get(range.from..range.to).unwrap_or("").to_owned()
    }

    /// A value read from `range` with each masked byte as written. A value
    /// holds a mark's bytes in the order the range does, after `skip` of
    /// them that an earlier value from the range held.
    fn unmasked(&self, value: String, range: Range, skip: usize) -> String {
        if !value.as_bytes().contains(&MASK) {
            return value;
        }
        let (Some(read), Some(real)) = (
            self.text.as_bytes().get(range.from..range.to),
            self.real.as_bytes().get(range.from..range.to),
        ) else {
            return value;
        };
        let mut written = read
            .iter()
            .zip(real)
            .filter(|(byte, _)| **byte == MASK)
            .map(|(_, real)| *real)
            .skip(skip);
        let bytes = value
            .bytes()
            .map(|byte| match byte {
                MASK => written.next().unwrap_or(byte),
                _ => byte,
            })
            .collect();
        String::from_utf8(bytes).unwrap_or(value)
    }

    fn line(&mut self, line: usize) -> &mut LineLook {
        self.looks.entry(line).or_insert_with(|| LineLook {
            line,
            ..LineLook::default()
        })
    }

    fn span(&mut self, from: usize, to: usize, style: SpanStyle) {
        if from < to && to <= self.text.len() {
            self.spans.push(Span {
                range: Range::new(from, to),
                style,
            });
        }
    }

    /// Syntax that hides while the selection is off `reveal`, or always
    /// shows when it's `None`.
    fn marker(&mut self, from: usize, to: usize, reveal: Option<Range>) {
        self.marker_with(from, to, reveal, None, None);
    }

    fn marker_with(
        &mut self,
        from: usize,
        to: usize,
        reveal: Option<Range>,
        glyph: Option<Glyph>,
        fold: Option<usize>,
    ) {
        if from < to && to <= self.text.len() {
            self.markers.push(Marker {
                range: Range::new(from, to),
                reveal,
                glyph,
                fold,
            });
        }
    }

    /// A whole line that folds away while the selection is off `block`.
    fn fold(&mut self, line: usize, block: Range) {
        let range = self.lines.range(line, line);
        self.marker_with(range.from, range.to, Some(block), None, Some(line));
    }

    /// A block on lines of its own that draws whole, from the start of its
    /// first line through the end of its last. Only one at the top level
    /// draws, since one in a list or a quote shares its lines with the
    /// list's or the quote's marks. It draws from `source`, read from the
    /// range `from`. Says whether it draws.
    fn block(
        &mut self,
        top: bool,
        kind: BlockKind,
        (source, from): (String, Range),
        lines: (usize, usize),
        caret: usize,
    ) -> bool {
        let (first, last) = lines;
        if !top {
            return false;
        }
        // A picture inside a drawing would need the view to fetch it, and
        // a page that could embed one is left as text for the same reason.
        if !matches!(kind, BlockKind::Image { .. }) && source.contains("![") {
            return false;
        }
        if matches!(kind, BlockKind::Html) && html::embeds(&source) {
            return false;
        }
        let range = self.lines.range(first, last);
        let glyph = Glyph::Block(Block {
            kind,
            source: self.unmasked(source, from, 0),
            first,
            last,
            caret,
        });
        self.marker_with(range.from, range.to, Some(range), Some(glyph), None);
        true
    }

    /// Everything found, in the order a view wants it.
    fn finish(mut self) -> Look {
        self.quote_marks();
        self.footnotes();
        // An outer marker sorts before the ones inside it, which a view
        // skips while it hides.
        self.markers
            .sort_by(|a, b| (a.range.from, b.range.to).cmp(&(b.range.from, a.range.to)));
        self.spans
            .sort_by(|a, b| (a.range.from, b.range.to).cmp(&(b.range.from, a.range.to)));
        Look {
            spans: self.spans,
            lines: self.looks.into_values().collect(),
            markers: self.markers,
            fences: self.fences,
            code: self.code,
            tables: self.tables,
            links: self.links,
            defines: self.defines,
        }
    }

    /// Each quoted line's own `>` marks. The mark of each quote the line is
    /// in hides while the selection is off the line's whole run of marks,
    /// so one line's marks show at a time. A lazy line, which has none,
    /// keeps its text as it is. Since a quote's lines are all in the quotes
    /// around it, the line's depth says which of its marks are quotes'.
    fn quote_marks(&mut self) {
        let quoted: Vec<(usize, u8)> = self
            .looks
            .values()
            .filter(|look| look.quote > 0)
            .map(|look| (look.line, look.quote))
            .collect();
        for (line, depth) in quoted {
            let start = self.lines.start(line);
            let marks = lines::quote_marks(self.lines.content(line));
            let (Some(first), Some(last)) = (marks.first(), marks.last()) else {
                continue;
            };
            let run = Range::new(start + first.from, start + last.to);
            for mark in marks.iter().take(usize::from(depth)) {
                self.marker(start + mark.from, start + mark.to, Some(run));
            }
        }
    }

    /// Each footnote call draws as its number: in the order of first calls,
    /// with the calls in footnotes' own text after the rest, as a rendered
    /// reply numbers them.
    fn footnotes(&mut self) {
        let mut numbers: HashMap<&str, u32> = HashMap::new();
        for in_definition in [false, true] {
            for call in &self.calls {
                if call.in_definition == in_definition && !numbers.contains_key(call.id.as_str()) {
                    let next = u32::try_from(numbers.len() + 1).unwrap_or(u32::MAX);
                    numbers.insert(&call.id, next);
                }
            }
        }
        let markers: Vec<Marker> = self
            .calls
            .iter()
            .filter(|call| !call.range.is_empty())
            .map(|call| Marker {
                range: call.range,
                reveal: Some(call.range),
                glyph: Some(Glyph::Footnote {
                    id: call.id.clone(),
                    number: numbers.get(call.id.as_str()).copied().unwrap_or(0),
                }),
                fold: None,
            })
            .collect();
        self.markers.extend(markers);
    }
}
