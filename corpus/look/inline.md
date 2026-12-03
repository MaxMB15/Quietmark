# Inline markers

A span's markers hide while the selection is off the span, and only the
span under the caret shows them, not the rest of its line.

## Bold hides its stars while the caret is off it

```text
Some **bold** text‸
```

```view
Some bold text‸
```

## Bold shows its stars while the caret is in it

```text
Some **bo‸ld** text
```

```view
Some **bo‸ld** text
```

## A caret just past a span still shows its markers

So Backspace there can see what it deletes.

```text
Some **bold**‸ text
```

```view
Some **bold**‸ text
```

## Only the span under the caret shows its markers

```text
**one** and *two‸* and ~~three~~
```

```view
one and *two‸* and three
```

## The caret between two spans shows neither

```text
**one** two‸ **three**
```

```view
one two‸ three
```

## A selection shows every span it touches

```text
**one** t‸wo *three‸* `four`
```

```view
one t‸wo *three‸* four
```

## Inline code hides its backticks

```text
Run `ls -la` now‸
```

```view
Run ls -la now‸
```

## A link shows only its text

```text
See [the site](https://example.com) now‸
```

```view
See the site now‸
```

## A link shows all of itself with the caret in its text

```text
See [the s‸ite](https://example.com) now
```

```view
See [the s‸ite](https://example.com) now
```

## An escape's backslash hides

```text
1\. not a list‸
```

```view
1. not a list‸
```

## An escape's backslash shows with the caret beside it

```text
1\‸. not a list
```

```view
1\‸. not a list
```

## A heading's marks hide while the caret is off the heading

```text
# Title
Body‸
```

```view
Title
Body‸
```

## A heading's marks show with the caret anywhere on it

```text
# Ti‸tle
Body
```

```view
# Ti‸tle
Body
```

## A footnote call draws as its number

```text
A claim[^src] here‸

[^src]: Where it's from.
```

```view
A claim⟦^1⟧ here‸

[^src]: Where it's from.
```

## A formula in a sentence draws

```text
Area $\pi r^2$ here‸
```

```view
Area ⟦formula⟧ here‸
```

## A formula shows its source with the caret in it

```text
Area $\pi‸ r^2$ here
```

```view
Area $\pi‸ r^2$ here
```

## A paired HTML tag hides around what it holds

```text
Press <kbd>Ctrl</kbd> now‸
```

```view
Press Ctrl now‸
```

## A br draws as a line break

```text
one<br>two‸
```

```view
one↵two‸
```

## A message box leaves HTML as text

```options
message
```

```text
Press <kbd>Ctrl</kbd> now‸
```

```view
Press <kbd>Ctrl</kbd> now‸
```
