// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

//! A table, which a view lays out as a grid around its cells' text. The
//! `|` between cells hide while the selection is off their row, and the
//! delimiter row, which the tree has no node for, hides while the
//! selection is off the table.

use markdown::mdast::{self, AlignKind, Node};

use super::Builder;
use crate::{Align, Glyph, Range, Row, Table};

impl Builder<'_> {
    pub(super) fn table(&mut self, table: &mdast::Table, range: Range, top: bool) {
        let first = self.lines.of(range.from);
        let last = self.lines.of(range.to);
        for line in first..=last {
            self.line(line).table = true;
        }
        let mut rows = Vec::with_capacity(table.children.len());
        for row in &table.children {
            let (Node::TableRow(cells), Some(row_range)) = (row, self.range_of(row)) else {
                continue;
            };
            let count = cells.children.len();
            let mut texts = Vec::with_capacity(count);
            for (index, cell) in cells.children.iter().enumerate() {
                if let Some(cell) = self.range_of(cell) {
                    texts.push(self.cell(cell, index + 1 == count, row_range));
                }
            }
            rows.push(Row {
                range: row_range,
                cells: texts,
            });
        }
        let Some(header) = rows.first() else {
            return;
        };
        let line = self.lines.of(header.range.to) + 1;
        // In a list or a quote the line starts with their marks, which
        // stay, so only the row itself hides and the line stays put.
        let row = |start: usize, text: &str| {
            let at = if top {
                0
            } else {
                text.find(['|', '-', ':']).unwrap_or(text.len())
            };
            Range::new(start + at, start + text.len())
        };
        let inline = self.delimiter_on_header_line(header.range.to);
        let delimiter = match inline {
            Some(start) => {
                let rest = self.text.get(start..).unwrap_or("");
                let end = rest.find(['\r', '\n']).unwrap_or(rest.len());
                row(start, &rest[..end])
            }
            None if top => self.lines.range(line, line),
            None => row(self.lines.start(line), self.lines.content(line)),
        };
        if self.options.fold_lines {
            let fold = (top && inline.is_none()).then_some(line);
            self.marker_with(delimiter.from, delimiter.to, Some(range), None, fold);
        } else {
            self.marker(delimiter.from, delimiter.to, None);
        }
        self.tables.push(Table {
            range,
            align: table
                .align
                .iter()
                .map(|align| match align {
                    AlignKind::Left => Align::Left,
                    AlignKind::Right => Align::Right,
                    AlignKind::Center => Align::Center,
                    AlignKind::None => Align::None,
                })
                .collect(),
            delimiter,
            rows,
        });
    }

    /// Where the delimiter row starts when it shares the header's line. The
    /// parser ends a line at a lone `\r` too, where a line here goes on to
    /// the next `\n`, so after a header row that ends in one the delimiter
    /// row is the rest of the same line.
    fn delimiter_on_header_line(&self, header_end: usize) -> Option<usize> {
        let rest = self.text.get(header_end..)?;
        let after = rest.trim_start_matches([' ', '\t']);
        let lone = after.starts_with('\r') && !after.starts_with("\r\n");
        lone.then(|| header_end + rest.len() - after.len() + 1)
    }

    /// A cell's text without the spaces around it, after its `|` hide as
    /// borders. The tree gives each cell from its leading `|`, if it has
    /// one, through the spaces after its text, and the last cell through
    /// the row's closing `|`.
    fn cell(&mut self, cell: Range, last: bool, row: Range) -> Range {
        let bytes = self.text.as_bytes();
        let blank = |byte: u8| matches!(byte, b' ' | b'\t' | b'\r');
        let mut from = cell.from;
        while from < cell.to && blank(bytes[from]) {
            from += 1;
        }
        let mut to = cell.to;
        while to > from && blank(bytes[to - 1]) {
            to -= 1;
        }
        let border = |builder: &mut Self, at: usize| {
            builder.marker_with(at, at + 1, Some(row), Some(Glyph::CellBorder), None);
        };
        let mut start = from;
        if from < to && bytes[from] == b'|' {
            border(self, from);
            start = from + 1;
        }
        // A `|` after an odd run of backslashes is escaped, and text.
        if last && to > start && bytes[to - 1] == b'|' {
            let slashes = bytes[start..to - 1]
                .iter()
                .rev()
                .take_while(|&&byte| byte == b'\\')
                .count();
            if slashes % 2 == 0 {
                border(self, to - 1);
                to -= 1;
            }
        }
        let mut text_from = start;
        while text_from < to && blank(bytes[text_from]) {
            text_from += 1;
        }
        let mut text_to = to;
        while text_to > text_from && blank(bytes[text_to - 1]) {
            text_to -= 1;
        }
        if text_from < text_to {
            return Range::new(text_from, text_to);
        }
        // An empty cell: where its text would go, past one space after
        // its `|`.
        let at = if start < to && matches!(bytes[start], b' ' | b'\t') {
            start + 1
        } else {
            start
        };
        Range::caret(at)
    }
}
