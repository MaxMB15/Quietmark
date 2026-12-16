# @quietmark/react

Quietmark for React: a live-preview Markdown editor component for web
apps. It loads its core by itself.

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

`QuietmarkEditor` is a Markdown editor for React on a web page. Its text is
always the Markdown that was typed, and it runs the
[`@quietmark/prosemirror`](https://github.com/MaxMB15/Quietmark/tree/main/packages/prosemirror#readme)
plugin inside a component.

Its props, events and ref methods have the same names and shapes as those
of [`@quietmark/react-native`](https://github.com/MaxMB15/Quietmark/tree/main/packages/react-native#readme),
so an app can share its editor code between the web and its phone app.

## Installing

```sh
npm install @quietmark/react @quietmark/core
```

The ProseMirror plugin and the ProseMirror packages it needs come with it.
React 18 and 19 both work.

## Usage

```tsx
import { QuietmarkEditor } from "@quietmark/react";
import "@quietmark/react/style.css";
import { useState } from "react";

export function Note() {
  const [text, setText] = useState("# Groceries\n\n- [ ] milk\n");
  return <QuietmarkEditor value={text} onChangeText={setText} placeholder="Write something" />;
}
```

Import the stylesheet once. The editor loads the core by itself.

Every offset, in a selection, a mark or `setSelection`, counts UTF-16 code
units, as a JavaScript string does.

## Loading the core

The core is a WebAssembly module, `quietmark_bg.wasm`, in
`@quietmark/core`. The first editor to mount loads it, unless the app
already has, and every editor on the page shares that load. Until the
core is ready, the editor's element holds the text's lines, hidden, so it
takes about the room the editor will take and the page doesn't jump.

Without a URL, the module loads from beside the core's script, through
`new URL("quietmark_bg.wasm", import.meta.url)`. A bundler that knows that
pattern copies the file and gives the right address. A Playwright check
that types into the editor gave these results with Vite 8.4, 7.3 and 6.4
and Next.js 16.5:

| Setup | Without a URL |
| --- | --- |
| Vite 8, `vite dev` and `vite build` | Works |
| Vite 6 and 7, `vite build` | Works |
| Vite 6 and 7, `vite dev` | Fails |
| Next.js 16, Turbopack or webpack, `next dev` and `next build` | Works |

Vite 7 and earlier pre-bundle dependencies for the dev server with
esbuild, which moves the core's script to `node_modules/.vite/deps` and
leaves the module behind. The fetch gets the page's HTML back, the console
shows `expected magic word 00 61 73 6d`, and the editor logs
`quietmark: the core's WebAssembly didn't load`. To fix it, give the
editor the module's URL:

```tsx
import wasm from "@quietmark/core/quietmark_bg.wasm?url";
import { QuietmarkEditor } from "@quietmark/react";

export const Notes = () => <QuietmarkEditor wasm={wasm} defaultValue="# Notes" />;
```

In Vite the URL works for `vite dev` and `vite build` alike, so a Vite app
can always pass it. To load the core once for every editor, call `load`
before the first one renders:

```ts
import wasm from "@quietmark/core/quietmark_bg.wasm?url";
import { load } from "@quietmark/react";

load(wasm);
```

`load(input?)` and `wasm` take what the core's `init` takes: a URL, a
`Request`, a `Response`, bytes or a compiled `WebAssembly.Module`, or a
promise of one. `load` returns a promise that settles once the core has
loaded. A call while a load is under way returns that load, and a call
after one failed tries again.

A webview that loads its page from disk may not be able to fetch a file at
all. Call `initInline()` from `@quietmark/core/inline` before rendering, and
the editor finds the core loaded. The
[`@quietmark/core` README](https://github.com/MaxMB15/Quietmark/tree/main/packages/core#readme)
covers it.

If the core doesn't load, the editor stays an empty box and logs the error
once, with the fix.

## Server rendering

The component touches no `window` or `document` while it renders, so it
renders on a server, as in Next.js. The server sends the box with the
text's lines hidden, and the browser makes the editor once the core loads.
The package's entry says `"use client"`, so a server component can render
`QuietmarkEditor` with props it can send, such as `defaultValue`. Props
that are functions, such as `onChangeText`, need a client component of the
app's own around it.

## Props

| Prop | Type | Default | What it does |
| --- | --- | --- | --- |
| `defaultValue` | `string` | | The starting text, for an editor that keeps its own. |
| `value` | `string` | | The text, for an editor the app controls. See below. |
| `defaultMarks` | `Mark[]` | | The starting marks, with `defaultValue`. See [Marks](#marks). |
| `marks` | `Mark[]` | | The marks, for an editor whose marks the app controls. |
| `markStyles` | `Record<string, MarkStyle>` | | How each kind of mark draws. |
| `options` | `"note"`, `"message"` or `EditorOptions` | `"note"` | What the editor draws. See below. |
| `editable` | `boolean` | `true` | |
| `placeholder` | `string` | | Shown while the text is empty. |
| `autoFocus` | `boolean` | `false` | Focuses the editor once it's on the page. |
| `directives` | `DirectiveSpec[]` | | Directives the app draws with React. See [Directives](#directives). |

These are for the web only:

| Prop | Type | Default | What it does |
| --- | --- | --- | --- |
| `wasm` | `WasmInput` | | Where the core loads from. See [Loading the core](#loading-the-core). |
| `linkClick` | `"open"` or `"edit"` | `"open"` | What a plain click on a link does. See the plugin's [Links](https://github.com/MaxMB15/Quietmark/tree/main/packages/prosemirror#links). |
| `highlight` | `Highlight` | | Colors code in fences. See the plugin's [Code colors](https://github.com/MaxMB15/Quietmark/tree/main/packages/prosemirror#code-colors). |
| `renderBlock` | `(block, view) => HTMLElement` | | Draws a block such as a formula, a picture or a fence in `blocks`. Return nothing for the default. See the plugin's [Drawing blocks](https://github.com/MaxMB15/Quietmark/tree/main/packages/prosemirror#drawing-blocks). |
| `destroyBlock` | `(dom) => void` | | Called when a block `renderBlock` drew leaves the page. |
| `renderFormula` | `(source, view) => HTMLElement` | | Draws `$x$` in a sentence. Without it a formula shows its source. |
| `tab` | `boolean` | `true` | Whether Tab and Shift-Tab stay in the editor to indent. Turn it off to leave Tab for moving focus. |
| `className` | `string` | | Classes for the editor's element, beside `qm-editor`. |
| `style` | `CSSProperties` | | Styles for the editor's element, CSS variables too. |
| `id`, `aria-label`, `aria-labelledby`, `aria-describedby` | `string` | | Go on the editor's element. |

A controlled editor takes `value` and sets it from `onChangeText`. If the
app keeps the old value, the editor goes back to it, so the app can turn a
change down. A value from a render that started before newer typing is
dropped, so a slow render doesn't undo keystrokes. A new value replaces
only the part of the text that differs, so the caret keeps its place in
the text around it. It isn't an undo step.

Most props change a running editor in place. `directives`, `markStyles`,
`tab`, and whether `highlight` and `onLinkPress` are there go into the
plugin when it's made. Changing one starts the editor again on the same
text, marks and selection, and that clears undo. Writing them out on every
render is fine. The editor compares directive names, forms and `press`, and
the mark styles' values, not the objects. Function props are read when
they run, so a new function on every render costs nothing. `defaultValue`,
`defaultMarks` and `autoFocus` are read once.

### Options

`"note"` draws everything. `"message"` keeps every line where it is and
only hides markers: folding, bullets, tasks, images and HTML are off, and
math stays on. An object starts from its `preset`, `"note"` by default, and
changes the fields it names:

```tsx
<QuietmarkEditor options={{ preset: "note", foldLines: false, blocks: [{ fence: "mermaid" }] }} />
```

| Field | What it draws while the caret is off it |
| --- | --- |
| `foldLines` | A fence's own lines, a heading's underline and a table's delimiter row fold away. |
| `bullets` | A list's `-`, `*` or `+` draws as a bullet. |
| `tasks` | `[ ]` and `[x]` draw as boxes, which a click ticks. |
| `math` | `$x$` in a sentence and `$$` blocks draw as formulas. |
| `images` | A picture on a line of its own draws. |
| `html` | Raw HTML blocks draw whole, through `renderBlock`. |
| `blocks` | Fences and `:::` containers that match a rule draw whole, through `renderBlock`. A list given here replaces the preset's, which is `[{ fence: "mermaid" }]`. |
| `maxBlock` | Web only. The longest block, in characters, that reads as Markdown. |

## Events

| Event | Argument | Fires when |
| --- | --- | --- |
| `onChange` | `{ text, marks }` | the text changed, with the marks after it |
| `onChangeText` | `text: string` | the text changed |
| `onSelectionChange` | `{ start, end }` | the selection moved |
| `onLinkPress` | `{ url }`, then the `MouseEvent` | a click opened a link |
| `onFocus` | the `FocusEvent` | the editor took focus |
| `onBlur` | the `FocusEvent` | the editor gave up focus |

An edit calls `onChange`, then `onChangeText`, then `onSelectionChange` if
it moved the selection. Typing, a paste, a drop, undo, redo, `setText`,
`insertText` and `insertMark` are edits. Setting `value`, `marks` or
`setMarks` isn't. A new `value` calls only `onSelectionChange`, and only if
it moved the caret, as clearing a message box does.

Without `onLinkPress`, a click opens web and mail links in a new window.
With it, the app decides and nothing opens by itself. Return `false` to
leave the click to the editor, which puts the caret in the link. With
`linkClick: "open"` a plain click opens a link. With `"edit"` a
Command-click opens it, or a Control-click off a Mac.

## Ref methods

Each method returns a promise, as the native editor's do, so shared code
reads the same. With the editor on the page, the work is done before the
method returns. Before the core has loaded, the call waits for it. After
the editor unmounts, a call does nothing.

| Method | What it does |
| --- | --- |
| `focus()` | Focuses the editor. |
| `blur()` | Drops focus. |
| `getText()` | Resolves to the text as it is now. |
| `setText(text)` | Replaces the text and clears undo, with the caret at the end. `onChangeText` reports it. |
| `insertText(text)` | Inserts at the selection the way typing does, so it undoes. |
| `setSelection(start, end?)` | Selects from `start` to `end`, or puts the caret at `start`. |
| `insertMark({ id, kind, text })` | Puts `text` in place of the selection as one mark, with the caret after it, as one undo step. |
| `setMarks(marks)` | Replaces the marks and keeps the text and undo. Calls no event. |
| `view` | Web only. The ProseMirror `EditorView`, or `null` until the core has loaded. |

Undo and redo are on, with Mod-z, Shift-Mod-z and Mod-y, where Mod is
Command on a Mac and Control elsewhere. The base keymap from
`prosemirror-commands` handles the other keys, as the plugin's README sets
it up.

For anything else, use `view` with the plugin's commands. This package
re-exports the ones an app is likely to want: `toggleTask`, `followLink`,
`pressKey`, `setMarkdown`, `textOf`, `selectionOf`, `posAt`, `offsetAt`,
`quietmarkKey`, `safeImage` and `defaultBlock`. The plugin's
[Commands and helpers](https://github.com/MaxMB15/Quietmark/tree/main/packages/prosemirror#commands-and-helpers)
says what each does.

```tsx
import { QuietmarkEditor, type QuietmarkEditorRef, toggleTask } from "@quietmark/react";
import { useRef } from "react";

export function Tasks() {
  const editor = useRef<QuietmarkEditorRef>(null);
  const tick = () => {
    const view = editor.current?.view;
    if (view) toggleTask()(view.state, view.dispatch);
  };
  return (
    <>
      <QuietmarkEditor ref={editor} defaultValue="- [ ] milk" />
      <button onClick={tick}>Tick</button>
    </>
  );
}
```

## Marks

A mark is a run of the text the editor keeps whole, such as a mention. The
caret steps over it in one move, an edit that reaches into it takes all of
it, and it moves with the text around it. Markdown inside a mark doesn't
draw. A `Mark` has an `id`, a `kind` the app names, and a `range` as
`{ from, to }`.

`defaultMarks` goes with `defaultValue`, and `marks` with `value`. An app
can control the marks alone and leave the text to the editor, or control
both. `onChange` reports the text and the marks after each edit, so a
controlled editor sets both from it:

```tsx
import { type Mark, QuietmarkEditor, type QuietmarkEditorRef } from "@quietmark/react";
import { useRef, useState } from "react";

export function Composer() {
  const editor = useRef<QuietmarkEditorRef>(null);
  const [text, setText] = useState("");
  const [marks, setMarks] = useState<Mark[]>([]);
  return (
    <>
      <QuietmarkEditor
        ref={editor}
        value={text}
        marks={marks}
        markStyles={{ mention: { background: "#e6e0ff", foreground: "#4a2fc4", radius: 4 } }}
        onChange={(change) => {
          setText(change.text);
          setMarks(change.marks);
        }}
        options="message"
      />
      <button onClick={() => editor.current?.insertMark({ id: "user-17", kind: "mention", text: "@ada" })}>
        @ada
      </button>
    </>
  );
}
```

A `value` that differs from the text replaces the marks too, with `marks`
if the app gives them or with none. Marks from a render that started
before newer typing are dropped, as a stale `value` is.

`markStyles` maps a kind to `{ background, foreground, radius }`. The
colors are CSS colors, and `radius` takes pixels as a number or any CSS
length as a string. A kind left out draws with `.qm-mark` alone, which
uses `--qm-pill`.

The editor leaves out a mark that is empty, reaches past the text or
overlaps one before it. It keeps marks in text order, so `onChange` reports
them sorted by `from`, and the same marks given in another order count as
unchanged. Setting marks calls no event, even when the caret was inside a
new mark and had to move to its nearer edge.

## Directives

A directive is `:::name` around lines, `::name` on a line of its own, or
`:name` in a sentence, each with an optional `[label]` and
`{attributes}`. Register the ones the app draws with `defineDirective` and
pass them in `directives`. Each one draws with React, into an element the
editor keeps in the text where the directive is. With the caret in a
directive its source shows, and the drawing comes back when the caret
leaves.

```tsx
import { defineDirective, QuietmarkEditor } from "@quietmark/react";
import { useState } from "react";

const note = defineDirective({
  name: "note",
  forms: ["container"],
  render: (d) => <aside className="note">{d.content}</aside>,
});

const counter = defineDirective({
  name: "counter",
  forms: ["leaf"],
  press: "widget",
  render: (d, ctx) => <Counter start={Number(d.attributes.pairs.find(([key]) => key === "start")?.[1] ?? 0)} onEdit={ctx.editSource} />,
});

const tag = defineDirective({
  name: "tag",
  forms: ["text"],
  render: (d) => <span className="tag">{d.label?.text ?? d.name}</span>,
});

function Counter({ start, onEdit }: { start: number; onEdit: () => void }) {
  const [count, setCount] = useState(start);
  return (
    <span>
      <button onClick={() => setCount(count + 1)}>Count {count}</button>
      <button onClick={onEdit}>Edit</button>
    </span>
  );
}

export function Notes() {
  return (
    <QuietmarkEditor
      directives={[note, counter, tag]}
      defaultValue={":::note\nRead this first.\n:::\n\n::counter{start=3}\n\nFiled under :tag[travel]."}
    />
  );
}
```

| Field | What it does |
| --- | --- |
| `name` | The name after the colons. A later spec with the same name replaces an earlier one. |
| `forms` | Any of `"container"`, `"leaf"` and `"text"`. A form left out stays source. |
| `render(d, ctx)` | Draws the directive, as React elements. |
| `press` | `"edit-source"`, the default, puts the caret in the directive's source when its drawing is pressed. `"widget"` leaves presses to the drawing's own controls. |
| `estimatedHeight` | The native editor's. The web lays a drawing out at once and doesn't read it. |

`render` gets the directive as `d`, in the shape the plugin's
[What a directive reads](https://github.com/MaxMB15/Quietmark/tree/main/packages/prosemirror#what-a-directive-reads)
lists. `ctx.editSource()` puts the caret in the directive's source, which
a drawing's own edit button can call. `ctx.readonly` is true while
`editable` is false.

A drawing renders through a React portal, so it sits in the app's React
tree and sees the app's context. It mounts when its directive comes into
the text and keeps its state while the directive stays, including while
the caret shows its source. It renders again only when `d` changes or the
editor turns read-only or back, never for typing elsewhere. So a drawing
that shows other app state should read it from context or a store, not
from the closure `render` was made in.

A container's or leaf's drawing is a `div` as wide as the text, and a text
directive's is a `span` in the line.

The [custom rendering guide](https://github.com/MaxMB15/Quietmark/blob/main/guides/custom-rendering.md) has more: Mermaid
diagrams and KaTeX formulas through `renderBlock` and `renderFormula`,
code colors with Prism, and mention pills.

## Accessibility

Give the editor a name with `aria-label` or `aria-labelledby`. A screen
reader hears the note as it looks, with hidden markers left out, headings
at their level and each task's box named by its line. Escape, then Tab,
moves the focus on instead of indenting. No key opens a link until the app
binds one to `followLink`. The plugin's
[Accessibility](https://github.com/MaxMB15/Quietmark/tree/main/packages/prosemirror#accessibility)
section has the rest.

## Styling

Import the stylesheet once:

```ts
import "@quietmark/react/style.css";
```

It is the plugin's stylesheet with the placeholder's rule after it. Every
color and font is a CSS variable on the editor's element, which has the
class `qm-editor`. The plugin's
[Styling](https://github.com/MaxMB15/Quietmark/tree/main/packages/prosemirror#styling)
lists them, along with the classes on each part of the look.
`--qm-placeholder` colors the placeholder, and is `--qm-subtle` unless set.

`className` and `style` go on that same element, so padding and a minimum
height there make the whole box take clicks. Variables set in `style` win
over the stylesheet's, in light and dark mode alike. TypeScript wants a
cast for a custom property:

```tsx
import { QuietmarkEditor } from "@quietmark/react";
import type { CSSProperties } from "react";

const look = { minHeight: 160, padding: 12, "--qm-primary": "#8250df" } as CSSProperties;

export function Styled() {
  return <QuietmarkEditor style={look} defaultValue="A [link](https://example.com)" />;
}
```

Dark colors apply when the system asks for them, or under
`data-theme="dark"` on the editor or any element around it.

## What differs from @quietmark/react-native

These native props have no web version:

- `scrollEnabled`. The page sets the height with CSS. Give the editor a
  `maxHeight` and `overflow: "auto"` in `style` to scroll, or leave the
  height alone to grow with the text.
- `contentInset`. Use `padding` in `style`.
- `theme`. The CSS variables set the colors and fonts, and `font-size` and
  `line-height` in `style` set the sizes.
- `onBlockPress` and `editBlockOnPress`. `renderBlock` draws a block on
  the web, and a press on a drawing puts the caret in its source, unless it
  lands on an `a`, `summary` or `button` inside a drawing the app made.
- `imageBaseUrl` and `allowedImageDirectories`. The browser loads
  pictures, and a relative address resolves against the page. `renderBlock`
  can draw a picture its own way.
- `onContentSizeChange`. The element sizes itself with CSS, and a
  `ResizeObserver` on it gives a page what it needs.
- The other view props, such as `testID`. The editor takes `className`,
  `style`, `id` and the `aria-` labels instead.

Other differences:

- Undo is ProseMirror's history, the same on every browser.
- `onLinkPress` also gets the `MouseEvent`, and can return `false` to leave
  the click to the editor.
- A directive's `estimatedHeight` goes unread. After `setText`, every
  directive draws anew, where the native editor keeps a view whose source
  matches. After a new `value`, a directive outside the part that changed
  keeps its drawing.
- The component works with React 18 too, since it doesn't take `ref` as a
  plain prop.

## License

MIT. See [LICENSE](https://github.com/MaxMB15/Quietmark/blob/main/LICENSE).
