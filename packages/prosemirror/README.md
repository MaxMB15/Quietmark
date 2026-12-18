# @quietmark/prosemirror

Quietmark's ProseMirror plugin: live-preview Markdown editing in a
ProseMirror editor.

<!-- family -->
Quietmark is a live-preview Markdown editor that never rewrites your
text. It works like Obsidian's live preview, as a library for your own
app. While the caret is away, `**bold**` reads as bold and `- [ ] milk`
as a box to tick. When the caret reaches a token, its syntax shows again
so you can edit it. The text you save is the Markdown as it was typed.
One Rust core runs the editor on the web, in native iOS and Android
views, and in React Native.

Try it in your browser: <https://maxmb15.github.io/Quietmark/>

| Package | For |
| --- | --- |
| [`@quietmark/react`](https://www.npmjs.com/package/@quietmark/react) | React web apps |
| [`@quietmark/tiptap`](https://www.npmjs.com/package/@quietmark/tiptap) | Editors built on TipTap |
| [`@quietmark/prosemirror`](https://www.npmjs.com/package/@quietmark/prosemirror) | Editors built on ProseMirror, and web apps in Vue, Svelte, Angular or plain JavaScript |
| [`@quietmark/react-native`](https://www.npmjs.com/package/@quietmark/react-native) | React Native and Expo apps on iOS and Android |
| [Quietmark for iOS](https://github.com/MaxMB15/Quietmark/tree/main/apple#readme) | SwiftUI and UIKit apps, through Swift Package Manager |
| [Quietmark for Android](https://github.com/MaxMB15/Quietmark/tree/main/android#readme) | Jetpack Compose and Android View apps, from Maven Central |
| [`@quietmark/core`](https://www.npmjs.com/package/@quietmark/core) | The WebAssembly core the web packages run on, for a view of your own or tests |
<!-- /family -->

![The Quietmark editor beside the Markdown it stores. Markers show only around the caret, ticking a task changes one character, and typing in a table cell changes only that row.](https://raw.githubusercontent.com/MaxMB15/Quietmark/main/.github/assets/demo.gif)

You edit the Markdown itself. While the caret is away, `**bold**` reads as
bold, `- [ ] milk` as a box beside "milk", and a table as a grid. Move the
caret onto a token and only that token shows its syntax again. Enter, Tab
and Backspace continue, indent and end lists, tasks and quotes, and an edit
changes only the characters you typed.

The page can draw directives of its own, such as `:::panel` around some
lines or `:tag[new]` in a sentence, and hold marks over the text, such as
a pill for a person, which the caret steps over whole.

The document holds the Markdown and nothing else: one plain paragraph per
line. Nothing is parsed into nodes, so the text that comes out is the text
that went in. The look is drawn over it with decorations, from
[`@quietmark/core`](https://www.npmjs.com/package/@quietmark/core). A
change reads again only the blocks it touched.

## When to pick it

Pick it for notes, docs or a message box in a ProseMirror app, or in a web
app built with Vue, Svelte, Angular or no framework, when the Markdown you
store should come back exactly as it was typed and people should read it
formatted while they write.

On TipTap, use
[`@quietmark/tiptap`](https://www.npmjs.com/package/@quietmark/tiptap),
the same plugin as a TipTap extension. In a React app,
[`@quietmark/react`](https://www.npmjs.com/package/@quietmark/react) wraps
this plugin in a component and loads the core for you.

Look elsewhere when people should never see Markdown, where a rich-text
schema fits better, or when every marker should stay on screen, as in
CodeMirror. Collaboration isn't built in. The plugin's steps go to and
from JSON like any other ProseMirror step, so a collaboration layer of
your own can send them.

The same core runs a native editor for React Native,
[`@quietmark/react-native`](https://www.npmjs.com/package/@quietmark/react-native),
and views for iOS and Android, so a web app and its phone app can share
one editor's behavior.

## Installing

```sh
npm install @quietmark/prosemirror @quietmark/core prosemirror-model prosemirror-state prosemirror-transform prosemirror-view
```

`@quietmark/core` is the WebAssembly the plugin runs on. The app loads it,
so it's installed beside the plugin rather than inside it, and the two
share one copy.

## Loading the core

The core is a WebAssembly module. Load it before you make an editor. With
Vite:

```ts
import { init } from "@quietmark/core";
import wasmUrl from "@quietmark/core/quietmark_bg.wasm?url";

await init(wasmUrl);
```

The [`@quietmark/core` README](https://www.npmjs.com/package/@quietmark/core) covers
the other ways to load it.

## ProseMirror

```ts
import { init } from "@quietmark/core";
import wasmUrl from "@quietmark/core/quietmark_bg.wasm?url";
import { docOf, quietmark, schema, textOf } from "@quietmark/prosemirror";
import "@quietmark/prosemirror/style.css";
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

The same in a component, in [Vue](https://github.com/MaxMB15/Quietmark/tree/main/examples/vue), in
[Svelte](https://github.com/MaxMB15/Quietmark/tree/main/examples/svelte) and in a
[page with no framework](https://github.com/MaxMB15/Quietmark/tree/main/examples/plain).

## TipTap

Use [`@quietmark/tiptap`](https://www.npmjs.com/package/@quietmark/tiptap).
It is this plugin as a TipTap extension, and takes the same options.

## Options

`quietmark(options)` and `Quietmark.configure(options)` take:

| Option | What it does |
| --- | --- |
| `options` | What the look draws, as in the core: `foldLines`, `bullets`, `tasks`, `math`, `images`, `html`, `blocks` and `maxBlock`. Any field left out takes the note preset's value. |
| `highlight` | Colors code in fences. See [Code colors](#code-colors). |
| `renderBlock` | Draws a block, such as a formula, a picture or a fence you registered. See [Drawing blocks](#drawing-blocks). |
| `destroyBlock` | Called when a block `renderBlock` drew leaves the page. |
| `renderFormula` | Draws `$x$` in a sentence. Without it a formula shows its source. |
| `linkClick` | What a plain click on a link does. With `"open"`, the default, it opens the link, and with `"edit"` it puts the caret in it. See [Links](#links). |
| `onLinkClick` | Opens a link the user clicked, in place of opening web and mail addresses in a new window. See [Links](#links). |
| `tab` | Whether Tab and Shift-Tab stay in the editor to indent. On by default. Turn it off to leave Tab for moving focus. |
| `heldMs` | How long markers stay as they were after a press lets go, so a click that focuses the editor doesn't move the text under the pointer. 250 milliseconds by default. |
| `directives` | The directives the page draws, each made with `defineDirective`. See [Directives](#directives). |
| `marks` | The marks the text starts with. See [Marks](#marks). |
| `markStyles` | How each kind of mark looks, by kind. |
| `onChange` | Called with the text and its marks after each edit the user makes. See [What the app hears](#what-the-app-hears). |
| `onSelectionChange` | Called with the selection, as text offsets, when it moves. |

To change `options` on a running editor, send them in a transaction's
meta. The plugin draws everything again.

```ts
import { type QuietmarkMeta, quietmarkKey } from "@quietmark/prosemirror";
import type { EditorView } from "prosemirror-view";

function hideFormulas(view: EditorView): void {
  const meta: QuietmarkMeta = { options: { math: false } };
  view.dispatch(view.state.tr.setMeta(quietmarkKey, meta));
}
```

As everywhere in Quietmark, a field left out takes the note preset's value,
not the value it had before.

## Links

What a click on a link does depends on `linkClick`:

- `"open"`, the default. A plain click opens the link. With Command down,
  or Control off a Mac, a click puts the caret in the link as it would in
  text.
- `"edit"`. A plain click puts the caret in the link, and a Command-click,
  or a Control-click off a Mac, opens it.

A link being edited takes clicks as `"edit"` does, whichever is set. That's
a link the selection touches, so its brackets and address show. A reference
link finds its address in its definition, wherever that is.

With `"open"`, a link opens when a press lets go without moving, so a press
that starts on a link and drags still selects text. The first click of a
double click opens the link, and the second selects the word.

On a touch screen, a tap on a link opens it with `"open"`. To edit the link,
tap just before or after it, or move the caret there with the keyboard. Its
brackets and address show, and a tap on it then puts the caret in it.

To change `linkClick` on a running editor, send it in a transaction's meta,
as `{ linkClick: "edit" }`. A meta without it leaves it as it was.

The pointer cursor goes on a link a click would open, and never on a link
being edited unless Command or Control is down. The editor has the class
`qm-links-open` with `"open"` and `qm-linking` while the key is down, and a
link being edited has `qm-link-editing`, so a page can style the cursor its
own way.

Without `onLinkClick`, only `http:`, `https:` and `mailto:` addresses open,
in a new window with `noopener`. With it, the plugin calls it with the
address and opens nothing itself. With `"open"` it runs when a plain click
lets go. With `"edit"`, and for a link being edited, it runs when a press
with Command or Control goes down. Return `false` to leave the click to the
editor, which puts the caret there.

```ts
import { quietmark } from "@quietmark/prosemirror";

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
import { quietmark, safeImage } from "@quietmark/prosemirror";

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
The [custom rendering guide](https://github.com/MaxMB15/Quietmark/blob/main/guides/custom-rendering.md) draws Mermaid diagrams, KaTeX
formulas and a chart fence, and colors code with Prism.

## Directives

A directive is something the page draws, written in one of three forms.

```md
:::panel[Before you start]{tone=info}
Lines inside a panel.
:::

::card[A quiet morning]{src=morning.png}

A sentence with a :tag[new]{tone=warn} in it.
```

`:::name` opens a container, whose lines run to a `:::` line of their own.
`::name` is a leaf, on a line of its own. `:name` sits in a sentence. Each
can take a `[label]` and `{attributes}`, both optional.

`defineDirective(spec)` says how the page draws one, and the plugin takes
the specs as `directives`. Each spec's name and forms join the look's
`options.directives`, and only those draw. A directive with another name,
or in a form its spec leaves out, stays text.

```ts
import { defineDirective, quietmark } from "@quietmark/prosemirror";

const panel = defineDirective({
  name: "panel",
  forms: ["container"],
  render(d) {
    const dom = document.createElement("aside");
    dom.textContent = d.content ?? "";
    return dom;
  },
  update(dom, d) {
    dom.textContent = d.content ?? "";
    return true;
  },
  destroy(dom) {
    // Let go of anything render set up.
  },
});

const plugin = quietmark({ directives: [panel] });
```

### When each call runs

A directive stays the same one while its name, its form and its first
character stay the same. Text typed before it moves it along without
making it a new one.

- `render(d, ctx)` runs once, when the directive first draws. The plugin
  puts the element it returns inside a wrapper of its own.
- `update(dom, d, ctx)` runs when what the directive reads changed, such
  as its label or a line inside it, and when the editor turns read-only
  or editable. Return `true` once `dom` is up to date. Return `false`, or
  leave `update` out, and the plugin calls `destroy`, then `render` again.
- `destroy(dom)` runs when the directive leaves the text or the editor
  closes.

A keystroke anywhere else calls none of them, even one in the same block.
With the caret inside a directive its source shows and the drawing waits.
When the caret leaves, the same drawing comes back, through `update` if the
text changed. New text from `setMarkdown`, or a new editor state, draws
every directive anew.

### What a directive reads

`render` and `update` get a `DirectiveData`. Every offset in it counts from
the directive's first character, so text typed before the directive
doesn't change it.

| Field | What it holds |
| --- | --- |
| `name`, `form` | Its name, and `"container"`, `"leaf"` or `"text"`. |
| `label` | Its `[label]` as `{ text, range }`, or null. |
| `attributes` | `{ id, classes, pairs }`. The last `#id` or null, every `.class` in order, and each `key=value` as a pair. Values decode character references. |
| `rawAttributes` | Its `{attributes}` as written, braces and all, or empty. |
| `body`, `content` | A container's lines between its fences, as a range and as written, or null. |
| `source` | All of it, as written. |
| `range` | All of it, from its first colon to the end of its closing line. |
| `caret` | Where the caret goes to edit it. |

Like any drawing, a directive's text belongs to whoever wrote it. Set it
with `textContent`, not `innerHTML`, and check an address with
`safeImage` before loading it.

### Presses

`press` says what a press on the drawing does.

- `"edit-source"`, the default, puts the caret where `d.caret` says, and
  the source shows.
- `"widget"` leaves presses to the drawing, for one with controls of its
  own. `ctx.editSource()` puts the caret in the source, from an Edit
  button for one.

`ctx.readonly` says whether the editor is read-only now. A read-only
editor keeps the caret out, and `ctx.editSource()` does nothing there.

### Directive blocks from before

A `{ directive: "name" }` rule in `options.blocks` still draws its
container through `renderBlock`, with `kind` `"directive"`. A spec of the
same name takes over from the rule.

The web example draws one directive in each form in
[`examples/web/src/directives.ts`](https://github.com/MaxMB15/Quietmark/blob/main/examples/web/src/directives.ts).

## Marks

A mark is a range of text the app names, such as a person someone
mentioned. Each is `{ id, kind, range }`, with the range in text offsets.
The text stays plain Markdown and the marks sit beside it, so a host saves
them apart from the text. The look reads a mark's characters as plain
text, so `**` inside a mark never starts bold.

The editor keeps every mark whole.

- The caret never stops inside a mark. Put there, it moves to the nearer
  end.
- Left and Right step over a mark. With Shift, the selection takes it
  whole.
- Backspace just past a mark, or Delete just before it, takes it whole.
- An edit that reaches into a mark, such as typing over half of it, takes
  the whole mark away, in the same undo step as the edit.
- Typing just before or just after a mark leaves it as it was.

Two commands change the marks.

```ts
import { insertMark, setMarks } from "@quietmark/prosemirror";
import type { EditorView } from "prosemirror-view";

// The user picked a name from a list, and it goes in place of the selection.
function mention(view: EditorView, id: string, name: string): boolean {
  return insertMark({ id, kind: "person", text: name })(view.state, view.dispatch);
}

// The app's own marks, in place of every one there was.
function loadMarks(view: EditorView): boolean {
  return setMarks([{ id: "u42", kind: "person", range: { from: 6, to: 9 } }])(view.state, view.dispatch);
}
```

`insertMark` types the mark's text over the selection, marks it, and puts
the caret just past it. That is one undo step, and `onChange` reports it
like typing. `setMarks` replaces every mark and drops any that is empty,
off the text, or overlapping an earlier one. A caret left inside a mark
moves out. `setMarkdown(text, marks)` sets the text and its marks
together. The app hears nothing from `setMarks` or `setMarkdown`.

`setMarks` and `insertMark` read again and draw anew only the lines whose
marks change, so neither costs more than a keystroke elsewhere in a long
note. A `marks` option given at the start is read with the text, in one
pass.

`markStyles` colors each kind. A kind with no style draws with
`.qm-mark` alone, which uses `--qm-pill`.

```ts
import type { Mark } from "@quietmark/core";
import { quietmark } from "@quietmark/prosemirror";

const marks: Mark[] = [{ id: "u42", kind: "person", range: { from: 6, to: 9 } }];

const plugin = quietmark({
  marks,
  markStyles: { person: { background: "#ddf4ff", foreground: "#0a3069", radius: 6 } },
});
```

`radius` takes pixels as a number, or any CSS length as a string.

Undo brings a mark back with its text. Undo an edit that took a mark away,
and the text and the mark come back, with the same id and kind. Redo takes
the mark away again. Undo after `insertMark` takes the mark and its text
away, and redo puts both back. A `setMarks` call is not an undo step, so
undo never takes it back.

The marks ride in the editor's history as a `MarksStep`, a step that
changes the marks and leaves the text alone. The plugin adds one after
each edit that changed the marks, in the same undo step. A transaction
that holds only a `MarksStep` has `docChanged` set, though its `doc` is
its `before`, so compare those two to tell whether the text changed. The
step goes to and from JSON like any other, so collaboration sends it
along.

## What the app hears

`onChange({ text, marks })` comes once for each edit the user makes:
typing, a key, a paste, a drop, undo, redo or `insertMark`. Then
`onSelectionChange({ from, to })` comes once, if the selection moved. A
move with no edit calls `onSelectionChange` alone. Mark trimming and caret
snapping happen inside the same edit, so they never add a call.

`insertMark` comes from the app, but it stands for something the user
did, such as picking a name from a list. It calls `onChange`, then
`onSelectionChange`, as typing does. `setMarkdown` and `setMarks` call
neither, and the `marks` option an editor starts with calls nothing.
Undoing a `setMarkdown` is an edit like any undo, so the app hears it.

```ts
import { quietmark } from "@quietmark/prosemirror";

const plugin = quietmark({
  onChange: ({ text, marks }) => localStorage.setItem("note", JSON.stringify({ text, marks })),
  onSelectionChange: ({ from, to }) => console.log(`selected ${from} to ${to}`),
});
```

## Code colors

`highlight(code, lang)` gets the code of each fence that names a language,
and the language as written. It returns tokens, each a range of the code
and a class to put on it. Ranges count from the start of the code. The
plugin keeps the tokens until the fence's block is read again.

```ts
import type { Highlight, Token } from "@quietmark/prosemirror";

const highlight: Highlight = (code, lang) => {
  if (lang !== "sh") return [];
  const tokens: Token[] = [];
  for (const match of code.matchAll(/#[^\n]*/g)) {
    tokens.push({ from: match.index, to: match.index + match[0].length, class: "tok-comment" });
  }
  return tokens;
};
```

The stylesheet has no colors for these classes, so the page styles them.
A page that already uses a highlighter can turn its tokens into these.

## Accessibility

A screen reader hears the note as it looks. A hidden marker is marked
`aria-hidden`, and one that shows around the caret is read. Headings have
their level, a link has the role `link` until the selection touches it, and
a rule is a separator. Each task's box is a checkbox named by its line, and
in a read-only editor it has `aria-disabled`.

The editor has the role `textbox` and `aria-multiline`, and `aria-readonly`
while it's read-only. Give it a name with the view's `attributes`, which
win over the plugin's:

```ts
import { docOf, quietmark, schema } from "@quietmark/prosemirror";
import { EditorState } from "prosemirror-state";
import { EditorView } from "prosemirror-view";

const view = new EditorView(document.querySelector("#editor"), {
  state: EditorState.create({ schema, doc: docOf("- [ ] milk\n"), plugins: [quietmark()] }),
  attributes: { "aria-label": "Note" },
});
```

From the keyboard:

- Space ticks a box that has the focus, and the box keeps it. With the
  caret in a task's line its box shows as `[ ]`, to edit as text, and
  `toggleTask()` ticks it from a key or button of your own.
- Escape, then Tab within two seconds, moves the focus on instead of
  indenting.
- No key opens a link until you bind one to `followLink()`, which opens the
  link the caret is in.

```ts
import { followLink } from "@quietmark/prosemirror";
import { keymap } from "prosemirror-keymap";

const links = keymap({ "Mod-Enter": followLink() });
```

A table reads as its rows of text, without rows and columns a screen reader
can move by. A drawing of your own, such as a diagram, needs a label of its
own.

## Read-only

A read-only editor draws everything as it reads, wherever the selection
is. Task boxes and drawings don't respond to a press. A click on a link
opens it with either `linkClick`, with or without Command or Control, and
a press that drags selects text.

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

- Enter, Tab, Shift-Tab, Backspace, Delete and the arrows go to the core
  first. Where the core gives a key no meaning, Enter starts a new line,
  Tab types a tab, Shift-Tab does nothing, and Backspace, Delete and the
  arrows are left to the editor. The core gives Delete and the arrows a
  meaning only at a mark's edge.
- Escape, then Tab or Shift-Tab within two seconds, leaves the key to the
  browser, which moves the focus.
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
| `pressKey(key)` | A command that presses `"Enter"`, `"Tab"`, `"ShiftTab"`, `"Backspace"`, `"Delete"`, `"Left"` or `"Right"`, as the plugin does. |
| `toggleTask(pos?)` | A command that ticks or clears the task on the line holding `pos`, or the selection's line. |
| `followLink(open?)` | A command that opens the link the caret is in or beside. `open` is called with its address, and returns `false` to leave it. Without `open`, web and mail addresses open in a new window. |
| `insertText(text)` | A command that types `text` over the selection, line breaks and all. |
| `setMarkdown(text, marks?)` | A command that replaces the whole text, and the marks with `marks`, none by default. |
| `insertMark(mark)` | A command that types `mark.text` over the selection and marks it with `mark.id` and `mark.kind`. |
| `setMarks(marks)` | A command that replaces every mark. |
| `MarksStep` | The step that carries a change to the marks through the history. It changes no text. |
| `defineDirective(spec)` | A directive the page draws, typed. See [Directives](#directives). |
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
import { pressKey, toggleTask } from "@quietmark/prosemirror";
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
import "@quietmark/prosemirror/style.css";
```

The plugin puts the class `qm-editor` on the editor. Every color and font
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
| `--qm-pill` | A mark of a kind `markStyles` doesn't style. |
| `--qm-quote-bar` | A quote's bar. |
| `--qm-note`, `--qm-tip`, `--qm-important`, `--qm-warning`, `--qm-caution` | Each callout's bar. |
| `--qm-font` | Text's font. |
| `--qm-mono` | Code's font. |

Dark colors apply when the system asks for them, or under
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
- The editor: `qm-links-open` while a plain click opens a link, and
  `qm-linking` while Command, or Control off a Mac, is down.
- A link: `qm-link-editing` while the selection touches it.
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
- Directives: `qm-directive` on the wrapper around each drawing, with
  `qm-block` too for a container or a leaf, and `data-name` and
  `data-form`. A text directive the core reads but no spec draws shows its
  label or name in `qm-directive-plain`.
- Marks: `qm-mark` with `qm-mark-` and the kind, such as `qm-mark-person`,
  and the mark's id and kind in `data-mark` and `data-mark-kind`.

## License

MIT. See [LICENSE](https://github.com/MaxMB15/Quietmark/blob/main/LICENSE).
