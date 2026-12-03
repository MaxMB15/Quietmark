# Tab and Shift-Tab

Tab nests a list item under the item above it, with the items under it,
and Shift-Tab moves it back out. Outside a list, Tab types a tab.

## Tab nests an item under the one above

```text
- milk
- eg‸gs
```

```keys
Tab
```

```expect
- milk
  - eg‸gs
```

## Tab nests a numbered item by its number's width

```text
1. one
2. tw‸o
```

```keys
Tab
```

```expect
1. one
   2. tw‸o
```

## Tab nests a task by its dash's width

```text
- [ ] milk
- [ ] eg‸gs
```

```keys
Tab
```

```expect
- [ ] milk
  - [ ] eg‸gs
```

## Tab takes an item's own items with it

```text
- a
- b‸
  - c
```

```keys
Tab
```

```expect
- a
  - b‸
    - c
```

## Tab nests every item a selection touches

```text
- a
- ‸b
- c‸
```

```keys
Tab
```

```expect
- a
  - ‸b
  - c‸
```

## Tab on a list's first item keeps it where it is

It has no item above it to go under.

```text
- mi‸lk
```

```keys
Tab
```

```expect
- mi‸lk
```

## Shift-Tab moves a nested item out

```text
- milk
  - eg‸gs
```

```keys
Shift-Tab
```

```expect
- milk
- eg‸gs
```

## Shift-Tab takes an item's own items with it

```text
- a
  - b‸
    - c
```

```keys
Shift-Tab
```

```expect
- a
- b‸
  - c
```

## Shift-Tab on a top-level item does nothing

```text
- mi‸lk
```

```keys
Shift-Tab
```

```expect
- mi‸lk
```

## Tab outside a list types a tab

```text
word‸
```

```keys
Tab
```

```expect
word	‸
```

## Tab in a fence types a tab

````text
```
- x‸
```
````

```keys
Tab
```

````expect
```
- x	‸
```
````

## Tab nests an item in a quote

```text
> - milk
> - eg‸gs
```

```keys
Tab
```

```expect
> - milk
>   - eg‸gs
```

## Shift-Tab puts back an item Tab nested

```text
- milk
- eg‸gs
```

```keys
Tab
Shift-Tab
```

```expect
- milk
- eg‸gs
```
