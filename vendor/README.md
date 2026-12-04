# Vendored crates

## markdown 1.0.0

`vendor/markdown` is [markdown](https://crates.io/crates/markdown) 1.0.0 as
published on crates.io (MIT, see `vendor/markdown/license`), with three
fixes, in `src/construct/list_item.rs`, `src/construct/gfm_table.rs` and
`src/util/normalize_identifier.rs`, and one addition, directives. The root
`Cargo.toml` swaps it in through `[patch.crates-io]`, so every build made
from this repository uses it: the tests, the WebAssembly package, the Apple
framework and the Android libraries.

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

**Directives.** markdown-rs has no directives, so the copy reads the text
and leaf forms of the [generic directives
proposal](https://talk.commonmark.org/t/generic-directives-plugins-syntax/444)
as [micromark-extension-directive](https://github.com/micromark/micromark-extension-directive)
reads them, ported from its tokenizers: `:name[label]{attributes}` in a
sentence and `::name[label]{attributes}` on a line of its own. Two new
switches in `Constructs`, `directive_text` and `directive_leaf`, both off by
default, turn them on, and the tree gets `Node::TextDirective` and
`Node::LeafDirective`, which hold the name, the label's children and
position, and the attributes in the order written with character
references decoded. The new code is in `src/construct/directive.rs`, with
its events in `src/event.rs` and `src/state.rs` and its nodes in
`src/mdast.rs` and `src/to_mdast.rs`. Containers, `:::name`, aren't read
here: Quietmark finds them from the text's lines.

Three small changes go with it. The data resolver no longer merges data
that is linked, which a label running over lines is, since its links point
at those events. `util::character_reference::parse_with` decodes the
references in an attribute value, and stops at the value's end rather than
reading past a `&` there. An attribute's line endings don't end a phrasing
node in `to_mdast`.

The `quietmark` crate still names `markdown = "1.0.0"`, and the stock
parser has no directives, so a build of it from crates.io fails. That is
why the crates aren't published.

When a markdown release fixes all three bugs and reads directives, delete
this folder and the `[patch.crates-io]` and `exclude` entries in the root
`Cargo.toml`.
