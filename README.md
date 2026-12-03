# Quietmark

Quietmark is live-preview Markdown editing that never rewrites your text.

You edit the Markdown itself. While the caret is away, `**bold**` reads as
bold, `- [ ] milk` as a box beside "milk", and a table as a grid. Move the
caret onto a token and only that token shows its syntax again, so you can
edit it. Every list, task and table is made and removed by typing, and an
edit changes only the characters you typed: filling in a table cell never
pads the rest of the table.

## How it's built

The rules live in one Rust core, so every platform behaves the same:

- `crates/quietmark` reads the text with
  [markdown-rs](https://github.com/wooorm/markdown-rs) and says how it looks:
  which spans are styled, which markers hide while the selection is off
  them, and what draws in their place. It also says what Enter, Tab and
  Backspace do in lists, tasks and quotes. It counts in UTF-8 bytes, and
  `Utf16Map` converts for views that count in UTF-16.
- `corpus/` holds the behaviour as plain Markdown cases, which every
  binding runs. See [corpus/README.md](corpus/README.md).

Views for the web, iOS and Android, built on the core, are on the way.

## Building

```sh
cargo test
```

Set `QUIETMARK_CASE` to part of a case's name to run only the corpus cases
that match it.

## License

MIT. See [LICENSE](LICENSE).
