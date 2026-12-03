# Blocks

A fence's own lines fold away while the caret is out of its block, and a
block that draws, such as a formula, draws whole while the selection is
off its lines.

## A fence's lines fold while the caret is out of it

````text
```js
let a = 1
```

after‸
````

````view
let a = 1

after‸
````

## A fence shows its lines with the caret in it

````text
```js
let a‸ = 1
```

after
````

````view
```js
let a‸ = 1
```

after
````

## A message box keeps a fence's lines

````options
message
````

````text
```js
let a = 1
```

after‸
````

````view
```js
let a = 1
```

after‸
````

## Markdown in a fence is code

````text
```
- [ ] not a task
**not bold**
```

after‸
````

````view
- [ ] not a task
**not bold**

after‸
````

## A rule draws as a line

```text
Above

---

Below‸
```

```view
Above

───

Below‸
```

## A rule shows as text with the caret on it

```text
Above

---‸

Below
```

```view
Above

---‸

Below
```

## An underlined heading's underline folds

```text
Title
=====

Body‸
```

```view
Title

Body‸
```

## A formula block draws whole

```text
$$
x^2 + y^2
$$

after‸
```

```view
⟦math⟧

after‸
```

## A formula block shows its source with the caret in it

```text
$$
x^2‸
$$
```

```view
$$
x^2‸
$$
```

## A Mermaid fence draws whole

````text
```mermaid
graph TD
  a --> b
```

after‸
````

````view
⟦mermaid⟧

after‸
````

## A fence the app didn't register stays code

````options
no-blocks
````

````text
```mermaid
graph TD
```

after‸
````

````view
graph TD

after‸
````

## A fence registered by its info words draws

````options
fence html visual
````

````text
```html visual
<p>Hi</p>
```

after‸
````

````view
⟦html visual⟧

after‸
````

## A registered directive draws whole

```options
directive cloze
```

```text
:::cloze
The cat sat on the mat.
:::

after‸
```

```view
⟦:::cloze⟧

after‸
```

## A registered directive shows its source with the caret in it

```options
directive cloze
```

```text
:::cloze
The cat‸ sat.
:::
```

```view
:::cloze
The cat‸ sat.
:::
```

## A directive the app didn't register stays text

```text
:::cloze
The cat sat.
:::

after‸
```

```view
:::cloze
The cat sat.
:::

after‸
```

## A directive with a label and attributes draws

```options
directive examples
```

```text
:::examples[Greetings]{#hello}
- Hallo
:::

after‸
```

```view
⟦:::examples⟧

after‸
```

## A directive with attributes and no body draws

```options
directive cloze
```

```text
:::cloze{sentence="I ___ tea." blank="like"}
:::

after‸
```

```view
⟦:::cloze⟧

after‸
```

## A directive with no body shows its source with the caret in it

```options
directive cloze
```

```text
:::cloze{sentence="I ___ tea." blank="like"}‸
:::
```

```view
:::cloze{sentence="I ___ tea." blank="like"}‸
:::
```

## A directive with neither a body nor attributes stays text

```options
directive cloze
```

```text
:::cloze
:::

after‸
```

```view
:::cloze
:::

after‸
```

## A directive closes at its own closing line, past a nested one

```options
directive outer
```

```text
::::outer
:::inner
Text.
:::
::::

after‸
```

```view
⟦:::outer⟧

after‸
```

## A picture on a line of its own draws

```text
![A cat](cat.png)

after‸
```

```view
⟦image⟧

after‸
```

## A picture in a sentence stays text

```text
See ![a cat](cat.png) here‸
```

```view
See ![a cat](cat.png) here‸
```

## A callout draws whole

```text
> [!NOTE]
> Read this first.

after‸
```

```view
⟦note⟧

after‸
```

## An HTML block draws whole

```text
<details>
<summary>More</summary>

Hidden text.

</details>

after‸
```

```view
⟦html⟧

after‸
```

## A block past the longest one read stays plain

A block reads again on every change in it, so past `max_block` characters
it stays as written.

```options
max_block 30
```

```text
**short** one

**a block longer than the cap** here

after‸
```

```view
short one

**a block longer than the cap** here

after‸
```

## A fence past the longest block still reads from its lines

````options
max_block 12
````

````text
```js
let a = 1

let b = 2
```

after‸
````

````view
let a = 1

let b = 2

after‸
````

## A drawn fence past the longest block still draws

````options
max_block 12
````

````text
```mermaid
graph TD
  a --> b
```

after‸
````

````view
⟦mermaid⟧

after‸
````

## What follows a fence in a block past the longest one stays plain

````options
max_block 12
````

````text
```js
let a = 1
```
**not bold**‸
````

````view
let a = 1
**not bold**‸
````
