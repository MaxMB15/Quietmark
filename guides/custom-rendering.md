# Custom rendering

Quietmark draws Markdown the way it will read. Some parts of a note you can
draw your own way:

- a fence as a diagram or a chart, such as Mermaid;
- formulas with KaTeX or MathJax;
- directives such as `:::note`, `::video` or `:tag[new]` as components of
  your app;
- a mention of a person or a file as a pill;
- code in fences in your highlighter's colors.

Whatever draws it, the file stays plain Markdown. A drawing never changes
the text, and the Markdown you save is the Markdown that was typed.

## How a drawing behaves

These rules hold for every drawing, on every platform:

- A drawing shows only while the caret is away from it. When the caret
  reaches it, its source shows so it can be edited, and the drawing comes
  back once the caret leaves.
- A press on a drawing puts the caret in its source, unless the drawing
  takes presses of its own: a link, a `button` or a `summary` in a web
  drawing, a directive with `press: "widget"`, or a native app that
  handles the press.
- A drawing is built from text someone typed. Use `textContent` rather
  than `innerHTML`, and make the output of a Markdown or diagram renderer
  safe before it reaches the page. `safeImage(url)` says whether a picture
  address is one the editor would load.
- Blocks and directives on lines of their own draw only at the top level
  of the note, not inside a list item or a quote.

## What you can draw

| What | Markdown | Web | React Native | iOS | Android |
| --- | --- | --- | --- | --- | --- |
| A fence you register | ` ```mermaid ` | `renderBlock` | a card, and `onBlockPress` | a card, or your view from `viewFor` | a card, and `onBlockPressed` |
| A formula block | `$$ … $$` | `renderBlock` | a card | a card, or your view from `viewFor` | a card |
| A formula in a sentence | `$x$` | `renderFormula` | a pill with its source | a pill with its source | a pill with its source |
| A picture | `![alt](url)` on its own line | `renderBlock` | drawn by the editor | drawn by the editor | drawn by the editor |
| A callout or an HTML block | `> [!NOTE]`, `<details>` | `renderBlock` | a card | a card, or your view from `viewFor` | a card |
| A directive | `:::name`, `::name`, `:name` | `defineDirective` | `defineDirective`, with React Native views | a card for a `:::name` container, or your view | a card for a `:::name` container |
| A pill over the text | none: a mark kept beside it | `markStyles` | `markStyles` | `markStyles` | `markStyles` |
| Code colors | ` ```ts ` | `highlight` | | | |

"Web" means the ProseMirror plugin, the TipTap extension and the React
component, which take the same hooks:

```ts
quietmark({ renderBlock, renderFormula, highlight, directives, markStyles }); // @quietmark/prosemirror
Quietmark.configure({ renderBlock, renderFormula, highlight, directives, markStyles }); // @quietmark/tiptap
```

```tsx
<QuietmarkEditor renderBlock={renderBlock} renderFormula={renderFormula} highlight={highlight} directives={directives} markStyles={markStyles} />
```

The note preset draws `mermaid` fences already. Any other fence, and a
`:::name` container drawn through `renderBlock`, joins `options.blocks`
first:

```ts
import { noteOptions } from "@quietmark/core";

const options = { blocks: [...noteOptions().blocks, { fence: "chart" }] };
```

A list given in `blocks` replaces the preset's, so spread the preset's to
keep Mermaid.

## Mermaid diagrams

`renderBlock` gets each block as it draws, with its `kind` and `source`.
For a fence, `info` is what follows the opening backticks and `source` is
the code between the fence lines. Return an element to draw it, or nothing
to keep the default. A drawing can fill in later, as Mermaid's does. Pass
this function as `renderBlock`, or combine it with others as
[below](#a-fence-of-your-own).

```ts
import type { DrawnBlock } from "@quietmark/core";
import mermaid from "mermaid";

// "strict" makes Mermaid strip HTML and scripts from the diagram's text.
mermaid.initialize({ startOnLoad: false, securityLevel: "strict" });

let next = 0;

export function drawMermaid(block: DrawnBlock): HTMLElement | undefined {
  if (block.kind !== "fence" || !block.info.startsWith("mermaid")) return undefined;
  const dom = document.createElement("figure");
  dom.className = "diagram";
  dom.textContent = block.source;
  mermaid.render(`diagram-${next++}`, block.source).then(
    ({ svg }) => {
      dom.innerHTML = svg;
    },
    () => {
      dom.textContent = block.source;
    },
  );
  return dom;
}
```

````md
```mermaid
graph LR
  write --> read --> ship
```
````

When the caret enters the diagram, the fence's source shows. When the
diagram changes, `renderBlock` runs again with the new source.
`destroyBlock(dom)` runs when a drawing leaves the page, to let go of
anything it set up.

## Math with KaTeX

`renderFormula(source)` draws `$x$` in a sentence, and a `$$` block comes
to `renderBlock` with `kind` `"math"`. Both get the formula without its
dollar signs. Pass `renderFormula` as it is, and `drawMath` as
`renderBlock` or part of it.

```ts
import type { DrawnBlock } from "@quietmark/core";
import katex from "katex";
import "katex/dist/katex.min.css";

function formula(source: string, displayMode: boolean): HTMLElement {
  const dom = document.createElement(displayMode ? "div" : "span");
  // KaTeX leaves out commands that load or run anything unless trust is on.
  katex.render(source, dom, { displayMode, throwOnError: false });
  return dom;
}

export const renderFormula = (source: string) => formula(source, false);

export function drawMath(block: DrawnBlock): HTMLElement | undefined {
  return block.kind === "math" ? formula(block.source, true) : undefined;
}
```

```md
Energy is $E = mc^2$.

$$
\int_0^1 x^2 \, dx = \frac{1}{3}
$$
```

Without these, a formula shows its source in a code style. Turn formulas
off with `options.math: false`, and `$x$` stays plain text.

## A fence of your own

Any fence can be drawn. This one draws a bar chart from `label: number`
lines, built from text so nothing in the note becomes markup:

```ts
import type { DrawnBlock } from "@quietmark/core";

export function drawChart(block: DrawnBlock): HTMLElement | undefined {
  if (block.kind !== "fence" || block.info !== "chart") return undefined;
  const rows = block.source
    .split("\n")
    .map((line) => line.split(":"))
    .filter((parts): parts is [string, string] => parts.length === 2)
    .map(([label, value]) => ({ label: label.trim(), value: Number(value) }))
    .filter((row) => Number.isFinite(row.value));
  const top = Math.max(1, ...rows.map((row) => row.value));
  const chart = document.createElement("figure");
  chart.className = "chart";
  for (const row of rows) {
    const line = document.createElement("div");
    const name = document.createElement("span");
    name.textContent = row.label;
    const bar = document.createElement("span");
    bar.className = "bar";
    bar.style.width = `${(row.value / top) * 100}%`;
    bar.textContent = String(row.value);
    line.append(name, bar);
    chart.append(line);
  }
  return chart;
}
```

````md
```chart
Apples: 12
Pears: 7
```
````

Register the fence with `{ fence: "chart" }` in `options.blocks`, as above,
and hand the function to `renderBlock`. One `renderBlock` can draw several
kinds by returning the first drawing that isn't `undefined`:

```ts
const renderBlock = (block: DrawnBlock) => drawChart(block) ?? drawMermaid(block) ?? drawMath(block);
```

The demo page draws a `flow` fence this way, in
[`examples/web/src/flow.ts`](../examples/web/src/flow.ts).

## Directives as components

A directive is a name the app draws, in one of three forms. The file keeps
the syntax remark-directive reads, so other Markdown tools read it too.

```md
:::note[Before you start]
Lines inside a note.
:::

::progress{value=3 max=5}

Filed under :tag[travel].
```

`defineDirective` says how one draws. In `@quietmark/react` a directive
draws as React elements, through a portal, so it sees the app's context:

```tsx
import { defineDirective, QuietmarkEditor } from "@quietmark/react";

const attribute = (d: { attributes: { pairs: [string, string][] } }, key: string) =>
  d.attributes.pairs.find(([name]) => name === key)?.[1];

const note = defineDirective({
  name: "note",
  forms: ["container"],
  render: (d) => (
    <aside className="note">
      {d.label && <strong>{d.label.text}</strong>}
      <p>{d.content}</p>
    </aside>
  ),
});

const progress = defineDirective({
  name: "progress",
  forms: ["leaf"],
  render: (d) => <progress value={Number(attribute(d, "value") ?? 0)} max={Number(attribute(d, "max") ?? 1)} />,
});

const tag = defineDirective({
  name: "tag",
  forms: ["text"],
  render: (d) => <span className="tag">{d.label?.text ?? d.name}</span>,
});

export function Notes() {
  return <QuietmarkEditor directives={[note, progress, tag]} defaultValue={":::note[Hi]\nRead this.\n:::\n"} />;
}
```

A directive with controls of its own, such as a counter or a checkbox,
sets `press: "widget"` and calls `ctx.editSource()` from an Edit button
to show its source.

The ProseMirror plugin and the TipTap extension take the same specs, with
`render`, `update` and `destroy` working on DOM elements instead. The
[plugin's README](../packages/prosemirror/README.md#directives) has every
field a directive reads, and the demo page draws one directive in each
form in [`examples/web/src/directives.ts`](../examples/web/src/directives.ts).

## Code colors with Prism

`highlight(code, lang)` gets the code of each fence that names a
language. It returns tokens, each a range of the code and a class. This
turns Prism's tokens into those, so Prism's themes color the editor:

```ts
import type { Highlight, Token } from "@quietmark/prosemirror";
import Prism from "prismjs";
import "prismjs/themes/prism.css";

export const highlight: Highlight = (code, lang) => {
  const grammar = Prism.languages[lang];
  if (!grammar) return [];
  const tokens: Token[] = [];
  let at = 0;
  const walk = (stream: Prism.TokenStream, type?: string) => {
    if (typeof stream === "string") {
      if (type) tokens.push({ from: at, to: at + stream.length, class: `token ${type}` });
      at += stream.length;
    } else if (Array.isArray(stream)) {
      for (const piece of stream) walk(piece, type);
    } else {
      walk(stream.content, stream.type);
    }
  };
  walk(Prism.tokenize(code, grammar));
  return tokens;
};
```

A fence keeps its tokens until its block is read again, so the code isn't
colored anew on every keystroke elsewhere. Shiki and highlight.js give
tokens or ranges the same way.

## Mention pills

A mark is a range the app names, such as a person someone mentioned. The
text keeps the plain name and the mark sits beside it, so the app saves
the two apart. The caret steps over a mark, and one Backspace takes it
whole.

```ts
import { insertMark } from "@quietmark/prosemirror";
import type { EditorView } from "prosemirror-view";

const markStyles = {
  person: { background: "#ddf4ff", foreground: "#0a3069", radius: 6 },
  file: { background: "#eef1f4", foreground: "#24292f", radius: 4 },
};

// When someone picks a name from your mention list:
function mention(view: EditorView, id: string, name: string) {
  insertMark({ id, kind: "person", text: name })(view.state, view.dispatch);
}
```

`markStyles` takes the same shape in every package. `onChange` reports the
marks with the text, and `marks` or `setMarks` puts saved ones back.

## React Native, iOS and Android

The native editors draw pictures and tables themselves. A formula block,
a callout, an HTML block and a fence or container you register draw as a
card: the block's kind and the first lines of its source. A formula in a
sentence draws as a pill with its source.

**React Native.** Directives draw with React Native views, in all three
forms, with the same `defineDirective` as the web. A container or leaf
gives an `estimatedHeight`, so the text below moves less when its view
lays out. A fence or `:::name` container in `options.blocks` draws as a
card. To show it your own way, such as a Mermaid diagram in a sheet, take
the press:

```tsx
import { QuietmarkEditor } from "@quietmark/react-native";

<QuietmarkEditor
  options={{ preset: "note", blocks: [{ fence: "mermaid" }, { fence: "chart" }] }}
  editBlockOnPress={false}
  onBlockPress={(block) => {
    if (block.kind === "fence") openDiagramSheet(block.info, block.source);
  }}
/>;
```

**iOS.** A card can hold a view of your own. Return one from the
delegate's `viewFor` for a block, and the editor lays it over the card at
the card's width:

```swift
func quietmarkTextView(_ textView: QuietmarkTextView, viewFor block: DrawnBlock) -> UIView? {
    guard case .fence(let info) = block.kind, info == "chart" else { return nil }
    return UIHostingController(rootView: ChartView(source: block.source)).view
}
```

`didPressBlock` takes a press on a card. Return false to handle it
yourself, such as by opening a sheet.

**Android.** A card reports a press to the listener's `onBlockPressed`.
Return false to handle it yourself, such as by opening a dialog.

Both native views also have experimental hooks for a view of your own in
a sentence, such as a formula or a `:name` directive, and Android has one
for a card: `viewFor` an `InlineAtom` on iOS, and `viewForBlock` and
`viewForAtom` with a `hostLayer` on Android. Their shape may change in a
minor version. [React Native](../packages/react-native/README.md#directives)
uses them to lay its directive views in the text.

## More

- [`@quietmark/prosemirror` README](../packages/prosemirror/README.md):
  [drawing blocks](../packages/prosemirror/README.md#drawing-blocks),
  [directives](../packages/prosemirror/README.md#directives),
  [marks](../packages/prosemirror/README.md#marks) and
  [code colors](../packages/prosemirror/README.md#code-colors)
- [`@quietmark/react` README](../packages/react/README.md#directives)
- [`@quietmark/react-native` README](../packages/react-native/README.md#directives)
- [Quietmark for iOS](../apple/README.md#cards) and
  [Quietmark for Android](../android/README.md#cards): cards
- The demo page's drawings: [`examples/web/src`](../examples/web/src)
