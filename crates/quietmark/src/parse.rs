// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

//! The one way the crate calls the Markdown parser.

use std::panic::{AssertUnwindSafe, catch_unwind};

use markdown::ParseOptions;
use markdown::mdast::Node;

/// The tree of `source`, or `None` where the parser can't read it. Without
/// MDX it never returns an error, but it panics on a few texts, such as a
/// list item that ends inside an open fence followed by a list item of the
/// other kind (`- ```\n1. a`). A note being typed passes through such text
/// often enough that it reads as nothing rather than taking the app down.
/// A build that aborts on a panic still stops there.
pub(crate) fn mdast(source: &str, options: &ParseOptions) -> Option<Node> {
    catch_unwind(AssertUnwindSafe(|| markdown::to_mdast(source, options)))
        .ok()?
        .ok()
}
