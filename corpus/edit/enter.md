# Enter

Enter in a list item starts the next item, and in a quote the next quoted
line. On an item or quote line with nothing in it, Enter ends the list or
quote instead. A list it ends gets a blank line after it, unless one is
there already, so what's typed next doesn't read as part of the last item.
Anywhere else it's a plain line break.

## Enter continues a bullet list

```text
- milk‸
```

```keys
Enter
```

```expect
- milk
- ‸
```

## Enter keeps the list's bullet character

```text
* milk‸
```

```keys
Enter
```

```expect
* milk
* ‸
```

## Enter continues a task with an empty box

```text
- [x] milk‸
```

```keys
Enter
```

```expect
- [x] milk
- [ ] ‸
```

## Enter numbers the next item

```text
1. one‸
```

```keys
Enter
```

```expect
1. one
2. ‸
```

## Enter keeps a number's closing mark and grows its width

```text
9) nine‸
```

```keys
Enter
```

```expect
9) nine
10) ‸
```

## Enter keeps a nested item's indent

```text
- milk
  - oat‸
```

```keys
Enter
```

```expect
- milk
  - oat
  - ‸
```

## Enter in the middle of an item splits it

```text
- mi‸lk
```

```keys
Enter
```

```expect
- mi
- ‸lk
```

## Enter in the middle of a task splits it into two tasks

```text
- [ ] mi‸lk
```

```keys
Enter
```

```expect
- [ ] mi
- [ ] ‸lk
```

## Enter with a selection replaces it first

```text
- mi‸lk‸
```

```keys
Enter
```

```expect
- mi
- ‸
```

## Enter on an empty item ends the list

```text
- milk
- ‸
```

```keys
Enter
```

```expect
- milk

‸
```

## Enter on an empty task ends the list

```text
- [ ] milk
- [ ] ‸
```

```keys
Enter
```

```expect
- [ ] milk

‸
```

## Enter on an empty numbered item ends the list

```text
1. one
2. ‸
```

```keys
Enter
```

```expect
1. one

‸
```

## Enter on an empty item after a blank line adds no other

```text
- milk

- ‸
```

```keys
Enter
```

```expect
- milk

‸
```

## Enter on a list's only item, empty, clears it

```text
- ‸
```

```keys
Enter
```

```expect
‸
```

## Text typed after an ended list is a paragraph

```text
- [ ] milk
- [ ] ‸
```

```keys
Enter
type done
```

```view
☐ milk

done‸
```

## Enter on an empty nested item moves it out a level

```text
- milk
  - ‸
```

```keys
Enter
```

```expect
- milk
- ‸
```

## Enter twice leaves the list

```text
- milk‸
```

```keys
Enter
Enter
type done
```

```expect
- milk

done‸
```

## Enter before an item's marker is a plain line break

```text
‸- milk
```

```keys
Enter
```

```expect

‸- milk
```

## Enter continues a quote

```text
> quoted‸
```

```keys
Enter
```

```expect
> quoted
> ‸
```

## Enter on an empty quote line ends the quote

```text
> quoted
> ‸
```

```keys
Enter
```

```expect
> quoted
‸
```

## Enter continues a list in a quote

```text
> - milk‸
```

```keys
Enter
```

```expect
> - milk
> - ‸
```

## Enter on an empty item in a quote ends the list and keeps the quote

```text
> - milk
> - ‸
```

```keys
Enter
```

```expect
> - milk
>
> ‸
```

## Enter in a fence is a plain line break

````text
```
- milk‸
```
````

```keys
Enter
```

````expect
```
- milk
‸
```
````

## Enter in a paragraph is a plain line break

```text
word‸
```

```keys
Enter
```

```expect
word
‸
```

## Enter on an empty line of a nested quote leaves the inner quote

```text
> > deep
> > ‸
```

```keys
Enter
```

```expect
> > deep
> ‸
```

## Enter keeps numbering a list Tab nested

```text
1. one
2. two‸
```

```keys
Tab
Enter
type three
```

```expect
1. one
   2. two
   3. three‸
```

## Enter on empty items climbs out one level at a time

```text
- milk
  - oat‸
```

```keys
Enter
Enter
Enter
```

```expect
- milk
  - oat

‸
```
