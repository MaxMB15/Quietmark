# Directives

Directives read as remark-directive reads them: `:name[label]{attributes}`
in a sentence, `::name[label]{attributes}` on a line of its own, and
`:::name` around lines. Only a name the app registers in a form draws in
that form, and anything else stays text. A text directive draws in its
place as a formula does, and a leaf or container draws whole as a block
does.

One known limit: a leaf or container draws only at the top, not in a list
item or a quote, where remark-directive reads one too.

# Text directives

## A registered text directive draws in its place

Pending: web

```options
directive abbr text
```

```text
See :abbr[HTML]{title="HyperText"} here‸
```

```view
See ⟦:abbr⟧ here‸
```

```directives
text abbr 4..34 [HTML] title="HyperText"
```

## A text directive shows its source with the caret in it

```options
directive abbr text
```

```text
See :abbr[HT‸ML] here
```

```view
See :abbr[HT‸ML] here
```

## A caret just past a text directive still shows its source

So Backspace there can see what it deletes.

```options
directive abbr text
```

```text
See :abbr[HTML]‸ here
```

```view
See :abbr[HTML]‸ here
```

## A text directive needs neither a label nor attributes

Pending: web

```options
directive br text
```

```text
One :br two‸
```

```view
One ⟦:br⟧ two‸
```

```directives
text br 4..7
```

## A name the app didn't register stays text

```options
directive abbr text
```

```text
Press :kbd[Ctrl] then :abbr[C]‸
```

```view
Press :kbd[Ctrl] then :abbr[C]‸
```

```directives
text abbr 22..30 [C]
```

## Times and words with colons stay text

A colon starts a directive wherever a name follows it, so `10:30` holds
one named `30`, but none of these names is registered.

```options
directive abbr text
```

```text
Meet at 10:30. Note:this and a:b:c‸
```

```view
Meet at 10:30. Note:this and a:b:c‸
```

```directives
```

## A registered name draws even after a word

Pending: web

```options
directive tag text
```

```text
Filed under work:tag[urgent] today‸
```

```view
Filed under work⟦:tag⟧ today‸
```

```directives
text tag 16..28 [urgent]
```

## A text directive registered for another form stays text

```options
directive abbr leaf container
```

```text
See :abbr[HTML] here‸
```

```view
See :abbr[HTML] here‸
```

```directives
```

## A label keeps its Markdown as written

Pending: web

```options
directive abbr text
```

```text
:abbr[**HTML** and `code`] x‸
```

```view
⟦:abbr⟧ x‸
```

```directives
text abbr 0..26 [**HTML** and `code`]
```

## A label holds brackets in pairs

Pending: web

```options
directive abbr text
```

```text
:abbr[a [b] c] x‸
```

```directives
text abbr 0..14 [a [b] c]
```

## An empty label is still a label

Pending: web

```options
directive abbr text
```

```text
:abbr[]{#x} y‸
```

```directives
text abbr 0..11 [] #x
```

## Attributes read every way they can be written

Pending: web

`#` sets the id, `.` adds a class, and a key takes a value in double
quotes, single quotes or none, or stands alone.

```options
directive abbr text
```

```text
:abbr{#top .a .b one="1" two='2 2' three=3 four} x‸
```

```directives
text abbr 0..48 #top .a .b one="1" two="2 2" three="3" four=""
```

## The last id wins and every class adds up

Pending: web

```options
directive abbr text
```

```text
:abbr{#a .x id=b class="y z" #c} x‸
```

```directives
text abbr 0..32 #c .x .y .z
```

## Attribute values decode character references

Pending: web

```options
directive abbr text
```

```text
:abbr{title="a &amp; b &#33;" q=&quot;} x‸
```

```directives
text abbr 0..39 title="a & b !" q="\""
```

## Empty braces are attributes too

Pending: web

```options
directive abbr text
```

```text
:abbr[x]{} y‸
```

```view
⟦:abbr⟧ y‸
```

```directives
text abbr 0..10 [x]
```

## Braces that never close leave the directive before them

Pending: web

```options
directive abbr text
```

```text
:abbr[x]{title="a y‸
```

```view
⟦:abbr⟧{title="a y‸
```

```directives
text abbr 0..8 [x]
```

## A brace with something it can't read leaves the directive before it

Pending: web

```options
directive abbr text
```

```text
:abbr{a b=} y‸
```

```view
⟦:abbr⟧{a b=} y‸
```

```directives
text abbr 0..5
```

## A label that never closes leaves the name before it

Pending: web

```options
directive abbr text
```

```text
:abbr[x y‸
```

```view
⟦:abbr⟧[x y‸
```

```directives
text abbr 0..5
```

## An escaped colon starts no directive

```options
directive abbr text
```

```text
\:abbr[x] y‸
```

```directives
```

## A text directive in a code span stays code

```options
directive abbr text
```

```text
`:abbr[x]` y‸
```

```view
:abbr[x] y‸
```

```directives
```

## A name holds letters, digits, dashes and underscores, ending in neither

Pending: web

```options
directive a-b_c text
directive x text
```

```text
:a-b_c[1] :x- :x_ y‸
```

```view
⟦:a-b_c⟧ :x- :x_ y‸
```

```directives
text a-b_c 0..9 [1]
```

## A text directive that runs over lines stays text

Hiding it would join its lines.

```options
directive abbr text
```

```text
:abbr[one
two] y‸
```

```view
:abbr[one
two] y‸
```

```directives
```

## A text directive draws in a list item and a quote

Pending: web

```options
directive abbr text
```

```text
- See :abbr[HTML]
> And :abbr[CSS]

end‸
```

```view
• See ⟦:abbr⟧
And ⟦:abbr⟧

end‸
```

```directives
text abbr 6..17 [HTML]
text abbr 24..34 [CSS]
```

## A text directive draws in a heading and in emphasis

Pending: web

```options
directive abbr text
```

```text
# Use :abbr[HTML]

*see :abbr[CSS]* now‸
```

```view
Use ⟦:abbr⟧

see ⟦:abbr⟧ now‸
```

# Leaf directives

## A registered leaf directive draws whole

Pending: web

```options
directive video leaf
```

```text
::video[Intro]{#v1 src="intro.mp4"}

after‸
```

```view
⟦::video⟧

after‸
```

```directives
leaf video 0..35 [Intro] #v1 src="intro.mp4"
```

## A leaf directive shows its source with the caret on its line

```options
directive video leaf
```

```text
::video[Intro]‸
```

```view
::video[Intro]‸
```

## A leaf directive needs neither a label nor attributes

Pending: web

```options
directive toc leaf
```

```text
::toc

after‸
```

```view
⟦::toc⟧

after‸
```

## A leaf directive breaks into a paragraph

Pending: web

```options
directive toc leaf
```

```text
Before
::toc
after‸
```

```view
Before
⟦::toc⟧
after‸
```

## Text after a leaf directive leaves it text

```options
directive toc leaf
```

```text
::toc more

after‸
```

```view
::toc more

after‸
```

```directives
```

## A leaf directive's attributes stay on its line

```options
directive toc leaf
```

```text
::toc{a=1
b=2}

after‸
```

```view
::toc{a=1
b=2}

after‸
```

## A leaf directive the app didn't register stays text

```options
directive toc leaf
```

```text
::video[Intro]

after‸
```

```view
::video[Intro]

after‸
```

## A leaf directive registered only in sentences stays text

```options
directive toc text
```

```text
::toc

after‸
```

```view
::toc

after‸
```

```directives
```

## A leaf directive in a list item or a quote stays text

Only a leaf directive on a line of its own at the top draws, as other
blocks do.

```options
directive toc leaf
```

```text
- ::toc

> ::toc

after‸
```

```view
• ::toc

::toc

after‸
```

```directives
```

## An escaped leaf directive stays text

```options
directive toc leaf
```

```text
\::toc

after‸
```

```directives
```

## A leaf directive in a code fence stays code

```options
directive toc leaf
```

````text
```
::toc
```

after‸
````

```directives
```

# Container directives

## A container registered by form draws whole

```options
directive note container
```

```text
:::note[Heads up]{.warn}
Mind the step.
:::

after‸
```

```view
⟦:::note⟧

after‸
```

```directives
container note 0..43 [Heads up] .warn
```

## A container registered only as a leaf stays text

```options
directive note leaf
```

```text
:::note
Mind the step.
:::

after‸
```

```view
:::note
Mind the step.
:::

after‸
```

## A container in a list item or a quote stays text

Only a container whose fences start their lines at the top draws, the
known limit above.

```options
directive note container
```

```text
- :::note
  Mind the step.
  :::

> :::note
> Mind the step.
> :::

after‸
```

```view
• :::note
  Mind the step.
  :::

:::note
Mind the step.
:::

after‸
```

```directives
```

## A closing line in a code fence inside a container is code

```options
directive note container
```

````text
:::note
```
:::
```
:::

after‸
````

````view
⟦:::note⟧

after‸
````

## A text directive inside a container draws with it

```options
directive note container
directive abbr text
```

```text
:::note
See :abbr[HTML].
:::

after‸
```

```view
⟦:::note⟧

after‸
```

## One name draws in every form it is registered for

Pending: web

```options
directive tip container leaf text
```

```text
:::tip
Body.
:::

::tip[Leaf]

A :tip[word].‸
```

```view
⟦:::tip⟧

⟦::tip⟧

A ⟦:tip⟧.‸
```

```directives
container tip 0..16
leaf tip 18..29 [Leaf]
text tip 33..43 [word]
```
