# A quiet note

Every character here is the **Markdown itself**. Put the caret in a word and its *markers* come back; move it away and they hide again. `Code`, ~~struck~~, <mark>marked</mark> and <kbd>Ctrl</kbd> text work too, and so does [a link](https://example.com), which opens with a Command-click.

## Lists and tasks

- [x] Read the text into blocks
- [ ] Draw each block
  - [ ] Tab nests an item, Shift-Tab brings it back
- A plain bullet
- Enter continues the list

1. Numbered lists
2. count on

> A quote stays a quote,
> > and quotes nest.

> [!TIP]
> A callout draws as a panel until the caret steps in.

## A table

| Feature | Shows | Done |
| :-- | :-: | --: |
| Reveal | per token | yes |
| Grid | while off the row | yes |
| Pictures | in place | yes |

## Code

```js
// The page colours this with its own highlighter.
const total = items.reduce((sum, item) => sum + item.price, 0);
console.log(`total: ${total}`);
```

```flow
write -> read -> draw -> ship
```

## Math and pictures

A formula like $E = mc^2$ sits in its sentence, and a block draws whole:

$$
\int_0^1 x^2 \, dx = \frac{1}{3}
$$

![The quiet mark](./mark.svg)

One line<br>and the next, after a break, with a footnote.[^1]

## Directives

The page draws these itself, one in each form. A press on the panel puts the caret in its source:

:::panel[Heads up]{tone=info}
A directive wraps lines the page draws its own way.
Typing anywhere else never draws it again.
:::

A card stands on its own line, and keeps presses for itself:

::card[The quiet mark]{src=./mark.svg}

And a tag sits in a sentence: this note is :tag[draft]{tone=warn} for now.

## Pills

Pills are marks the page keeps beside the text: Ada Lovelace wrote to Grace Hopper. The caret steps over each one, Backspace takes one whole, and typing inside one takes it away. Select some text and press **Add pill**.

---

[^1]: Footnotes number themselves.
