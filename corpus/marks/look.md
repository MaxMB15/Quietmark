# Marks in the look

A mark is a range the app keeps whole, such as a pill that names a file.
Its text is out of the Markdown: nothing in it styles anything, and the
text around it reads as if the mark were a word.

## Stars in a mark style nothing

Pending: web, apple, android

```text
See @*notes*.md and *this* now‸
```

```marks
file 4..15 file
```

```view
See @*notes*.md and this now‸
```

## A bracket in a mark starts no link

Pending: web, apple, android

```text
[@a](b) x‸
```

```marks
pill 0..3 user
```

```view
[@a](b) x‸
```

## A mark at a line's start starts no block

Pending: web, apple, android

```text
# not a heading‸
```

```marks
tag 0..1 tag
```

```view
# not a heading‸
```

## Text around a mark still styles

Pending: web, apple, android

```text
**@bob** says hi‸
```

```marks
user 2..6 user
```

```view
@bob says hi‸
```

## A mark never draws as a directive

Pending: web, apple, android

```options
directive abbr text
```

```text
Run :abbr[x] or :abbr[y] now‸
```

```marks
command 4..12 command
```

```view
Run :abbr[x] or ⟦:abbr⟧ now‸
```

```directives
text abbr 16..24 [y]
```

## A directive hands out a mark as written

The label and the value read with the mark masked, so its `*` styles
nothing, and what the directive hands out is the text as written.

Pending: web, apple, android

```options
directive abbr text
```

```text
:abbr[see @*a*]{title="@*a*"} x‸
```

```marks
one 10..14 file
two 23..27 file
```

```directives
text abbr 0..29 [see @*a*] title="@*a*"
```

## A mark keeps its lines

Pending: web, apple, android

```text
one @two
three‸ four
```

```marks
pill 4..14 note
```

```view
one @two
three‸ four
```
