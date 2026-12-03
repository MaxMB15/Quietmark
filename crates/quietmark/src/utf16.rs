// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

/// Converts offsets between UTF-8 bytes, which the core counts in, and
/// UTF-16 code units, which a web page and UIKit count in. It only keeps
/// the characters wider than one byte, so ASCII text costs nothing.
#[derive(Clone, Debug, Default)]
pub struct Utf16Map {
    /// Each character that takes more than one byte, in text order.
    wide: Vec<Wide>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Wide {
    byte: usize,
    unit: usize,
    bytes: usize,
    units: usize,
}

impl Utf16Map {
    pub fn new(text: &str) -> Self {
        let mut wide = Vec::new();
        Self::read(text, 0, 0, &mut wide);
        Self { wide }
    }

    /// Follows the text's bytes `from..to` being replaced with `insert`,
    /// both on character boundaries. Only the characters wider than one
    /// byte after `from` are touched, so a keystroke in a long ASCII text
    /// costs nothing like reading the text again.
    pub fn replace(&mut self, from: usize, to: usize, insert: &str) {
        let start = self.to_utf16(from);
        let removed = self.to_utf16(to) - start;
        let mut fresh = Vec::new();
        let added = Self::read(insert, from, start, &mut fresh);
        let low = self.wide.partition_point(|each| each.byte < from);
        let high = self.wide.partition_point(|each| each.byte < to);
        // What follows the replaced bytes starts at `to` or later, so the
        // shifts can't run below zero.
        for each in &mut self.wide[high..] {
            each.byte = each.byte - to + from + insert.len();
            each.unit = each.unit - removed + added;
        }
        self.wide.splice(low..high, fresh);
    }

    /// Adds the wide characters of `text`, which starts at `byte` and
    /// `unit`, and returns how many units it takes.
    fn read(text: &str, byte: usize, unit: usize, wide: &mut Vec<Wide>) -> usize {
        let mut units = 0;
        for (at, char) in text.char_indices() {
            let bytes = char.len_utf8();
            if bytes > 1 {
                wide.push(Wide {
                    byte: byte + at,
                    unit: unit + units,
                    bytes,
                    units: char.len_utf16(),
                });
            }
            units += char.len_utf16();
        }
        units
    }

    /// The UTF-16 offset of a byte offset. One inside a character counts as
    /// its start.
    pub fn to_utf16(&self, byte: usize) -> usize {
        let index = self.wide.partition_point(|each| each.byte <= byte);
        match index.checked_sub(1).map(|at| self.wide[at]) {
            None => byte,
            Some(each) if byte < each.byte + each.bytes => each.unit,
            Some(each) => each.unit + each.units + (byte - each.byte - each.bytes),
        }
    }

    /// The byte offset of a UTF-16 offset. One between a surrogate pair's
    /// halves counts as the character's start.
    pub fn to_byte(&self, unit: usize) -> usize {
        let index = self.wide.partition_point(|each| each.unit <= unit);
        match index.checked_sub(1).map(|at| self.wide[at]) {
            None => unit,
            Some(each) if unit < each.unit + each.units => each.byte,
            Some(each) => each.byte + each.bytes + (unit - each.unit - each.units),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::Utf16Map;

    #[test]
    fn counts_each_way() {
        let text = "a é 😀 b";
        let map = Utf16Map::new(text);
        for (byte, char) in text.char_indices() {
            let unit = text[..byte].encode_utf16().count();
            assert_eq!(map.to_utf16(byte), unit, "{char}");
            assert_eq!(map.to_byte(unit), byte, "{char}");
        }
        assert_eq!(map.to_utf16(text.len()), text.encode_utf16().count());
        assert_eq!(map.to_byte(text.encode_utf16().count()), text.len());
    }

    #[test]
    fn follows_a_replacement() {
        let texts = ["", "plain", "a é 😀 b", "😀😀", "éé\nüü"];
        let inserts = ["", "x", "é", "😀 é", "\n\n"];
        for text in texts {
            let bounds: Vec<usize> = text
                .char_indices()
                .map(|(at, _)| at)
                .chain([text.len()])
                .collect();
            for (index, &from) in bounds.iter().enumerate() {
                for &to in &bounds[index..] {
                    for insert in inserts {
                        let mut map = Utf16Map::new(text);
                        map.replace(from, to, insert);
                        let after = [&text[..from], insert, &text[to..]].concat();
                        assert_eq!(
                            map.wide,
                            Utf16Map::new(&after).wide,
                            "{text:?} {from}..{to} {insert:?}"
                        );
                    }
                }
            }
        }
    }

    #[test]
    fn rounds_down_inside_a_character() {
        let map = Utf16Map::new("😀x");
        assert_eq!(map.to_utf16(2), 0);
        assert_eq!(map.to_byte(1), 0);
        assert_eq!(map.to_utf16(4), 2);
    }
}
