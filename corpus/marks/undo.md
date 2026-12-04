# Undo and marks

Undo puts back the text an edit took, with the marks it took, each with
the same id and kind, and the selection from before the edit. Redo does
the edit again, marks and all. Each line of a `keys` fence is one undo
step.

The core keeps no undo history, so only views run these cases.

## Undo brings back a mark Backspace took

Only: views
Pending: apple, android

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

```keys
Undo
```

```expect
Ask @main.rs‸ now
```

```marks
file 4..12 file
```

```keys
Redo
```

```expect
Ask ‸ now
```

```marks
```

## Undo brings back a mark typed over inside it, and redo takes it again

Only: views
Pending: apple, android

```text
Ask @ma‸in‸.rs now
```

```marks
file 4..12 file
```

```expect
Ask ‸@main.rs‸ now
```

```keys
type x
```

```expect
Ask x‸ now
```

```marks
```

```keys
Undo
```

```expect
Ask ‸@main.rs‸ now
```

```marks
file 4..12 file
```

```keys
Redo
```

```expect
Ask x‸ now
```

```marks
```

## Undo takes back an inserted mark with its text

Only: views
Pending: apple, android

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

```keys
Undo
```

```expect
Ask ‸ now
```

```marks
```

```keys
Redo
```

```expect
Ask @main.rs‸ now
```

```marks
file 4..12 file
```

## Undo brings back two marks a deleted selection took

Only: views
Pending: apple, android

```text
Ask ‸@main.rs and @lib.rs‸ now
```

```marks
main 4..12 file
lib 17..24 file
```

```keys
Backspace
```

```expect
Ask ‸ now
```

```marks
```

```keys
Undo
```

```expect
Ask ‸@main.rs and @lib.rs‸ now
```

```marks
main 4..12 file
lib 17..24 file
```

```keys
Redo
```

```expect
Ask ‸ now
```

```marks
```
