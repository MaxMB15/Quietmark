# @quietmark/tiptap

Quietmark's TipTap extension: live-preview Markdown editing in a TipTap 3
editor.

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

The editor's document is the Markdown and nothing else, one plain line of
text per line of the file. The look is drawn over it, so the text you read
back with `markdownOf` is the text that went in, byte for byte. Enter, Tab
and Backspace continue, indent and end lists, tasks and quotes.

This package is
[`@quietmark/prosemirror`](https://www.npmjs.com/package/@quietmark/prosemirror)
as a TipTap extension. It exports everything the plugin does, and its
stylesheet, so a TipTap app imports from here alone.

## When to pick it

Pick it when your app already runs TipTap, with React, Vue or no
framework, and the Markdown you store should come back exactly as it was
typed while people read it formatted.

Quietmark takes over the whole document, so it doesn't mix with
StarterKit or other nodes and marks. For a React app that doesn't need
TipTap, [`@quietmark/react`](https://www.npmjs.com/package/@quietmark/react)
is a component with nothing to set up.

## Installing

```sh
npm install @quietmark/tiptap @quietmark/core @tiptap/core @tiptap/pm
```

`@quietmark/core` is the WebAssembly the extension runs on. The app loads
it, so it's installed beside the extension, and the two share one copy.

## Loading the core

Load the core once, before you make an editor. With Vite:

```ts
import { init } from "@quietmark/core";
import wasmUrl from "@quietmark/core/quietmark_bg.wasm?url";

await init(wasmUrl);
```

The [`@quietmark/core` README](https://www.npmjs.com/package/@quietmark/core#loading-the-module)
covers other bundlers, Node and webviews that load pages from disk.

## Usage

```ts
import { init } from "@quietmark/core";
import wasmUrl from "@quietmark/core/quietmark_bg.wasm?url";
import { Editor } from "@tiptap/core";
import { markdownContent, markdownOf, Quietmark, QuietmarkKit } from "@quietmark/tiptap";
import "@quietmark/tiptap/style.css";

await init(wasmUrl);

const editor = new Editor({
  element: document.querySelector("#editor"),
  extensions: [...QuietmarkKit, Quietmark.configure({ options: { math: false } })],
  content: markdownContent("# Groceries\n\n- [ ] milk\n"),
  onUpdate: ({ editor }) => save(markdownOf(editor.state.doc)),
});

const markdown = editor.storage.quietmark.markdown();
```

`QuietmarkKit` is the document, line and text nodes, in place of TipTap's
own. `Quietmark` takes the plugin's options. `markdownContent` turns a
text into TipTap content, and `markdownOf(doc)` reads it back from any
document.

Don't add StarterKit or other nodes and marks: the document holds only
lines of text. An extension that rewrites what you type, such as one that
turns `--` into a dash, changes the Markdown.

## React

With `@tiptap/react`, load the core before the first render:

```tsx
// main.tsx
import { init } from "@quietmark/core";
import wasmUrl from "@quietmark/core/quietmark_bg.wasm?url";
import { createRoot } from "react-dom/client";
import { App } from "./App";

await init(wasmUrl);
createRoot(document.getElementById("root")!).render(<App />);
```

```tsx
// Note.tsx
import { markdownContent, markdownOf, Quietmark, QuietmarkKit } from "@quietmark/tiptap";
import { EditorContent, useEditor } from "@tiptap/react";
import "@quietmark/tiptap/style.css";

export function Note({ initial, onChange }: { initial: string; onChange: (text: string) => void }) {
  const editor = useEditor({
    extensions: [...QuietmarkKit, Quietmark],
    content: markdownContent(initial),
    onUpdate: ({ editor }) => onChange(markdownOf(editor.state.doc)),
  });
  return <EditorContent editor={editor} />;
}
```

Vue works the same way with `@tiptap/vue-3`.

## Options, links, directives, marks and styling

The [custom rendering guide](https://github.com/MaxMB15/Quietmark/blob/main/guides/custom-rendering.md) shows drawing Mermaid
diagrams, KaTeX formulas, directives and pills, and coloring code with
Prism. Each example works with `Quietmark.configure`.

The extension is the plugin underneath, so the plugin's README covers the
rest. Where it calls `quietmark(options)`, use
`Quietmark.configure(options)`. Where it calls a command with a
ProseMirror view, pass `editor.view`. Import everything from
`@quietmark/tiptap`.

- [Options](https://www.npmjs.com/package/@quietmark/prosemirror#options)
- [Links](https://www.npmjs.com/package/@quietmark/prosemirror#links)
- [Drawing blocks](https://www.npmjs.com/package/@quietmark/prosemirror#drawing-blocks)
- [Directives](https://www.npmjs.com/package/@quietmark/prosemirror#directives)
- [Marks](https://www.npmjs.com/package/@quietmark/prosemirror#marks), such as a pill for a person
- [What the app hears](https://www.npmjs.com/package/@quietmark/prosemirror#what-the-app-hears)
- [Code colors](https://www.npmjs.com/package/@quietmark/prosemirror#code-colors)
- [Read-only](https://www.npmjs.com/package/@quietmark/prosemirror#read-only): call `editor.setEditable(false)`
- [Accessibility](https://www.npmjs.com/package/@quietmark/prosemirror#accessibility): give the editor a name in `editorProps.attributes`
- [Styling](https://www.npmjs.com/package/@quietmark/prosemirror#styling)

## License

MIT. See [LICENSE](https://github.com/MaxMB15/Quietmark/blob/main/LICENSE).
