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

---

[^1]: Footnotes number themselves.
