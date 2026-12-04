//! Directive (text) and directive (leaf), from the generic directives
//! proposal, read the way `micromark-extension-directive` reads them.
//!
//! ```bnf
//! directive_text ::= ':' name [label] [attributes]
//! directive_leaf ::= *space_or_tab '::' name [label] [attributes] *space_or_tab
//!
//! name ::= name_start *(name_start | '-' | '_')   ; not ending in '-' or '_'
//! label ::= '[' *(text) ']'
//! attributes ::= '{' *(whitespace | shortcut | attribute) '}'
//! shortcut ::= ('#' | '.') 1*shortcut_byte
//! attribute ::= attribute_name [*whitespace '=' *whitespace value]
//! ```
//!
//! A text directive can't follow a `:`, unless that colon is escaped, so
//! `::a` in text is not one.
//! Its label may span lines, as may its attributes; a leaf's stay on its
//! line, and nothing but white space may follow a leaf on its line.
//! A label or attributes that don't close leave the directive before them,
//! so `:a{b` is a directive `:a` and then text.
//!
//! ## Tokens
//!
//! * [`DirectiveText`][Name::DirectiveText], [`DirectiveLeaf`][Name::DirectiveLeaf]
//! * [`DirectiveMarker`][Name::DirectiveMarker]
//! * [`DirectiveIdentifier`][Name::DirectiveIdentifier]
//! * [`DirectiveLabel`][Name::DirectiveLabel] and its parts
//! * [`DirectiveAttributes`][Name::DirectiveAttributes] and its parts
//!
//! ## References
//!
//! * [`micromark-extension-directive`](https://github.com/micromark/micromark-extension-directive)

use crate::construct::partial_space_or_tab::space_or_tab_min_max;
use crate::event::{Content, Kind, Link, Name};
use crate::state::{Name as StateName, State};
use crate::subtokenize::link;
use crate::tokenizer::Tokenizer;
use crate::util::char::{kind_after_index, Kind as CharacterKind};
use crate::util::constant::{
    LINK_REFERENCE_SIZE_MAX, RESOURCE_DESTINATION_BALANCE_MAX, TAB_SIZE,
};

/// Whether the directive being read is a leaf, whose label and attributes
/// can't cross a line.
fn leaf(tokenizer: &Tokenizer) -> bool {
    tokenizer.tokenize_state.token_1 == Name::DirectiveLeaf
}

/// The kind of character starting at the current byte. A byte inside a
/// character counts as part of what its first byte started.
fn class(tokenizer: &Tokenizer) -> CharacterKind {
    match tokenizer.current {
        None => CharacterKind::Whitespace,
        Some(0x80..=0xBF) => CharacterKind::Other,
        Some(_) => kind_after_index(tokenizer.parse_state.bytes, tokenizer.point.index),
    }
}

/// Whether the current byte ends a name: white space, the end, or
/// punctuation other than `allowed`.
fn ends_name(tokenizer: &Tokenizer, allowed: &[u8]) -> bool {
    match class(tokenizer) {
        CharacterKind::Whitespace => true,
        CharacterKind::Punctuation => match tokenizer.current {
            Some(byte) => !allowed.contains(&byte),
            None => true,
        },
        CharacterKind::Other => false,
    }
}

/// Whether the current byte is a space, a tab or a line ending.
fn eol_or_space(tokenizer: &Tokenizer) -> bool {
    matches!(tokenizer.current, Some(b'\t' | b'\n' | b' '))
}

/// Forgets the label's state.
fn reset_label(tokenizer: &mut Tokenizer) {
    tokenizer.tokenize_state.connect = false;
    tokenizer.tokenize_state.size = 0;
    tokenizer.tokenize_state.size_b = 0;
}

/// Forgets the attributes' state.
fn reset_attributes(tokenizer: &mut Tokenizer) {
    tokenizer.tokenize_state.marker = 0;
    tokenizer.tokenize_state.token_2 = Name::Data;
}

/// Forgets everything the directive kept.
fn reset(tokenizer: &mut Tokenizer) {
    reset_label(tokenizer);
    reset_attributes(tokenizer);
    tokenizer.tokenize_state.token_1 = Name::Data;
}

/// Start of a text directive, at `:`.
///
/// ```markdown
/// > | a :b[c]{d} e
///       ^
/// ```
pub fn text_start(tokenizer: &mut Tokenizer) -> State {
    let after_colon = tokenizer.previous == Some(b':')
        && !matches!(
            tokenizer.events.last(),
            Some(event) if event.kind == Kind::Exit && event.name == Name::CharacterEscape
        );
    if !tokenizer.parse_state.options.constructs.directive_text
        || tokenizer.current != Some(b':')
        || after_colon
    {
        return State::Nok;
    }
    tokenizer.tokenize_state.token_1 = Name::DirectiveText;
    tokenizer.enter(Name::DirectiveText);
    tokenizer.enter(Name::DirectiveMarker);
    tokenizer.consume();
    tokenizer.exit(Name::DirectiveMarker);
    State::Next(StateName::DirectiveNameStart)
}

/// Start of a leaf directive, at its line's start.
///
/// ```markdown
/// > | ::a[b]{c}
///     ^
/// ```
pub fn leaf_start(tokenizer: &mut Tokenizer) -> State {
    if !tokenizer.parse_state.options.constructs.directive_leaf {
        return State::Nok;
    }
    if matches!(tokenizer.current, Some(b'\t' | b' ')) {
        tokenizer.attempt(State::Next(StateName::DirectiveLeafBefore), State::Nok);
        State::Retry(space_or_tab_min_max(
            tokenizer,
            0,
            if tokenizer.parse_state.options.constructs.code_indented {
                TAB_SIZE - 1
            } else {
                usize::MAX
            },
        ))
    } else {
        State::Retry(StateName::DirectiveLeafBefore)
    }
}

/// After the indent, at the first `:`.
///
/// ```markdown
/// > | ::a
///     ^
/// ```
pub fn leaf_before(tokenizer: &mut Tokenizer) -> State {
    if tokenizer.current != Some(b':') {
        return State::Nok;
    }
    tokenizer.tokenize_state.token_1 = Name::DirectiveLeaf;
    tokenizer.enter(Name::DirectiveLeaf);
    tokenizer.enter(Name::DirectiveMarker);
    tokenizer.consume();
    State::Next(StateName::DirectiveLeafSequence)
}

/// At the second `:`.
///
/// ```markdown
/// > | ::a
///      ^
/// ```
pub fn leaf_sequence(tokenizer: &mut Tokenizer) -> State {
    if tokenizer.current == Some(b':') {
        tokenizer.consume();
        tokenizer.exit(Name::DirectiveMarker);
        State::Next(StateName::DirectiveNameStart)
    } else {
        reset(tokenizer);
        State::Nok
    }
}

/// At the name's first character.
///
/// ```markdown
/// > | :a
///      ^
/// ```
pub fn name_start(tokenizer: &mut Tokenizer) -> State {
    if class(tokenizer) == CharacterKind::Other {
        tokenizer.enter(Name::DirectiveIdentifier);
        tokenizer.consume();
        State::Next(StateName::DirectiveNameInside)
    } else {
        reset(tokenizer);
        State::Nok
    }
}

/// In the name.
///
/// ```markdown
/// > | :ab
///       ^
/// ```
pub fn name_inside(tokenizer: &mut Tokenizer) -> State {
    if ends_name(tokenizer, b"-_") {
        tokenizer.exit(Name::DirectiveIdentifier);
        if matches!(tokenizer.previous, Some(b'-' | b'_')) {
            reset(tokenizer);
            State::Nok
        } else {
            State::Retry(StateName::DirectiveAfterName)
        }
    } else {
        tokenizer.consume();
        State::Next(StateName::DirectiveNameInside)
    }
}

/// After the name, maybe at a label.
///
/// ```markdown
/// > | :a[b]
///       ^
/// ```
pub fn after_name(tokenizer: &mut Tokenizer) -> State {
    match tokenizer.current {
        Some(b':') if !leaf(tokenizer) => {
            reset(tokenizer);
            State::Nok
        }
        Some(b'[') => {
            tokenizer.attempt(
                State::Next(StateName::DirectiveAfterLabel),
                State::Next(StateName::DirectiveAfterLabel),
            );
            State::Retry(StateName::DirectiveLabelStart)
        }
        _ => State::Retry(StateName::DirectiveAfterLabel),
    }
}

/// After the label, maybe at attributes.
///
/// ```markdown
/// > | :a[b]{c}
///          ^
/// ```
pub fn after_label(tokenizer: &mut Tokenizer) -> State {
    if tokenizer.current == Some(b'{') {
        tokenizer.attempt(
            State::Next(StateName::DirectiveAfterAttributes),
            State::Next(StateName::DirectiveAfterAttributes),
        );
        State::Retry(StateName::DirectiveAttributesStart)
    } else {
        State::Retry(StateName::DirectiveAfterAttributes)
    }
}

/// After the attributes: a text directive ends, a leaf's line may only
/// have white space left.
///
/// ```markdown
/// > | :a[b]{c}
///             ^
/// ```
pub fn after_attributes(tokenizer: &mut Tokenizer) -> State {
    if leaf(tokenizer) {
        if matches!(tokenizer.current, Some(b'\t' | b' ')) {
            tokenizer.attempt(State::Next(StateName::DirectiveLeafEnd), State::Nok);
            State::Retry(space_or_tab_min_max(tokenizer, 1, usize::MAX))
        } else {
            State::Retry(StateName::DirectiveLeafEnd)
        }
    } else {
        tokenizer.exit(Name::DirectiveText);
        reset(tokenizer);
        State::Ok
    }
}

/// At the end of a leaf's line.
///
/// ```markdown
/// > | ::a
///        ^
/// ```
pub fn leaf_end(tokenizer: &mut Tokenizer) -> State {
    reset(tokenizer);
    if matches!(tokenizer.current, None | Some(b'\n')) {
        tokenizer.exit(Name::DirectiveLeaf);
        // Feel free to interrupt.
        tokenizer.interrupt = false;
        State::Ok
    } else {
        State::Nok
    }
}

/// At `[`.
///
/// ```markdown
/// > | :a[b]
///       ^
/// ```
pub fn label_start(tokenizer: &mut Tokenizer) -> State {
    tokenizer.enter(Name::DirectiveLabel);
    tokenizer.enter(Name::DirectiveLabelMarker);
    tokenizer.consume();
    tokenizer.exit(Name::DirectiveLabelMarker);
    State::Next(StateName::DirectiveLabelAfterStart)
}

/// After `[`, where `]` makes an empty label.
///
/// ```markdown
/// > | :a[b]
///        ^
/// ```
pub fn label_after_start(tokenizer: &mut Tokenizer) -> State {
    if tokenizer.current == Some(b']') {
        tokenizer.enter(Name::DirectiveLabelMarker);
        tokenizer.consume();
        tokenizer.exit(Name::DirectiveLabelMarker);
        tokenizer.exit(Name::DirectiveLabel);
        State::Ok
    } else {
        tokenizer.enter(Name::DirectiveLabelString);
        State::Retry(StateName::DirectiveLabelLineStart)
    }
}

/// At the start of a line of the label: each line is a chunk of text.
///
/// ```markdown
/// > | :a[b
///        ^
/// > | c]
///     ^
/// ```
pub fn label_line_start(tokenizer: &mut Tokenizer) -> State {
    if tokenizer.current == Some(b']') && tokenizer.tokenize_state.size_b == 0 {
        return State::Retry(StateName::DirectiveLabelClose);
    }
    tokenizer.enter_link(
        Name::Data,
        Link {
            previous: None,
            next: None,
            content: Content::Text,
        },
    );
    if tokenizer.tokenize_state.connect {
        let index = tokenizer.events.len() - 1;
        link(&mut tokenizer.events, index);
    } else {
        tokenizer.tokenize_state.connect = true;
    }
    State::Retry(StateName::DirectiveLabelInside)
}

/// In the label.
///
/// ```markdown
/// > | :a[b]
///        ^
/// ```
pub fn label_inside(tokenizer: &mut Tokenizer) -> State {
    if tokenizer.current.is_none() || tokenizer.tokenize_state.size > LINK_REFERENCE_SIZE_MAX {
        reset_label(tokenizer);
        return State::Nok;
    }
    match tokenizer.current {
        Some(b'[') => {
            tokenizer.tokenize_state.size_b += 1;
            if tokenizer.tokenize_state.size_b > RESOURCE_DESTINATION_BALANCE_MAX {
                reset_label(tokenizer);
                return State::Nok;
            }
        }
        Some(b']') => {
            if tokenizer.tokenize_state.size_b == 0 {
                tokenizer.exit(Name::Data);
                return State::Retry(StateName::DirectiveLabelClose);
            }
            tokenizer.tokenize_state.size_b -= 1;
        }
        Some(b'\n') => {
            if leaf(tokenizer) {
                reset_label(tokenizer);
                return State::Nok;
            }
            tokenizer.consume();
            tokenizer.exit(Name::Data);
            return State::Next(StateName::DirectiveLabelLineStart);
        }
        _ => {}
    }
    let escape = tokenizer.current == Some(b'\\');
    tokenizer.consume();
    State::Next(if escape {
        StateName::DirectiveLabelEscape
    } else {
        StateName::DirectiveLabelInside
    })
}

/// After `\` in the label, where a bracket or backslash is escaped.
///
/// ```markdown
/// > | :a[b\]c]
///          ^
/// ```
pub fn label_escape(tokenizer: &mut Tokenizer) -> State {
    if matches!(tokenizer.current, Some(b'[' | b'\\' | b']')) {
        tokenizer.consume();
        tokenizer.tokenize_state.size += 1;
        State::Next(StateName::DirectiveLabelInside)
    } else {
        State::Retry(StateName::DirectiveLabelInside)
    }
}

/// At the `]` that closes the label.
///
/// ```markdown
/// > | :a[b]
///         ^
/// ```
pub fn label_close(tokenizer: &mut Tokenizer) -> State {
    tokenizer.exit(Name::DirectiveLabelString);
    tokenizer.enter(Name::DirectiveLabelMarker);
    tokenizer.consume();
    tokenizer.exit(Name::DirectiveLabelMarker);
    tokenizer.exit(Name::DirectiveLabel);
    reset_label(tokenizer);
    State::Ok
}

/// At `{`.
///
/// ```markdown
/// > | :a{b}
///       ^
/// ```
pub fn attributes_start(tokenizer: &mut Tokenizer) -> State {
    tokenizer.enter(Name::DirectiveAttributes);
    tokenizer.enter(Name::DirectiveAttributesMarker);
    tokenizer.consume();
    tokenizer.exit(Name::DirectiveAttributesMarker);
    State::Next(StateName::DirectiveAttributesBetween)
}

/// Between attributes.
///
/// ```markdown
/// > | :a{#b .c d=e}
///        ^  ^  ^   ^
/// ```
pub fn attributes_between(tokenizer: &mut Tokenizer) -> State {
    match tokenizer.current {
        Some(b'#') => {
            tokenizer.tokenize_state.token_2 = Name::DirectiveAttributeId;
            State::Retry(StateName::DirectiveAttributesShortcutStart)
        }
        Some(b'.') => {
            tokenizer.tokenize_state.token_2 = Name::DirectiveAttributeClass;
            State::Retry(StateName::DirectiveAttributesShortcutStart)
        }
        Some(b'\t' | b' ') => whitespace(tokenizer, StateName::DirectiveAttributesBetween),
        Some(b'\n') if !leaf(tokenizer) => {
            whitespace(tokenizer, StateName::DirectiveAttributesBetween)
        }
        _ if ends_name(tokenizer, b"-_") => State::Retry(StateName::DirectiveAttributesEnd),
        _ => {
            tokenizer.enter(Name::DirectiveAttribute);
            tokenizer.enter(Name::DirectiveAttributeKey);
            tokenizer.consume();
            State::Next(StateName::DirectiveAttributesName)
        }
    }
}

/// Skips white space, line endings too in a text directive, then goes on
/// at `next`.
fn whitespace(tokenizer: &mut Tokenizer, next: StateName) -> State {
    tokenizer.attempt(State::Next(next), State::Nok);
    State::Retry(StateName::DirectiveWhitespace)
}

/// In white space between the parts of attributes.
///
/// ```markdown
/// > | :a{b  c}
///         ^
/// ```
pub fn whitespace_inside(tokenizer: &mut Tokenizer) -> State {
    match tokenizer.current {
        Some(b'\n') if !leaf(tokenizer) => {
            tokenizer.enter(Name::LineEnding);
            tokenizer.consume();
            tokenizer.exit(Name::LineEnding);
            State::Next(StateName::DirectiveWhitespace)
        }
        Some(b'\t' | b' ') => {
            tokenizer.attempt(State::Next(StateName::DirectiveWhitespace), State::Nok);
            State::Retry(space_or_tab_min_max(tokenizer, 1, usize::MAX))
        }
        _ => State::Ok,
    }
}

/// At `#` or `.`.
///
/// ```markdown
/// > | :a{#b}
///        ^
/// ```
pub fn attributes_shortcut_start(tokenizer: &mut Tokenizer) -> State {
    let kind = tokenizer.tokenize_state.token_2.clone();
    tokenizer.enter(Name::DirectiveAttribute);
    tokenizer.enter(kind.clone());
    tokenizer.enter(if kind == Name::DirectiveAttributeId {
        Name::DirectiveAttributeIdMarker
    } else {
        Name::DirectiveAttributeClassMarker
    });
    tokenizer.consume();
    tokenizer.exit(if kind == Name::DirectiveAttributeId {
        Name::DirectiveAttributeIdMarker
    } else {
        Name::DirectiveAttributeClassMarker
    });
    State::Next(StateName::DirectiveAttributesShortcutAfterStart)
}

/// After `#` or `.`, at the shortcut's first byte.
///
/// ```markdown
/// > | :a{#b}
///         ^
/// ```
pub fn attributes_shortcut_after_start(tokenizer: &mut Tokenizer) -> State {
    if matches!(
        tokenizer.current,
        None | Some(b'"' | b'#' | b'\'' | b'.' | b'<' | b'=' | b'>' | b'`' | b'}')
    ) || eol_or_space(tokenizer)
    {
        reset_attributes(tokenizer);
        return State::Nok;
    }
    tokenizer.enter(shortcut_value(tokenizer));
    tokenizer.consume();
    State::Next(StateName::DirectiveAttributesShortcut)
}

/// The value token of the shortcut being read.
fn shortcut_value(tokenizer: &Tokenizer) -> Name {
    if tokenizer.tokenize_state.token_2 == Name::DirectiveAttributeId {
        Name::DirectiveAttributeIdValue
    } else {
        Name::DirectiveAttributeClassValue
    }
}

/// In a shortcut.
///
/// ```markdown
/// > | :a{#bc}
///          ^
/// ```
pub fn attributes_shortcut(tokenizer: &mut Tokenizer) -> State {
    if matches!(
        tokenizer.current,
        None | Some(b'"' | b'\'' | b'<' | b'=' | b'>' | b'`')
    ) {
        reset_attributes(tokenizer);
        return State::Nok;
    }
    if matches!(tokenizer.current, Some(b'#' | b'.' | b'}')) || eol_or_space(tokenizer) {
        tokenizer.exit(shortcut_value(tokenizer));
        tokenizer.exit(tokenizer.tokenize_state.token_2.clone());
        tokenizer.exit(Name::DirectiveAttribute);
        return State::Retry(StateName::DirectiveAttributesBetween);
    }
    tokenizer.consume();
    State::Next(StateName::DirectiveAttributesShortcut)
}

/// In an attribute's name.
///
/// ```markdown
/// > | :a{bc=d}
///         ^
/// ```
pub fn attributes_name(tokenizer: &mut Tokenizer) -> State {
    if !ends_name(tokenizer, b"-.:_") {
        tokenizer.consume();
        return State::Next(StateName::DirectiveAttributesName);
    }
    tokenizer.exit(Name::DirectiveAttributeKey);
    match tokenizer.current {
        Some(b'\t' | b' ') => whitespace(tokenizer, StateName::DirectiveAttributesNameAfter),
        Some(b'\n') if !leaf(tokenizer) => {
            whitespace(tokenizer, StateName::DirectiveAttributesNameAfter)
        }
        _ => State::Retry(StateName::DirectiveAttributesNameAfter),
    }
}

/// After an attribute's name, maybe at `=`.
///
/// ```markdown
/// > | :a{b=c}
///         ^
/// ```
pub fn attributes_name_after(tokenizer: &mut Tokenizer) -> State {
    if tokenizer.current == Some(b'=') {
        tokenizer.enter(Name::DirectiveAttributeInitializerMarker);
        tokenizer.consume();
        tokenizer.exit(Name::DirectiveAttributeInitializerMarker);
        State::Next(StateName::DirectiveAttributesValueBefore)
    } else {
        tokenizer.exit(Name::DirectiveAttribute);
        State::Retry(StateName::DirectiveAttributesBetween)
    }
}

/// After `=`, before the value.
///
/// ```markdown
/// > | :a{b=c}
///          ^
/// ```
pub fn attributes_value_before(tokenizer: &mut Tokenizer) -> State {
    match tokenizer.current {
        None | Some(b'<' | b'=' | b'>' | b'`' | b'}') => {
            reset_attributes(tokenizer);
            State::Nok
        }
        Some(b'\n') if leaf(tokenizer) => {
            reset_attributes(tokenizer);
            State::Nok
        }
        Some(byte @ (b'"' | b'\'')) => {
            tokenizer.enter(Name::DirectiveAttributeValueLiteral);
            tokenizer.enter(Name::DirectiveAttributeValueMarker);
            tokenizer.consume();
            tokenizer.exit(Name::DirectiveAttributeValueMarker);
            tokenizer.tokenize_state.marker = byte;
            State::Next(StateName::DirectiveAttributesValueQuotedStart)
        }
        Some(b'\t' | b'\n' | b' ') => {
            whitespace(tokenizer, StateName::DirectiveAttributesValueBefore)
        }
        Some(_) => {
            tokenizer.enter(Name::DirectiveAttributeValue);
            tokenizer.enter(Name::DirectiveAttributeValueData);
            tokenizer.consume();
            State::Next(StateName::DirectiveAttributesValueUnquoted)
        }
    }
}

/// In an unquoted value.
///
/// ```markdown
/// > | :a{b=cd}
///           ^
/// ```
pub fn attributes_value_unquoted(tokenizer: &mut Tokenizer) -> State {
    if matches!(
        tokenizer.current,
        None | Some(b'"' | b'\'' | b'<' | b'=' | b'>' | b'`')
    ) {
        reset_attributes(tokenizer);
        return State::Nok;
    }
    if tokenizer.current == Some(b'}') || eol_or_space(tokenizer) {
        tokenizer.exit(Name::DirectiveAttributeValueData);
        tokenizer.exit(Name::DirectiveAttributeValue);
        tokenizer.exit(Name::DirectiveAttribute);
        return State::Retry(StateName::DirectiveAttributesBetween);
    }
    tokenizer.consume();
    State::Next(StateName::DirectiveAttributesValueUnquoted)
}

/// After an opening quote, or at the closing one.
///
/// ```markdown
/// > | :a{b="c"}
///           ^ ^
/// ```
pub fn attributes_value_quoted_start(tokenizer: &mut Tokenizer) -> State {
    if tokenizer.current == Some(tokenizer.tokenize_state.marker) {
        tokenizer.enter(Name::DirectiveAttributeValueMarker);
        tokenizer.consume();
        tokenizer.exit(Name::DirectiveAttributeValueMarker);
        tokenizer.exit(Name::DirectiveAttributeValueLiteral);
        tokenizer.exit(Name::DirectiveAttribute);
        tokenizer.tokenize_state.marker = 0;
        State::Next(StateName::DirectiveAttributesValueQuotedAfter)
    } else {
        tokenizer.enter(Name::DirectiveAttributeValue);
        State::Retry(StateName::DirectiveAttributesValueQuotedBetween)
    }
}

/// In a quoted value, between its chunks.
///
/// ```markdown
/// > | :a{b="c"}
///           ^
/// ```
pub fn attributes_value_quoted_between(tokenizer: &mut Tokenizer) -> State {
    match tokenizer.current {
        Some(byte) if byte == tokenizer.tokenize_state.marker => {
            tokenizer.exit(Name::DirectiveAttributeValue);
            State::Retry(StateName::DirectiveAttributesValueQuotedStart)
        }
        None => {
            reset_attributes(tokenizer);
            State::Nok
        }
        Some(b'\n') => {
            if leaf(tokenizer) {
                reset_attributes(tokenizer);
                State::Nok
            } else {
                whitespace(tokenizer, StateName::DirectiveAttributesValueQuotedBetween)
            }
        }
        Some(_) => {
            tokenizer.enter(Name::DirectiveAttributeValueData);
            tokenizer.consume();
            State::Next(StateName::DirectiveAttributesValueQuoted)
        }
    }
}

/// In a chunk of a quoted value.
///
/// ```markdown
/// > | :a{b="cd"}
///            ^
/// ```
pub fn attributes_value_quoted(tokenizer: &mut Tokenizer) -> State {
    match tokenizer.current {
        Some(byte) if byte != tokenizer.tokenize_state.marker && byte != b'\n' => {
            tokenizer.consume();
            State::Next(StateName::DirectiveAttributesValueQuoted)
        }
        _ => {
            tokenizer.exit(Name::DirectiveAttributeValueData);
            State::Retry(StateName::DirectiveAttributesValueQuotedBetween)
        }
    }
}

/// After a closing quote.
///
/// ```markdown
/// > | :a{b="c"}
///             ^
/// ```
pub fn attributes_value_quoted_after(tokenizer: &mut Tokenizer) -> State {
    if tokenizer.current == Some(b'}') || eol_or_space(tokenizer) {
        State::Retry(StateName::DirectiveAttributesBetween)
    } else {
        State::Retry(StateName::DirectiveAttributesEnd)
    }
}

/// At the `}` that closes the attributes.
///
/// ```markdown
/// > | :a{b}
///         ^
/// ```
pub fn attributes_end(tokenizer: &mut Tokenizer) -> State {
    reset_attributes(tokenizer);
    if tokenizer.current == Some(b'}') {
        tokenizer.enter(Name::DirectiveAttributesMarker);
        tokenizer.consume();
        tokenizer.exit(Name::DirectiveAttributesMarker);
        tokenizer.exit(Name::DirectiveAttributes);
        State::Ok
    } else {
        State::Nok
    }
}
