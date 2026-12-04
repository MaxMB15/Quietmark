# Editing around marks

A `marks` fence right after the text sets the marks, and any later one
says where they are. Text before a mark moves it, text typed at its edge
lands outside it, and an edit that reaches into it takes the whole mark.
The caret never rests inside one.

## Text typed before a mark moves it

Pending: web, apple, android

```text
Ask‸ @main.rs
```

```marks
file 4..12 file
```

```keys
type x
```

```expect
Askx‸ @main.rs
```

```marks
file 5..13 file
```

## Text typed at a mark's start lands before it

Pending: web, apple, android

```text
Ask ‸@main.rs
```

```marks
file 4..12 file
```

```keys
type x
```

```expect
Ask x‸@main.rs
```

```marks
file 5..13 file
```

## Text typed at a mark's end lands after it

Pending: web, apple, android

```text
Ask @main.rs‸
```

```marks
file 4..12 file
```

```keys
type !
```

```expect
Ask @main.rs!‸
```

```marks
file 4..12 file
```

## A caret inside a mark goes to its nearer edge

Pending: web, apple, android

```text
Ask @ma‸in.rs
```

```marks
file 4..12 file
```

```expect
Ask ‸@main.rs
```

## A caret nearer a mark's end goes to its end

Pending: web, apple, android

```text
Ask @main.r‸s
```

```marks
file 4..12 file
```

```expect
Ask @main.rs‸
```

## A selection over part of a mark takes all of it

Pending: web, apple, android

```text
As‸k @main.r‸s now
```

```marks
file 4..12 file
```

```keys
type x
```

```expect
Asx‸ now
```

```marks
```

## Backspace at a mark's end takes the whole mark

Pending: web, apple, android

```text
Ask @main.rs‸ now
```

```marks
file 4..12 file
```

```keys
Backspace
```

```expect
Ask ‸ now
```

```marks
```

## Delete at a mark's start takes the whole mark

Pending: web, apple, android

```text
Ask ‸@main.rs now
```

```marks
file 4..12 file
```

```keys
Delete
```

```expect
Ask ‸ now
```

```marks
```

## Backspace past a mark's end takes only a character

Pending: web, apple, android

```text
Ask @main.rs ‸now
```

```marks
file 4..12 file
```

```keys
Backspace
```

```expect
Ask @main.rs‸now
```

```marks
file 4..12 file
```

## Backspace between two marks takes the one before

Pending: web, apple, android

```text
@a‸@b
```

```marks
one 0..2 user
two 2..4 user
```

```keys
Backspace
```

```expect
‸@b
```

```marks
two 0..2 user
```

## The arrows step over a mark

Pending: web, apple, android

```text
Ask ‸@main.rs now
```

```marks
file 4..12 file
```

```keys
Right
```

```expect
Ask @main.rs‸ now
```

```keys
Left
```

```expect
Ask ‸@main.rs now
```

## The arrows move by a character away from a mark

Pending: web, apple, android

```text
Ask‸ @main.rs
```

```marks
file 4..12 file
```

```keys
Right
Right
```

```expect
Ask @main.rs‸
```

## Inserting a mark puts it at the caret

Pending: web, apple, android

```text
Ask ‸ now
```

```marks
```

```keys
mark file file @main.rs
```

```expect
Ask @main.rs‸ now
```

```marks
file 4..12 file
```

## Inserting a mark replaces the selection

Pending: web, apple, android

```text
Ask ‸old‸ now
```

```marks
other 0..3 user
```

```keys
mark file file @main.rs
```

```expect
Ask @main.rs‸ now
```

```marks
other 0..3 user
file 4..12 file
```

## Enter after a mark in a list item keeps it

Pending: web, apple, android

```text
- see @main.rs‸
```

```marks
file 6..14 file
```

```keys
Enter
type more
```

```expect
- see @main.rs
- more‸
```

```marks
file 6..14 file
```

## Tab moves a mark with its list item

Pending: web, apple, android

```text
- a
- see @x.rs‸
```

```marks
file 10..15 file
```

```keys
Tab
```

```expect
- a
  - see @x.rs‸
```

```marks
file 12..17 file
```
