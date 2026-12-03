# Tables

A table reads as a grid: each `|` between cells draws as a border while
the caret is off its row, and the delimiter row folds away while the caret
is off the table. The text never changes to line the grid up, so typing in
a cell changes only what's typed, and a row goes by selecting its text.

## A table draws as a grid while the caret is off it

```text
| a | b |
|---|---|
| 1 | 2 |

after‸
```

```view
│ a │ b │
│ 1 │ 2 │

after‸
```

## The caret's row shows its pipes, and the delimiter row comes back

```text
| a | b |
|---|---|
| 1‸ | 2 |

after
```

```view
│ a │ b │
|---|---|
| 1‸ | 2 |

after
```

## A table without outer pipes draws its inner borders

```text
a | b
--|--
1 | 2

after‸
```

```view
a │ b
1 │ 2

after‸
```

## Cells with no spaces around them draw as tightly

```text
|a|b|
|-|-|
|1|2|

after‸
```

```view
│a│b│
│1│2│

after‸
```

## An escaped pipe is text, not a border

```text
| a \| b | c |
|---|---|
| 1 | 2 |

after‸
```

```view
│ a | b │ c │
│ 1 │ 2 │

after‸
```

## Typing in a cell changes only what's typed

The grid lines up in the view, never in the text.

```text
| a | b |
|---|---|
| 1‸ | 2 |
```

```keys
type 00
```

```expect
| a | b |
|---|---|
| 100‸ | 2 |
```

## Typing a table makes a grid

```text
‸
```

```keys
type "| a | b |"
Enter
type "|---|---|"
Enter
type "| 1 | 2 |"
```

```expect
| a | b |
|---|---|
| 1 | 2 |‸
```

```view
│ a │ b │
|---|---|
| 1 | 2 |‸
```

## A row goes by selecting its text

```text
| a | b |
|---|---|
‸| 1 | 2 |
‸| 3 | 4 |
```

```keys
Backspace
```

```expect
| a | b |
|---|---|
‸| 3 | 4 |
```
