// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

use crate::{Definitions, Look, Options};

/// How `text` looks.
pub fn look(text: &str, options: &Options) -> Look {
    look_with(text, options, &Definitions::default())
}

/// How `text` looks when it's one block of a longer text, whose other
/// blocks hold `defined`. A reference link or a footnote call only reads as
/// one when its definition is somewhere in the text.
pub fn look_with(text: &str, options: &Options, defined: &Definitions) -> Look {
    let _ = (text, options, defined);
    Look::default()
}
