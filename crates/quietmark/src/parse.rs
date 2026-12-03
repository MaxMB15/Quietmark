// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

//! The one way the crate calls the Markdown parser.

use std::panic::{AssertUnwindSafe, catch_unwind};

use markdown::ParseOptions;
use markdown::mdast::Node;

/// The tree of `source`, or `None` where the parser can't read it. Without
/// MDX it never returns an error. Stock markdown 1.0.0 panics on a list
/// item that a fence ends, followed by a list item of the other kind
/// (`- ```\n1. a`). This repository builds a fixed copy (see
/// `vendor/README.md`), but a build of this crate from crates.io gets the
/// stock one, and there such text reads as nothing rather than taking the
/// app down. A build that aborts on a panic still stops there.
pub(crate) fn mdast(source: &str, options: &ParseOptions) -> Option<Node> {
    catch_unwind(AssertUnwindSafe(|| markdown::to_mdast(source, options)))
        .ok()?
        .ok()
}
