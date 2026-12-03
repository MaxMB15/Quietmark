# Across blocks

What one block shows can depend on another: a footnote's number counts
the calls before it, a link can use a definition further down, and a
fence, a formula or an HTML block runs past blank lines.

## Footnotes are numbered in the order they're called

```text
First[^b] then[^a].

More text.

[^a]: Alpha

[^b]: Beta‸
```

```view
First⟦^1⟧ then⟦^2⟧.

More text.

[^a]: Alpha

[^b]: Beta‸
```

## A link uses a definition further down

```text
See [the guide][g] first.

Some more.

[g]: https://example.com/guide‸
```

```view
See the guide first.

Some more.

[g]: https://example.com/guide‸
```

## A fence holds blank lines

````text
```
one


two
```

- [ ] after‸
````

````view
one


two

☐ after‸
````

## A formula block holds a blank line

```text
$$
a

b
$$

end‸
```

```view
⟦math⟧

end‸
```

## An HTML block holds Markdown between blank lines

```text
<details>
<summary>More</summary>

**inside**

</details>

end‸
```

```view
⟦html⟧

end‸
```

## A list item after a paragraph that follows a list

The line that ends the list above lets the next line start a list,
even one numbered 2, which couldn't break into a paragraph elsewhere.

```text
- a

p
2. [ ] two

end‸
```

```view
• a

p
2. ☐ two

end‸
```

## The same lines with no list above stay one paragraph

```text
p
2. [ ] two

end‸
```

```view
p
2. [ ] two

end‸
```

## Typing a fence at the top turns the rest into code

````text
‸

- [ ] a

**b**
````

````keys
type ```
````

````view
```‸

- [ ] a

**b**
````

````keys
Backspace
Backspace
Backspace
````

````view
‸

☐ a

b
````
