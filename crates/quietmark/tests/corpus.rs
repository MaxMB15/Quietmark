// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

//! Runs every case in the corpus, the files under `corpus/` at the top of
//! the repository. `corpus/README.md` says how a case is written. Set
//! `QUIETMARK_CASE` to part of a case's name to run only the cases that
//! match.
//!
//! Each case runs twice over: through the functions that read the whole
//! text, which the case's steps check, and through a [`Document`] that
//! follows the same edits, which must read and press keys just as they do.
//! A case with an `Only: views` line needs what only a view keeps, such as
//! its undo history, and is left out.

use std::fmt::Write as _;
use std::fs;
use std::path::{Path, PathBuf};

use quietmark::{
    BlockKind, BlockRule, Directive, DirectiveRule, Document, Edit, Form, Glyph, Key, Look, Mark,
    Options, Range, key, look_marked, toggle_task, view,
};

const CARET: char = '‸';

#[test]
fn corpus() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../corpus");
    let mut files = Vec::new();
    collect(&root, &mut files);
    files.sort();
    let only = std::env::var("QUIETMARK_CASE").ok();
    let mut cases = 0;
    let mut failures = Vec::new();
    for file in &files {
        let source = fs::read_to_string(file).expect("a corpus file reads");
        let shown = file
            .strip_prefix(&root)
            .unwrap_or(file)
            .display()
            .to_string();
        let parsed = match parse(&source) {
            Ok(parsed) => parsed,
            Err((line, message)) => {
                failures.push(format!("corpus/{shown}:{line}: {message}"));
                continue;
            }
        };
        for case in parsed {
            if case.views_only
                || only
                    .as_deref()
                    .is_some_and(|only| !case.name.contains(only))
            {
                continue;
            }
            cases += 1;
            if let Err((line, message)) = run(&case) {
                failures.push(format!(
                    "corpus/{shown}:{line} \"{}\"\n{message}",
                    case.name
                ));
            }
        }
    }
    assert!(
        failures.is_empty(),
        "{} of {cases} corpus cases failed\n\n{}",
        failures.len(),
        failures.join("\n\n")
    );
}

fn collect(dir: &Path, files: &mut Vec<PathBuf>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            collect(&path, files);
        } else if path.extension().is_some_and(|ext| ext == "md")
            && path.file_name().is_some_and(|name| name != "README.md")
        {
            files.push(path);
        }
    }
}

struct Case {
    name: String,
    steps: Vec<Step>,
    /// Whether its prose has an `Only: views` line.
    views_only: bool,
}

struct Step {
    kind: String,
    body: String,
    /// The line its fence opens on, counting from 1.
    line: usize,
}

const KINDS: [&str; 7] = [
    "options",
    "text",
    "view",
    "keys",
    "expect",
    "marks",
    "directives",
];

type Failure = (usize, String);

/// Each `## name` starts a case, and the fences after it that name one of
/// [`KINDS`] are its steps. An `Only: views` line marks it as one only
/// views run, and any other `Only:` is a mistake. Any other fence, and all
/// other prose, is left alone.
fn parse(source: &str) -> Result<Vec<Case>, Failure> {
    let mut cases: Vec<Case> = Vec::new();
    let mut lines = source.split('\n').enumerate();
    while let Some((index, line)) = lines.next() {
        if let Some(name) = line.strip_prefix("## ") {
            cases.push(Case {
                name: name.trim().to_owned(),
                steps: Vec::new(),
                views_only: false,
            });
            continue;
        }
        if let Some(only) = line.strip_prefix("Only:") {
            let only = only.trim();
            if only != "views" {
                return Err((index + 1, format!("an `Only:` it doesn't know: {only}")));
            }
            if let Some(case) = cases.last_mut() {
                case.views_only = true;
            }
            continue;
        }
        let ticks = line.len() - line.trim_start_matches('`').len();
        if ticks < 3 {
            continue;
        }
        let kind = line[ticks..].trim();
        let mut body = Vec::new();
        let mut closed = false;
        for (_, inner) in lines.by_ref() {
            let inner_ticks = inner.len() - inner.trim_start_matches('`').len();
            if inner_ticks >= ticks && inner[inner_ticks..].trim().is_empty() {
                closed = true;
                break;
            }
            body.push(inner);
        }
        if !closed {
            return Err((index + 1, "a fence never closes".into()));
        }
        if !KINDS.contains(&kind) {
            continue;
        }
        let Some(case) = cases.last_mut() else {
            return Err((index + 1, format!("a `{kind}` fence before any `## ` case")));
        };
        case.steps.push(Step {
            kind: kind.to_owned(),
            body: body.join("\n"),
            line: index + 1,
        });
    }
    Ok(cases)
}

#[test]
fn a_case_only_views_run_is_marked_and_another_only_is_a_mistake() {
    let source = "## a\n\nOnly: views\n\n```text\nx\n```\n\n## b\n\n```text\ny\n```\n";
    let cases = parse(source).expect("the cases read");
    let marked: Vec<(&str, bool)> = (cases.iter())
        .map(|case| (case.name.as_str(), case.views_only))
        .collect();
    assert_eq!(marked, [("a", true), ("b", false)]);
    let wrong = parse("## a\n\nOnly: web\n").err();
    assert_eq!(wrong.map(|(line, _)| line), Some(3));
}

/// The text, its selection, and a document that follows both.
struct State {
    text: String,
    selection: Range,
    document: Document,
    /// Whether a step since the text has done anything, after which a
    /// `marks` fence says what the marks are rather than setting them.
    stepped: bool,
}

fn run(case: &Case) -> Result<(), Failure> {
    let mut options = Options::note();
    let mut state: Option<State> = None;
    let mut checks = 0;
    let first = case.steps.first().map_or(0, |step| step.line);
    for step in &case.steps {
        let fail = |message: String| (step.line, message);
        match step.kind.as_str() {
            "options" => {
                options = read_options(&step.body).map_err(fail)?;
                if let Some(state) = state.as_mut() {
                    state.document.set_options(options.clone());
                }
            }
            "text" => {
                let (text, selection) = carets(&step.body).map_err(fail)?;
                let document = Document::new(&text, options.clone());
                state = Some(State {
                    text,
                    selection,
                    document,
                    stepped: false,
                });
            }
            kind => {
                let Some(State {
                    text,
                    selection,
                    document,
                    stepped,
                }) = state.as_mut()
                else {
                    return Err(fail(format!("a `{kind}` fence before the case's `text`")));
                };
                let setting = kind == "marks" && !*stepped;
                *stepped = true;
                match kind {
                    "marks" if setting => {
                        let marks = read_marks(text, &step.body).map_err(fail)?;
                        document.set_marks(marks);
                        *selection = document.snap(*selection);
                    }
                    "marks" => {
                        checks += 1;
                        let got = show_marks(text, document.marks());
                        if got != step.body {
                            return Err(fail(differs("marks", &step.body, &got)));
                        }
                    }
                    "view" => {
                        checks += 1;
                        let marks = document.marks().to_vec();
                        let whole = look_marked(text, &marks, &options);
                        let got = view(text, &whole, *selection);
                        if got != step.body {
                            return Err(fail(differs("view", &step.body, &got)));
                        }
                        same_look(document, &whole, *selection, "as edited").map_err(fail)?;
                        let mut fresh = Document::new(text, options.clone());
                        fresh.set_marks(marks.clone());
                        same_look(&fresh, &whole, *selection, "read at once").map_err(fail)?;
                        for (mut from, how) in reached(text, &options) {
                            from.set_marks(marks.clone());
                            same_look(&from, &whole, *selection, how).map_err(fail)?;
                        }
                    }
                    "directives" => {
                        checks += 1;
                        let whole = look_marked(text, document.marks(), &options);
                        let got = show_directives(text, &whole);
                        if got != step.body {
                            return Err(fail(differs("directives", &step.body, &got)));
                        }
                    }
                    "keys" => {
                        for line in step.body.lines().filter(|line| !line.trim().is_empty()) {
                            press(text, selection, document, line).map_err(fail)?;
                            let whole = look_marked(text, document.marks(), &options);
                            same_look(document, &whole, *selection, line).map_err(fail)?;
                        }
                    }
                    "expect" => {
                        checks += 1;
                        let got = with_carets(text, *selection);
                        if got != step.body {
                            return Err(fail(differs("text", &step.body, &got)));
                        }
                    }
                    _ => unreachable!(),
                }
            }
        }
    }
    if checks == 0 {
        return Err((first, "a case with no `view` or `expect`".into()));
    }
    Ok(())
}

/// Checks that a document holds `whole`'s look, saying `how` it got there.
fn same_look(document: &Document, whole: &Look, selection: Range, how: &str) -> Result<(), String> {
    let got = document.look();
    if got == *whole {
        return Ok(());
    }
    let text = document.text();
    let expected = view(text, whole, selection);
    let shown = view(text, &got, selection);
    let mut message = differs(&format!("view of a document {how}"), &expected, &shown);
    if expected == shown {
        let _ = write!(
            message,
            "  the views match, the looks don't:\n    whole: {whole:?}\n    document: {got:?}"
        );
    }
    Err(message)
}

/// Documents brought to `text` by a change from another text: from an
/// empty one, from the text without its middle third, and from the text
/// under an opening fence, which takes all of it in until it goes.
fn reached(text: &str, options: &Options) -> Vec<(Document, &'static str)> {
    let mut out = Vec::new();
    let mut empty = Document::new("", options.clone());
    empty.replace(Range::caret(0), text);
    out.push((empty, "typed into an empty one"));
    let floor = |at: usize| {
        (0..=at)
            .rev()
            .find(|&at| text.is_char_boundary(at))
            .unwrap_or(0)
    };
    let (from, to) = (floor(text.len() / 3), floor(text.len() * 2 / 3));
    let mut gap = String::with_capacity(text.len());
    gap.push_str(&text[..from]);
    gap.push_str(&text[to..]);
    let mut middle = Document::new(&gap, options.clone());
    middle.replace(Range::caret(from), &text[from..to]);
    out.push((middle, "given back its middle"));
    let mut fenced = Document::new(&format!("```\n{text}"), options.clone());
    fenced.replace(Range::new(0, 4), "");
    out.push((fenced, "freed of a fence"));
    out
}

fn differs(what: &str, expected: &str, got: &str) -> String {
    let mut out = String::new();
    let _ = writeln!(out, "  expected {what}:");
    for line in expected.split('\n') {
        let _ = writeln!(out, "    {line}");
    }
    let _ = writeln!(out, "  got:");
    for line in got.split('\n') {
        let _ = writeln!(out, "    {line}");
    }
    out
}

/// Text with one `‸` for the caret, or two around a selection.
fn carets(marked: &str) -> Result<(String, Range), String> {
    let at: Vec<usize> = marked
        .match_indices(CARET)
        .enumerate()
        .map(|(index, (at, _))| at - index * CARET.len_utf8())
        .collect();
    let text = marked.replace(CARET, "");
    match at[..] {
        [caret] => Ok((text, Range::caret(caret))),
        [from, to] => Ok((text, Range::new(from, to))),
        [] => Err("the text needs a ‸ for the caret".into()),
        _ => Err("more than two ‸ in the text".into()),
    }
}

fn with_carets(text: &str, selection: Range) -> String {
    let mut out = String::with_capacity(text.len() + 6);
    out.push_str(&text[..selection.from]);
    out.push(CARET);
    if !selection.is_empty() {
        out.push_str(&text[selection.from..selection.to]);
        out.push(CARET);
    }
    out.push_str(&text[selection.to..]);
    out
}

fn read_options(body: &str) -> Result<Options, String> {
    let mut options = Options::note();
    for line in body.lines().map(str::trim).filter(|line| !line.is_empty()) {
        let (word, rest) = line.split_once(' ').unwrap_or((line, ""));
        let rest = rest.trim();
        let on = match rest {
            "on" => Some(true),
            "off" => Some(false),
            _ => None,
        };
        match (word, on) {
            ("note", _) => options = Options::note(),
            ("message", _) => options = Options::message(),
            ("no-blocks", _) => options.blocks.clear(),
            ("fence", _) if !rest.is_empty() => options.blocks.push(BlockRule::fence(rest)),
            ("directive", _) if !rest.is_empty() => {
                let mut words = rest.split_whitespace();
                let name = words.next().unwrap_or_default();
                let forms = words
                    .map(|word| match word {
                        "container" => Ok(Form::Container),
                        "leaf" => Ok(Form::Leaf),
                        "text" => Ok(Form::Text),
                        _ => Err(format!("a directive form it doesn't know: {word}")),
                    })
                    .collect::<Result<Vec<Form>, String>>()?;
                if forms.is_empty() {
                    options.blocks.push(BlockRule::directive(name));
                } else {
                    options.directives.push(DirectiveRule::new(name, &forms));
                }
            }
            ("fold_lines", Some(on)) => options.fold_lines = on,
            ("bullets", Some(on)) => options.bullets = on,
            ("tasks", Some(on)) => options.tasks = on,
            ("math", Some(on)) => options.math = on,
            ("images", Some(on)) => options.images = on,
            ("html", Some(on)) => options.html = on,
            ("max_block", _) if rest.parse::<usize>().is_ok() => {
                options.max_block = rest.parse().unwrap_or(options.max_block);
            }
            _ => return Err(format!("an option it doesn't know: {line}")),
        }
    }
    Ok(options)
}

/// One line of a `keys` fence, pressed in the text and in the document,
/// which must agree on what each key does.
fn press(
    text: &mut String,
    selection: &mut Range,
    document: &mut Document,
    line: &str,
) -> Result<(), String> {
    let line = line.trim_end();
    let unquote = |typed: &'_ str| -> String {
        typed
            .strip_prefix('"')
            .and_then(|inner| inner.strip_suffix('"'))
            .unwrap_or(typed)
            .to_owned()
    };
    if let Some(rest) = line.strip_prefix("mark ") {
        let mut words = rest.splitn(3, ' ');
        let (Some(id), Some(kind), Some(inserted)) = (words.next(), words.next(), words.next())
        else {
            return Err(format!("a mark to insert it can't read: {line}"));
        };
        let inserted = unquote(inserted);
        let range = document.widen(*selection);
        document.insert_mark(*selection, id, kind, &inserted);
        replace(text, selection, range, &inserted);
        return in_step(text, document);
    }
    if let Some(typed) = line.strip_prefix("type ") {
        let typed = unquote(typed);
        for char in typed.chars() {
            let range = document.widen(*selection);
            document.replace(range, char.encode_utf8(&mut [0; 4]));
            replace(text, selection, range, char.encode_utf8(&mut [0; 4]));
        }
        return in_step(text, document);
    }
    let pressed = match line {
        "Enter" => Key::Enter,
        "Tab" => Key::Tab,
        "Shift-Tab" => Key::ShiftTab,
        "Backspace" => Key::Backspace,
        "Delete" => Key::Delete,
        "Left" => Key::Left,
        "Right" => Key::Right,
        "Toggle" => {
            let edit = toggle_task(text, selection.from);
            let ticked = document.toggle_task(selection.from);
            if ticked != edit {
                return Err(format!(
                    "the document toggles {ticked:?} where the whole text toggles {edit:?}"
                ));
            }
            if let Some(edit) = edit {
                apply(text, selection, &edit)?;
                document.apply(&edit);
            }
            return in_step(text, document);
        }
        _ => return Err(format!("a key it doesn't know: {line}")),
    };
    let pressed_in = document.key(*selection, pressed);
    // Only the document knows the marks, so with any the whole text has
    // nothing to agree with.
    let edit = if document.marks().is_empty() {
        key(text, *selection, pressed)
    } else {
        pressed_in.clone()
    };
    if pressed_in != edit {
        return Err(format!(
            "the document's {line} gives {pressed_in:?} where the whole text's gives {edit:?}"
        ));
    }
    if let Some(edit) = edit {
        apply(text, selection, &edit)?;
        document.apply(&edit);
        return in_step(text, document);
    }
    // What a plain text view does with the key.
    let before = text[..selection.from].char_indices().next_back();
    let after = text[selection.to..].chars().next();
    let (range, insert) = match pressed {
        Key::Enter => (*selection, "\n"),
        Key::Tab => (*selection, "\t"),
        Key::ShiftTab => return Ok(()),
        Key::Backspace | Key::Delete if !selection.is_empty() => (*selection, ""),
        Key::Backspace => match before {
            Some((before, _)) => (Range::new(before, selection.from), ""),
            None => return Ok(()),
        },
        Key::Delete => match after {
            Some(char) => (Range::new(selection.to, selection.to + char.len_utf8()), ""),
            None => return Ok(()),
        },
        Key::Left => {
            *selection = match before {
                Some(_) if !selection.is_empty() => Range::caret(selection.from),
                Some((before, _)) => Range::caret(before),
                None => Range::caret(selection.from),
            };
            return Ok(());
        }
        Key::Right => {
            *selection = match after {
                Some(_) if !selection.is_empty() => Range::caret(selection.to),
                Some(char) => Range::caret(selection.to + char.len_utf8()),
                None => Range::caret(selection.to),
            };
            return Ok(());
        }
    };
    let range = document.widen(range);
    document.replace(range, insert);
    replace(text, selection, range, insert);
    in_step(text, document)
}

/// The marks a `marks` fence sets, one per line as `id from..to kind`,
/// counting characters.
fn read_marks(text: &str, body: &str) -> Result<Vec<Mark>, String> {
    let byte = |at: usize| {
        text.char_indices()
            .map(|(at, _)| at)
            .chain([text.len()])
            .nth(at)
            .ok_or_else(|| format!("a mark past the text's end: {at}"))
    };
    let mut marks = Vec::new();
    for line in body.lines().map(str::trim).filter(|line| !line.is_empty()) {
        let words: Vec<&str> = line.split_whitespace().collect();
        let [id, range, kind] = words[..] else {
            return Err(format!("a mark it can't read: {line}"));
        };
        let Some((from, to)) = range.split_once("..") else {
            return Err(format!("a mark's range it can't read: {line}"));
        };
        let number = |at: &str| {
            at.parse::<usize>()
                .map_err(|_| format!("not a number: {at}"))
        };
        marks.push(Mark {
            id: id.to_owned(),
            range: Range::new(byte(number(from)?)?, byte(number(to)?)?),
            kind: kind.to_owned(),
        });
    }
    Ok(marks)
}

/// The marks as a `marks` fence writes them.
fn show_marks(text: &str, marks: &[Mark]) -> String {
    let chars = |at: usize| text[..at].chars().count();
    marks
        .iter()
        .map(|mark| {
            let (from, to) = (chars(mark.range.from), chars(mark.range.to));
            format!("{} {from}..{to} {}", mark.id, mark.kind)
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// The directives a look draws, one per line in text order, as a
/// `directives` fence writes them: form, name, range in characters, then
/// the label in brackets, `#id`, each `.class` and each `key="value"`.
fn show_directives(text: &str, look: &Look) -> String {
    let mut found: Vec<&Directive> = look
        .markers
        .iter()
        .filter_map(|marker| match &marker.glyph {
            Some(Glyph::Directive(directive)) => Some(directive),
            Some(Glyph::Block(block)) => match &block.kind {
                BlockKind::Directive(directive) => Some(directive),
                _ => None,
            },
            _ => None,
        })
        .collect();
    found.sort_by_key(|directive| directive.range.from);
    found.dedup_by_key(|directive| directive.range);
    let chars = |at: usize| text[..at].chars().count();
    let quoted = |value: &str| {
        value
            .replace('\\', "\\\\")
            .replace('"', "\\\"")
            .replace('\n', "\\n")
    };
    found
        .iter()
        .map(|directive| {
            let form = match directive.form {
                Form::Container => "container",
                Form::Leaf => "leaf",
                Form::Text => "text",
            };
            let Range { from, to } = directive.range;
            let mut line = format!("{form} {} {}..{}", directive.name, chars(from), chars(to));
            if let Some(label) = &directive.label {
                let _ = write!(line, " [{}]", label.text);
            }
            let attributes = &directive.attributes;
            if let Some(id) = &attributes.id {
                let _ = write!(line, " #{id}");
            }
            for class in &attributes.classes {
                let _ = write!(line, " .{class}");
            }
            for (key, value) in &attributes.pairs {
                let _ = write!(line, " {key}=\"{}\"", quoted(value));
            }
            line
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// Checks that the document's text kept up with the case's.
fn in_step(text: &str, document: &Document) -> Result<(), String> {
    if document.text() == text {
        return Ok(());
    }
    Err(differs("document text", text, document.text()))
}

fn replace(text: &mut String, selection: &mut Range, range: Range, insert: &str) {
    text.replace_range(range.from..range.to, insert);
    *selection = Range::caret(range.from + insert.len());
}

/// Applies an edit after checking it's one a view could apply.
fn apply(text: &mut String, selection: &mut Range, edit: &Edit) -> Result<(), String> {
    let mut at = 0;
    for change in &edit.changes {
        let Range { from, to } = change.range;
        if from < at || to < from || to > text.len() {
            return Err(format!(
                "an edit with changes out of order or bounds: {edit:?}"
            ));
        }
        if !text.is_char_boundary(from) || !text.is_char_boundary(to) {
            return Err(format!("an edit that splits a character: {edit:?}"));
        }
        at = to;
    }
    let after = edit.apply(text);
    let Range { from, to } = edit.selection;
    if from > to || to > after.len() || !after.is_char_boundary(from) || !after.is_char_boundary(to)
    {
        return Err(format!("an edit whose selection is off its text: {edit:?}"));
    }
    *text = after;
    *selection = edit.selection;
    Ok(())
}
