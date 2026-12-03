# Vendored crates

## markdown 1.0.0

`vendor/markdown` is [markdown](https://crates.io/crates/markdown) 1.0.0 as
published on crates.io (MIT, see `vendor/markdown/license`), with one change
in `src/construct/list_item.rs`. The root `Cargo.toml` swaps it in through
`[patch.crates-io]`, so every build made from this repository uses it: the
tests, the WebAssembly package and the Apple framework.

**The bug.** To find where a list item ends, the list resolver skipped past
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

The `quietmark` crate still names `markdown = "1.0.0"`. A build of it from
crates.io gets the stock parser and its `catch_unwind` guard, which reads
such text as empty where panics unwind.

When a fixed markdown release comes out, delete this folder and the
`[patch.crates-io]` and `exclude` entries in the root `Cargo.toml`.
