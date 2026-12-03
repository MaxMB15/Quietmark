# Backspace

Backspace at the start of an item's text takes away what draws there as
one unit: a task's box first, then the bullet or number. At the start of a
quoted line it takes away one `>`. Anywhere else it deletes a character.

## Backspace after a task's box takes the box and leaves a bullet

```text
- [ ] ‸milk
```

```keys
Backspace
```

```expect
- ‸milk
```

## Backspace on an empty task takes its box

```text
- [ ] ‸
```

```keys
Backspace
```

```expect
- ‸
```

## Backspace at an item's start takes its bullet

```text
- milk
- ‸eggs
```

```keys
Backspace
```

```expect
- milk
‸eggs
```

## Backspace on an empty item takes its bullet

```text
- milk
- ‸
```

```keys
Backspace
```

```expect
- milk
‸
```

## Backspace at a numbered item's start takes its number

```text
1. ‸one
```

```keys
Backspace
```

```expect
‸one
```

## Backspace twice turns a task into plain text

```text
- [x] ‸milk
```

```keys
Backspace
Backspace
```

```expect
‸milk
```

## Backspace at a quoted line's start takes one mark

```text
> ‸quoted
```

```keys
Backspace
```

```expect
‸quoted
```

## Backspace at a nested quote's start takes the inner mark

```text
> > ‸deep
```

```keys
Backspace
```

```expect
> ‸deep
```

## Backspace in an item's text deletes a character

```text
- mi‸lk
```

```keys
Backspace
```

```expect
- m‸lk
```

## Backspace with a selection deletes the selection

```text
- [ ] m‸il‸k
```

```keys
Backspace
```

```expect
- [ ] m‸k
```

## Backspace after a span deletes a character

```text
**bold**‸
```

```keys
Backspace
```

```expect
**bold*‸
```

## Backspace in a fence deletes a character

````text
```
- ‸x
```
````

```keys
Backspace
```

````expect
```
-‸x
```
````

## Backspace in a quoted item takes the bullet, then the mark

```text
> - ‸milk
```

```keys
Backspace
Backspace
```

```expect
‸milk
```
