// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

//! The reads of blocks a change took away while their text stayed.
//!
//! A fence typed above the rest of a note takes every block after it into
//! its code, and taking it off splits them out again, each with the text it
//! had. A block's read depends only on its text, what comes after it, how
//! the block before it ends, the `$` stand-in and the definitions written
//! before it, so the reads the fence took away are still good, and the
//! blocks read from here instead of being parsed again.
//!
//! A block's text is what reads, with its marks masked, and a read's
//! strings come from the block as written, so a read with marks keeps that
//! too.
//!
//! The definitions are the one input kept apart from the rest: the blocks
//! the fence holds back define nothing while it's open, so a block that
//! comes back finds the definitions it read with gone until the reading
//! after it brings them back. A read is taken whatever definitions it read
//! with, and the document reads it again only if those turn out not to be
//! the ones in effect once the change is read.

use std::collections::{HashMap, VecDeque};
use std::fmt;

use crate::Look;

/// The reads, by their block's text.
#[derive(Clone, Default)]
pub(super) struct Kept {
    reads: HashMap<Box<str>, Vec<Entry>>,
    /// The changes that kept reads, oldest first, each with the bytes of
    /// text its reads still hold. The oldest goes first when they hold too
    /// much.
    changes: VecDeque<(u64, usize)>,
    next: u64,
    bytes: usize,
}

/// A read kept, with what it read after besides its own text.
#[derive(Clone)]
pub(super) struct Entry {
    written: Option<Box<str>>,
    after: Box<str>,
    after_held: bool,
    dollar: Option<u8>,
    change: u64,
    pub read: KeptRead,
}

/// What a block's read gave, and the definitions it read after.
#[derive(Clone)]
pub(super) struct KeptRead {
    pub look: Look,
    pub calls: Vec<(String, bool)>,
    pub held: bool,
    /// The definitions as [`crate::look::Labels::prefix`] wrote them out.
    pub prefix: String,
}

/// A block to keep the read of.
pub(super) struct Keep {
    pub text: String,
    /// The block as written, when its marks make it differ from its text.
    pub written: Option<String>,
    pub after: String,
    pub after_held: bool,
    pub dollar: Option<u8>,
    pub read: KeptRead,
}

impl Kept {
    pub fn is_empty(&self) -> bool {
        self.reads.is_empty()
    }

    pub fn clear(&mut self) {
        *self = Self::default();
    }

    /// How many texts have a read kept.
    #[cfg(test)]
    pub fn texts(&self) -> usize {
        self.reads.len()
    }

    /// Takes a read of `text`, written as `written` says, made with the
    /// same inputs but for the definitions, if there is one.
    pub fn take(
        &mut self,
        text: &str,
        written: Option<&str>,
        after: &str,
        after_held: bool,
        dollar: Option<u8>,
    ) -> Option<KeptRead> {
        let list = self.reads.get_mut(text)?;
        let index = list.iter().rposition(|kept| {
            kept.after_held == after_held
                && kept.dollar == dollar
                && *kept.after == *after
                && kept.written.as_deref() == written
        })?;
        let kept = list.swap_remove(index);
        if list.is_empty() {
            self.reads.remove(text);
        }
        let held = text.len() + kept.after.len() + written.map_or(0, str::len);
        self.bytes -= held;
        if let Some(at) = self.changes.iter().position(|(id, _)| *id == kept.change) {
            self.changes[at].1 -= held;
            if self.changes[at].1 == 0 {
                self.changes.remove(at);
            }
        }
        Some(kept.read)
    }

    /// Keeps the reads one change took away, then lets go of the oldest
    /// changes' reads while they hold more than `limit` bytes of text, but
    /// never this change's.
    pub fn keep(&mut self, blocks: Vec<Keep>, limit: usize) {
        if blocks.is_empty() {
            return;
        }
        let change = self.next;
        self.next += 1;
        let mut bytes = 0;
        for block in blocks {
            bytes += block.text.len()
                + block.after.len()
                + block.written.as_ref().map_or(0, String::len);
            self.reads
                .entry(block.text.into_boxed_str())
                .or_default()
                .push(Entry {
                    written: block.written.map(String::into_boxed_str),
                    after: block.after.into_boxed_str(),
                    after_held: block.after_held,
                    dollar: block.dollar,
                    change,
                    read: block.read,
                });
        }
        self.bytes += bytes;
        self.changes.push_back((change, bytes));
        while self.bytes > limit && self.changes.len() > 1 {
            let Some((oldest, held)) = self.changes.pop_front() else {
                break;
            };
            self.bytes -= held;
            self.reads.retain(|_, list| {
                list.retain(|kept| kept.change != oldest);
                !list.is_empty()
            });
        }
    }
}

impl fmt::Debug for Kept {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Kept")
            .field("texts", &self.reads.len())
            .field("bytes", &self.bytes)
            .finish()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn block(text: &str, after: &str, after_held: bool, dollar: Option<u8>) -> Keep {
        Keep {
            text: text.to_owned(),
            written: None,
            after: after.to_owned(),
            after_held,
            dollar,
            read: KeptRead {
                look: Look::default(),
                calls: Vec::new(),
                held: false,
                prefix: text.to_uppercase(),
            },
        }
    }

    #[test]
    fn a_read_is_taken_once_and_only_with_the_same_inputs() {
        let mut kept = Kept::default();
        kept.keep(vec![block("a", "\n", false, None)], 100);
        assert!(kept.take("b", None, "\n", false, None).is_none());
        assert!(kept.take("a", None, "", false, None).is_none());
        assert!(kept.take("a", None, "\n", true, None).is_none());
        assert!(kept.take("a", None, "\n", false, Some(b'%')).is_none());
        let taken = kept
            .take("a", None, "\n", false, None)
            .map(|read| read.prefix);
        assert_eq!(taken.as_deref(), Some("A"));
        assert!(kept.take("a", None, "\n", false, None).is_none());
        assert!(kept.is_empty());
        assert_eq!(kept.bytes, 0);
    }

    #[test]
    fn a_read_with_marks_is_taken_only_as_written() {
        let mut kept = Kept::default();
        let marked = Keep {
            written: Some("ab".to_owned()),
            ..block("a\u{1}", "\n", false, None)
        };
        kept.keep(vec![marked], 100);
        assert_eq!(kept.bytes, 5);
        assert!(kept.take("a\u{1}", None, "\n", false, None).is_none());
        assert!(kept.take("a\u{1}", Some("ac"), "\n", false, None).is_none());
        assert!(kept.take("a\u{1}", Some("ab"), "\n", false, None).is_some());
        assert_eq!(kept.bytes, 0);
    }

    #[test]
    fn the_same_text_keeps_a_read_for_each_place() {
        let mut kept = Kept::default();
        kept.keep(
            vec![block("a", "\n", false, None), block("a", "\n", true, None)],
            100,
        );
        assert!(kept.take("a", None, "\n", true, None).is_some());
        assert!(kept.take("a", None, "\n", false, None).is_some());
        assert!(kept.is_empty());
    }

    #[test]
    fn the_oldest_reads_go_first_but_never_the_newest() {
        let mut kept = Kept::default();
        kept.keep(vec![block("one", "\n", false, None)], 8);
        kept.keep(vec![block("two", "\n", false, None)], 8);
        // Both fit: four bytes each.
        assert!(kept.reads.contains_key("one"));
        kept.keep(vec![block("three", "\n", false, None)], 8);
        assert!(!kept.reads.contains_key("one"));
        assert!(!kept.reads.contains_key("two"));
        assert!(kept.reads.contains_key("three"));
        // More than the limit in one change still keeps it all.
        kept.keep(vec![block("a long text", "\n", false, None)], 8);
        assert!(kept.reads.contains_key("a long text"));
        assert!(!kept.reads.contains_key("three"));
        assert_eq!(kept.bytes, 12);
        // A read taken from an older change counts against it no more.
        kept.keep(vec![block("b", "\n", false, None)], 100);
        assert!(kept.take("a long text", None, "\n", false, None).is_some());
        assert_eq!(kept.bytes, 2);
        assert_eq!(kept.changes, [(4, 2)]);
    }
}
