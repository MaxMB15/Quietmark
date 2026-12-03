# quietmark-prosemirror

Live-preview Markdown editing in ProseMirror and TipTap that never rewrites
your text.

You edit the Markdown itself. While the caret is away, `**bold**` reads as
bold, `- [ ] milk` as a box beside "milk", and a table as a grid. Move the
caret onto a token and only that token shows its syntax again. Enter, Tab
and Backspace continue, indent and end lists, tasks and quotes, and an edit
changes only the characters you typed.

The document holds the Markdown and nothing else: one plain paragraph per
line. Nothing is parsed into nodes, so the text that comes out is the text
that went in. The look is drawn over it with decorations, from the
[`quietmark`](https://www.npmjs.com/package/quietmark) core. A change reads
again only the blocks it touched.

## Installing

For ProseMirror:

```sh
npm install quietmark-prosemirror prosemirror-model prosemirror-state prosemirror-transform prosemirror-view
```

For TipTap 3:

```sh
npm install quietmark-prosemirror @tiptap/core @tiptap/pm
```

The core, `quietmark`, comes with the package.

## Loading the core

The core is a WebAssembly module. Load it before you make an editor. With
Vite:

```ts
import { init } from "quietmark";
import wasmUrl from "quietmark/quietmark_bg.wasm?url";

await init(wasmUrl);
```

The [`quietmark` README](https://www.npmjs.com/package/quietmark) covers
the other ways to load it.

## ProseMirror

```ts
import { init } from "quietmark";
import wasmUrl from "quietmark/quietmark_bg.wasm?url";
import { docOf, quietmark, schema, textOf } from "quietmark-prosemirror";
import "quietmark-prosemirror/style.css";
import { baseKeymap } from "prosemirror-commands";
import { history, redo, undo } from "prosemirror-history";
import { keymap } from "prosemirror-keymap";
import { EditorState } from "prosemirror-state";
import { EditorView } from "prosemirror-view";

await init(wasmUrl);

const state = EditorState.create({
  schema,
  doc: docOf("# Groceries\n\n- [ ] milk\n"),
  plugins: [
    quietmark(),
    history(),
    keymap({ "Mod-z": undo, "Shift-Mod-z": redo, "Mod-y": redo }),
    keymap(baseKeymap),
  ],
});
const view = new EditorView(document.querySelector("#editor"), { state });

const markdown = textOf(view.state.doc);
```

Put `quietmark()` ahead of any keymap, so it sees Enter, Tab and Backspace
first. The document must use `schema`, or a schema shaped like it: a `doc`
of `paragraph`s that hold text. An inline node with no text of its own,
such as a mention chip, can sit in a line too: it reads as U+FFFC, one
character, and the look draws around it.

## TipTap

```ts
import { Editor } from "@tiptap/core";
import { init } from "quietmark";
import wasmUrl from "quietmark/quietmark_bg.wasm?url";
import { markdownContent, Quietmark, QuietmarkKit } from "quietmark-prosemirror/tiptap";
import "quietmark-prosemirror/style.css";

await init(wasmUrl);

const editor = new Editor({
  element: document.querySelector("#editor"),
  extensions: [...QuietmarkKit, Quietmark.configure({ options: { math: false } })],
  content: markdownContent("# Groceries\n\n- [ ] milk\n"),
});

const markdown = editor.storage.quietmark.markdown();
```

`QuietmarkKit` is the document, line and text nodes, in place of TipTap's
own. `Quietmark` takes the same options as the plugin. `markdownContent`
turns a text into TipTap content, and `markdownOf(doc)` reads it back from
any document.

Don't add StarterKit or other nodes and marks: the document holds only
lines of text. An extension that rewrites what you type, such as one that
turns `--` into a dash, changes the Markdown.

## Options

`quietmark(options)` and `Quietmark.configure(options)` take:

| Option | What it does |
| --- | --- |
| `options` | What the look draws, as in the core: `foldLines`, `bullets`, `tasks`, `math`, `images`, `html`, `blocks` and `maxBlock`. Any field left out takes the note preset's value. |
| `highlight` | Colours code in fences. See [Code colours](#code-colours). |
| `renderBlock` | Draws a block, such as a formula, a picture or a fence you registered. See [Drawing blocks](#drawing-blocks). |
| `destroyBlock` | Called when a block `renderBlock` drew leaves the page. |
| `renderFormula` | Draws `$x$` in a sentence. Without it a formula shows its source. |
| `onLinkClick` | Called when a link is pressed with Command, or Control off a Mac. |
| `tab` | Whether Tab and Shift-Tab stay in the editor to indent. On by default. Turn it off to leave Tab for moving focus. |
| `heldMs` | How long markers stay as they were after a press lets go, so a click that focuses the editor doesn't move the text under the pointer. 250 milliseconds by default. |

To change `options` on a running editor, send them in a transaction's
meta. The plugin draws everything again.

```ts
import { type QuietmarkMeta, quietmarkKey } from "quietmark-prosemirror";
import type { EditorView } from "prosemirror-view";

function hideFormulas(view: EditorView): void {
  const meta: QuietmarkMeta = { options: { math: false } };
  view.dispatch(view.state.tr.setMeta(quietmarkKey, meta));
}
```

As everywhere in Quietmark, a field left out takes the note preset's value,
not the value it had before.

## Links

A link opens on a Command-click, or a Control-click off a Mac. A reference
link finds its address in its definition, wherever that is.

Without `onLinkClick`, only `http:`, `https:` and `mailto:` addresses open,
in a new window with `noopener`. With it, the plugin calls it with the
address and opens nothing itself. Return `false` to leave the click to the
editor.

```ts
import { quietmark } from "quietmark-prosemirror";

const plugin = quietmark({
  onLinkClick: (url) => {
    if (!url.startsWith("https:")) return false;
    window.open(url, "_blank", "noopener,noreferrer");
  },
});
```

## Drawing blocks

Some blocks draw whole while the selection is off them: a `$$` formula
block, a picture on a line of its own, a callout such as `> [!NOTE]`, an
HTML block such as `<details>`, and the fences and `:::` containers you
register in `options.blocks`. The note preset registers `mermaid` fences.

By default each draws as text, never as markup: a formula, an HTML block or
a fence shows its source, and a callout its title and body. A picture loads
only from an `http:`, `https:`, `data:image/` or `blob:` address, or a
relative one. `defaultBlock(block)` returns that drawing, and
`safeImage(url)` says whether an address passes.

`renderBlock(block, view)` draws a block your own way. Return an element,
or nothing to keep the default. The block's `kind` says what it is, and
`source` is what it draws from, such as a formula without its `$$` lines.

```ts
import { quietmark, safeImage } from "quietmark-prosemirror";

const plugin = quietmark({
  renderBlock: (block) => {
    if (block.kind !== "image" || !safeImage(block.url)) return undefined;
    const figure = document.createElement("figure");
    const image = document.createElement("img");
    image.src = block.url;
    image.alt = block.alt;
    const caption = document.createElement("figcaption");
    caption.textContent = block.alt;
    figure.append(image, caption);
    return figure;
  },
});
```

The text belongs to whoever wrote it. A drawing that turns it into HTML,
such as a Markdown or Mermaid renderer, must make that HTML safe before it
reaches the page.

A press on a drawing puts the caret in its source, unless it lands on an
`a`, `summary` or `button` inside a drawing you made. The arrow keys step
into a drawing's source from the line above or below.

The web example draws a fence of its own in
[`examples/web/src/flow.ts`](https://github.com/MaxMB15/Quietmark/blob/main/examples/web/src/flow.ts).

## Code colours

`highlight(code, lang)` gets the code of each fence that names a language,
and the language as written. It returns tokens, each a range of the code
and a class to put on it. Ranges count from the start of the code. The
plugin keeps the tokens until the fence's block is read again.

```ts
import type { Highlight, Token } from "quietmark-prosemirror";

const highlight: Highlight = (code, lang) => {
  if (lang !== "sh") return [];
  const tokens: Token[] = [];
  for (const match of code.matchAll(/#[^\n]*/g)) {
    tokens.push({ from: match.index, to: match.index + match[0].length, class: "tok-comment" });
  }
  return tokens;
};
```

The stylesheet has no colours for these classes, so the page styles them.
A page that already uses a highlighter can turn its tokens into these.

## Read-only

A read-only editor draws everything as it reads, wherever the selection
is. Task boxes and drawings don't respond to a press, and a Command- or
Control-click still opens links.

In ProseMirror, make `editable` return `false`. After changing what it
returns, call `view.setProps` so the editor asks again:

```ts
import type { EditorView } from "prosemirror-view";

function setReadOnly(view: EditorView, readOnly: boolean): void {
  view.setProps({ editable: () => !readOnly });
}
```

In TipTap, call `editor.setEditable(false)`.

## Keys and the clipboard

- Enter, Tab, Shift-Tab and Backspace go to the core first. Where the core
  gives a key no meaning, Enter starts a new line, Tab types a tab,
  Shift-Tab does nothing and Backspace is left to the editor.
- Shift-Enter always starts a new line.
- The plugin leaves keys alone while an input method is composing, while
  the editor is read-only, and while Alt, Command or Control is held.
- Markers show around the caret only while the editor has the focus.
- A copy is the text's lines. A paste is plain text, with `\r\n` turned
  into `\n`.

## Commands and helpers

| Export | What it is |
| --- | --- |
| `quietmark(options?)` | The plugin. |
| `pressKey(key)` | A command that presses `"Enter"`, `"Tab"`, `"ShiftTab"` or `"Backspace"`, as the plugin does. |
| `toggleTask(pos?)` | A command that ticks or clears the task on the line holding `pos`, or the selection's line. |
| `insertText(text)` | A command that types `text` over the selection, line breaks and all. |
| `setMarkdown(text)` | A command that replaces the whole text. |
| `editTransaction(state, edit, select?)` | The transaction for a core `Edit`. With `select`, on by default, the selection goes where the edit says. |
| `schema` | The line schema. |
| `docOf(text, schema?)` | The document for a text, one paragraph per line. |
| `textOf(doc)` | The text a document holds, its lines joined with `\n`. |
| `textLength(doc)` | The text's length, counted without building it. |
| `sliceOf(text, schema?)` | A text as a slice to put in a document. |
| `offsetAt(doc, pos, round?)` | The text offset of a document position. Between lines, `"down"` gives the end of the line before and `"up"` the start of the line after. |
| `posAt(doc, offset)` | The document position of a text offset. |
| `coreOf(state)` | The core `Document` the plugin keeps, holding the state's text, or `undefined` without the plugin. |
| `selectionOf(state)` | The selection as text offsets. |
| `quietmarkKey` | The plugin's key, for its state and for `setMeta`. |

Text offsets count UTF-16 code units, as JavaScript strings do.

```ts
import { pressKey, toggleTask } from "quietmark-prosemirror";
import type { EditorView } from "prosemirror-view";

function tickTask(view: EditorView): boolean {
  return toggleTask()(view.state, view.dispatch);
}

function continueList(view: EditorView): boolean {
  return pressKey("Enter")(view.state, view.dispatch);
}
```

## Styling

Import the stylesheet once:

```ts
import "quietmark-prosemirror/style.css";
```

The plugin puts the class `qm-editor` on the editor. Every colour and font
in the stylesheet is a variable on it:

| Variable | Used for |
| --- | --- |
| `--qm-text` | Text. |
| `--qm-muted` | Quotes, ticked tasks, bullets, small headings and HTML blocks. |
| `--qm-subtle` | Markers that show, fence lines, comments and a table's delimiter row. |
| `--qm-primary` | Links and footnote numbers. |
| `--qm-border` | Borders of code, tables, rules and drawn blocks. |
| `--qm-code-bg` | Inline code and formulas. |
| `--qm-panel` | Code blocks. |
| `--qm-mark` | What `<mark>` holds. |
| `--qm-quote-bar` | A quote's bar. |
| `--qm-note`, `--qm-tip`, `--qm-important`, `--qm-warning`, `--qm-caution` | Each callout's bar. |
| `--qm-font` | Text's font. |
| `--qm-mono` | Code's font. |

Dark colours apply when the system asks for them, or under
`data-theme="dark"` on the editor or any element around it.
`data-theme="light"` keeps the editor light. The stylesheet's dark rules
weigh as much as three classes, so a rule of your own that sets the
variables needs more weight to win, such as the editor's id. A rule like
this sets the values in both themes.

```css
#editor.qm-editor {
  --qm-primary: #8250df;
  --qm-font: Georgia, serif;
}
```

Each part of the look has a class, for styling beyond the variables:

- Inline: `qm-strong`, `qm-em`, `qm-strike`, `qm-code`, `qm-math`,
  `qm-link`, `qm-done`, `qm-comment`, and `qm-tag-kbd` and the like for
  what a paired HTML tag holds.
- Markers: `qm-marker` while one shows, `qm-hidden` while it hides.
- Lines: `qm-heading` with `qm-h1` to `qm-h6`, `qm-quote` with
  `qm-quote-2` and deeper, `qm-callout-note` and the other kinds,
  `qm-code-line` with `qm-code-first` and `qm-code-last`, `qm-fence`,
  `qm-folded` for a line that folds away, `qm-rule` with `qm-rule-drawn`
  while it draws as a line, `qm-task-done`, `qm-table` with
  `qm-table-head`, `qm-table-delimiter` and `qm-table-last`, and
  `qm-preview-source` for the lines a drawn block stands for.
- Drawings: `qm-bullet`, `qm-task`, `qm-cell-border`,
  `qm-pad`, `qm-break`, `qm-footnote`, `qm-formula`, and `qm-block` with
  `qm-block-math`, `qm-block-image` and the other kinds, `qm-block-title`,
  `qm-block-body`, `qm-block-source` and `qm-image`. A drawn block also
  carries its kind in `data-kind`.

## License

MIT. See [LICENSE](https://github.com/MaxMB15/Quietmark/blob/main/LICENSE).
