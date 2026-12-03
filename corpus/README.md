# The corpus

These files say how Quietmark behaves, as cases any editor built on it can
run. The Rust core runs them in `crates/quietmark/tests/corpus.rs`, and a
web or native view can run the same files against what it draws.

## A case

A case starts at a `##` heading, which is its name, and runs to the next
one. Its steps are the fences after the heading that name one of the kinds
below, in order. Anything else, prose or a fence of another kind, is a
comment. A `#` heading groups cases and means nothing.

````markdown
## Enter on a task starts another one

```text
- [ ] milk‸
```

```keys
Enter
type eggs
```

```expect
- [ ] milk
- [ ] eggs‸
```
````

The kinds:

- `text` sets the text. `‸` marks the caret, and two of them mark the ends
  of a selection.
- `view` is what a view shows of the text with the selection where it is.
  Each marker that hides gives way to what it draws, a line that folds goes
  away, and `‸` marks the selection again.
- `keys` presses keys, one per line, and `expect` is the text, with its
  selection, after them.
- `options` changes what the look draws for the rest of the case. Each case
  starts with a note's options.

A fence's text is its lines joined with line breaks, with none after the
last line, so a text that ends with a line break ends with an empty line. A
fence of four backticks can hold one of three.

## What a view shows

A hidden marker that draws something shows as it:

| Drawn | Shows as |
| --- | --- |
| A bullet | `•` |
| A task's box | `☐`, or `☑` when ticked |
| A rule | `───` |
| A border between table cells | `│` |
| A `<br>` | `↵` |
| A footnote call | its number, as `⟦^1⟧` |
| A formula in a sentence | `⟦formula⟧` |
| A block drawn whole | its kind, as `⟦math⟧`, `⟦image⟧`, `⟦html⟧`, `⟦note⟧` for a `[!NOTE]` callout, `⟦mermaid⟧` for a fence the app draws, or `⟦:::cloze⟧` for a directive |

A view shows no styles, so `**bold**` with the caret off it shows as
`bold`.

## Keys

| Line | What it does |
| --- | --- |
| `Enter`, `Tab`, `Shift-Tab`, `Backspace` | Presses the key. Where Quietmark gives it no meaning, it does what a plain text box does: Enter and Tab type a line break or a tab, Backspace deletes the selection or the character before the caret, and Shift-Tab does nothing. |
| `type milk` | Types each character in turn, replacing the selection. Quotes keep spaces at the ends: `type "- [ ] "`. |
| `Toggle` | Ticks or unticks the task on the caret's line, as a click on its box does. |

## Options

One per line. A line can name a preset, `note` or `message`, turn a switch
`on` or `off` (`fold_lines`, `bullets`, `tasks`, `math`, `images`, `html`),
register a block the app draws (`fence mermaid`, `directive cloze`), drop
every registered block with `no-blocks`, or set the longest block that
reads as Markdown (`max_block 30`).
