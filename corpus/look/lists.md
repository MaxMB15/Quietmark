# Lists, tasks and quotes

A bullet draws in place of its dash, and a task's box in place of its
`[ ]`, while the caret is off them. Both are made by typing their
Markdown, with nothing to click.

## A bullet draws while the caret is off its dash

```text
- milk
- eggs‸
```

```view
• milk
• eggs‸
```

## A bullet shows its dash with the caret on it

```text
-‸ milk
- eggs
```

```view
-‸ milk
• eggs
```

## The caret at an item's start keeps the bullet

```text
- ‸milk
```

```view
• ‸milk
```

## A star or a plus draws as a bullet too

```text
* one
+ two‸
```

```view
• one
• two‸
```

## A nested bullet draws in its place

```text
- milk
  - oat‸
```

```view
• milk
  • oat‸
```

## An ordered list's number always shows

```text
1. one
2. two‸
```

```view
1. one
2. two‸
```

## A message box leaves bullets as text

```options
message
```

```text
- milk‸
```

```view
- milk‸
```

## Typing a dash and a space makes a bullet

```text
‸
```

```keys
type "- milk"
```

```expect
- milk‸
```

```view
• milk‸
```

## A task draws its box

```text
- [ ] milk
- [x] eggs‸
```

```view
☐ milk
☑ eggs‸
```

## A task shows as text with the caret in its box

```text
- [‸ ] milk
```

```view
- [‸ ] milk
```

## A task shows as text with the caret just past its box

```text
- [ ]‸ milk
```

```view
- [ ]‸ milk
```

## The caret at a task's words keeps the box

```text
- [ ] ‸milk
```

```view
☐ ‸milk
```

## Typing a dash, a box and a space makes a task

The box draws as soon as the space after it is typed, before any words,
although GFM reads `- [ ] ` with nothing after it as text.

```text
‸
```

```keys
type "- [ ] "
```

```expect
- [ ] ‸
```

```view
☐ ‸
```

## A box with no space after it stays text

```text
- [ ]‸
```

```view
• [ ]‸
```

## A task in an ordered list keeps its number

```text
1. [ ] milk‸
```

```view
1. ☐ milk‸
```

## A message box leaves tasks as text

```options
message
```

```text
- [ ] milk‸
```

```view
- [ ] milk‸
```

## A quote's marks hide while the caret is off them

```text
> quoted
> text‸
```

```view
quoted
text‸
```

## A quote's marks show with the caret on them

```text
>‸ quoted
> text
```

```view
>‸ quoted
text
```

## A nested quote's marks hide as one run

```text
> > deep‸
```

```view
deep‸
```

## A list in a quote draws its bullet

```text
> - milk‸
```

```view
• milk‸
```

## An open fence ends an item and a numbered list follows

The fence holds the item's last line ending. The numbered list after it is
a list of its own, not part of the item.

`````text
- ```
1. one‸
`````

`````view
• ```
1. one‸
`````

## An open fence ends an item and another item follows

`````text
- ```
- one‸
`````

`````view
• ```
• one‸
`````
