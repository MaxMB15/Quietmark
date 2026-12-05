# A quiet note

Every character here is the **Markdown itself**, and the pane beside it holds the same bytes. Put the caret in this note's title to see its `#`, then move it away and the marker hides again.

## Emphasis and links

Text can be **strong**, *emphasised*, ~~struck~~, `code`, <mark>marked</mark> or a key like <kbd>Ctrl</kbd>. Click into a word and only its markers come back. Type `**bold**` and step out of it.

[A link](https://github.com/MaxMB15/Quietmark) opens with a click. Command-click it, or Ctrl-click off a Mac, to put the caret in it. The Click opens links button above switches the two. One line<br>and the next, after a break, with a footnote.[^1]

## Lists and tasks

- [x] Click a box to tick it
- [ ] Press Enter at the end of a task for the next one
  - [ ] Tab nests an item, Shift-Tab brings it back
- Backspace at the start of an item takes its box, then its bullet
- Enter on an empty item ends the list

1. Numbered lists
2. count on as you press Enter

## Quotes and callouts

> A line that starts with `>` is a quote,
> > and another `>` nests one inside it.

> [!TIP]
> A callout draws in its own colour. Click it and change `TIP` to `WARNING`.

## A table

| Feature | Shows | Done |
| :-- | :-: | --: |
| Markers | per token | yes |
| Tables | as a grid | yes |
| Pictures | in place | yes |

Click into a row to see its pipes. Type in a cell and watch the stored Markdown: the other rows keep their spacing.

## Code

Three backticks start a fence and three more close it. The page colours this one with its own small highlighter:

```js
// Totals the basket.
const total = items.reduce((sum, item) => sum + item.price, 0);
console.log(`total: ${total}`);
```

A fence named `flow` is drawn by this page, not by Quietmark. Click the drawing to edit its steps:

```flow
write -> read -> draw -> ship
```

## Pictures

A picture on a line of its own draws in place. Click it to see its source:

![The quiet mark](./mark.svg)

## Directives

The page registers three directives and draws each its own way, one in each form. Click the panel to edit its source:

:::panel[Heads up]{tone=info}
A container directive wraps lines.
Change info to warn or good, then step out.
:::

A leaf directive stands on its own line. The card keeps clicks for itself, so its Edit button opens the source:

::card[The quiet mark]{src=./mark.svg}

A text directive sits in a sentence: this note is :tag[draft]{tone=warn} for now.

## Pills

Pills are marks the page keeps beside the text, not in it: Ada Lovelace and Grace Hopper here are pills. The caret steps over a pill, Backspace takes it whole, and the stored Markdown holds only the names. Select a word and press **Add pill**.

---

[^1]: Footnotes number themselves.
