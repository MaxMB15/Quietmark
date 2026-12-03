// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

//! Runs every case in the corpus, the files under `corpus/` at the top of
//! the repository. `corpus/README.md` says how a case is written. Set
//! `QUIETMARK_CASE` to part of a case's name to run only the cases that
//! match.

use std::fmt::Write as _;
use std::fs;
use std::path::{Path, PathBuf};

use quietmark::{BlockRule, Edit, Key, Options, Range, key, look, toggle_task, view};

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
            if only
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
}

struct Step {
    kind: String,
    body: String,
    /// The line its fence opens on, counting from 1.
    line: usize,
}

const KINDS: [&str; 5] = ["options", "text", "view", "keys", "expect"];

type Failure = (usize, String);

/// Each `## name` starts a case, and the fences after it that name one of
/// [`KINDS`] are its steps. Any other fence, and all prose, is left alone.
fn parse(source: &str) -> Result<Vec<Case>, Failure> {
    let mut cases: Vec<Case> = Vec::new();
    let mut lines = source.split('\n').enumerate();
    while let Some((index, line)) = lines.next() {
        if let Some(name) = line.strip_prefix("## ") {
            cases.push(Case {
                name: name.trim().to_owned(),
                steps: Vec::new(),
            });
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

fn run(case: &Case) -> Result<(), Failure> {
    let mut options = Options::note();
    let mut state: Option<(String, Range)> = None;
    let mut checks = 0;
    let first = case.steps.first().map_or(0, |step| step.line);
    for step in &case.steps {
        let fail = |message: String| (step.line, message);
        match step.kind.as_str() {
            "options" => options = read_options(&step.body).map_err(fail)?,
            "text" => state = Some(carets(&step.body).map_err(fail)?),
            kind => {
                let Some((text, selection)) = state.as_mut() else {
                    return Err(fail(format!("a `{kind}` fence before the case's `text`")));
                };
                match kind {
                    "view" => {
                        checks += 1;
                        let got = view(text, &look(text, &options), *selection);
                        if got != step.body {
                            return Err(fail(differs("view", &step.body, &got)));
                        }
                    }
                    "keys" => {
                        for line in step.body.lines().filter(|line| !line.trim().is_empty()) {
                            press(text, selection, line).map_err(fail)?;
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
                options.blocks.push(BlockRule::directive(rest));
            }
            ("fold_lines", Some(on)) => options.fold_lines = on,
            ("bullets", Some(on)) => options.bullets = on,
            ("tasks", Some(on)) => options.tasks = on,
            ("math", Some(on)) => options.math = on,
            ("images", Some(on)) => options.images = on,
            ("html", Some(on)) => options.html = on,
            _ => return Err(format!("an option it doesn't know: {line}")),
        }
    }
    Ok(options)
}

/// One line of a `keys` fence.
fn press(text: &mut String, selection: &mut Range, line: &str) -> Result<(), String> {
    let line = line.trim_end();
    if let Some(typed) = line.strip_prefix("type ") {
        let typed = typed
            .strip_prefix('"')
            .and_then(|inner| inner.strip_suffix('"'))
            .unwrap_or(typed);
        for char in typed.chars() {
            replace(text, selection, *selection, char.encode_utf8(&mut [0; 4]));
        }
        return Ok(());
    }
    let pressed = match line {
        "Enter" => Key::Enter,
        "Tab" => Key::Tab,
        "Shift-Tab" => Key::ShiftTab,
        "Backspace" => Key::Backspace,
        "Toggle" => {
            if let Some(edit) = toggle_task(text, selection.from) {
                apply(text, selection, &edit)?;
            }
            return Ok(());
        }
        _ => return Err(format!("a key it doesn't know: {line}")),
    };
    if let Some(edit) = key(text, *selection, pressed) {
        return apply(text, selection, &edit);
    }
    // What a plain text view does with the key.
    match pressed {
        Key::Enter => replace(text, selection, *selection, "\n"),
        Key::Tab => replace(text, selection, *selection, "\t"),
        Key::ShiftTab => {}
        Key::Backspace if !selection.is_empty() => replace(text, selection, *selection, ""),
        Key::Backspace => {
            if let Some((before, _)) = text[..selection.from].char_indices().next_back() {
                replace(text, selection, Range::new(before, selection.from), "");
            }
        }
    }
    Ok(())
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
