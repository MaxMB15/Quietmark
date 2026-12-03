# Vendored crates

## markdown 1.0.0

`vendor/markdown` is [markdown](https://crates.io/crates/markdown) 1.0.0 as
published on crates.io (MIT, see `vendor/markdown/license`), with three
changes, in `src/construct/list_item.rs`, `src/construct/gfm_table.rs` and
`src/util/normalize_identifier.rs`. The root `Cargo.toml` swaps it in through
`[patch.crates-io]`, so every build made from this repository uses it: the
tests, the WebAssembly package, the Apple framework and the Android libraries.

**Lists.** To find where a list item ends, the list resolver skipped past
every list item that came right after it with no event between. That only
happens when a fenced code block or a formula ends the item, because the
fence then holds the item's last line ending. The next item was taken as
part of the first:

- items of the same kind nested into a list inside the list
  (`- ```\n- a`);
- items of the other kind made the parser panic
  (`- ```\n1. a`: "mismatched (non-jsx): ListUnordered / ListOrdered").

A note being typed passes through such text often, and a WebAssembly build
can't catch the panic, so the page's editor stopped. The change finds the
item's own exit instead. The bug is
[markdown-rs#23](https://github.com/wooorm/markdown-rs/issues/23), open
since 2022.

**Tables.** A table head row that ends in `|` inside a quote or a list item,
followed by a lazy line, isn't a table. The table code backed out without
forgetting the `|` it had seen. That stayed set across blank lines and
headings, so the next table whose head started with `|` counted a cell too
many and read as text (`> b\n| a |\n| - |\n\n| a |\n| - |`). The change
clears it when the head backs out.

**Labels.** A reference and a definition match when their labels have the
same words, with gaps collapsed and case folded. The port of that rule left
out a label's first gap when the label started with a word, so `[r ef]`
matched `[ref]:` and `[ab c]` matched `[a bc]:`. The change keeps a space
between every two words, as micromark and CommonMark do.

The `quietmark` crate still names `markdown = "1.0.0"`. A build of it from
crates.io gets the stock parser: its `catch_unwind` guard reads text the
list bug panics on as empty where panics unwind, and the other two stay.

When a markdown release fixes all three, delete this folder and the
`[patch.crates-io]` and `exclude` entries in the root `Cargo.toml`.
