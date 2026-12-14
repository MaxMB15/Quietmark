# @quietmark/core

The Quietmark core, compiled to WebAssembly, with TypeScript types.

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

This package reads Markdown and says how it looks: which spans are bold or
code, which lines are headings, quotes or code, and which markers hide
while the selection is off them. It also says what Enter, Tab and
Backspace do in lists, tasks and quotes. It draws nothing itself.

Every Quietmark web package runs on it. Install it beside the one you use.
`@quietmark/react` loads it by itself; with the others, the page loads it
once when it starts. On its own it's for building a
view of your own, testing one, or reading Markdown the way the editor
does, in Node or a browser.

## Installing

```sh
npm install @quietmark/core
```

## Loading the module

The core is a WebAssembly module, `quietmark_bg.wasm`, which ships in the
package. Load it once before anything else. Until then, every function that
needs it throws `quietmark: call init() or initSync() before using it`.

`init()` with no argument fetches the module from beside the package's
script. That works when the page serves the package's files where they are.
A bundler that moves files needs the module's URL passed in. With Vite:

```ts
import { init } from "@quietmark/core";
import wasmUrl from "@quietmark/core/quietmark_bg.wasm?url";

await init(wasmUrl);
```

`init` takes a URL, a `Request`, a `Response`, bytes or a compiled
`WebAssembly.Module`, or a promise of any of them. A second call returns
the same promise. If a load fails, `init` can be called again.

`initSync` takes bytes or a compiled module and loads it at once. In Node:

```ts
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { initSync } from "@quietmark/core";

initSync(readFileSync(fileURLToPath(import.meta.resolve("@quietmark/core/quietmark_bg.wasm"))));
```

The package's types use `BufferSource`, `RequestInfo` and `WebAssembly`
from TypeScript's `dom` library. A Node project whose `tsconfig.json` sets
`lib` needs `"dom"` in it, or `skipLibCheck`.

A webview that loads its page from disk may not be able to fetch a file
beside the script. `@quietmark/core/inline` holds the module inside a script, as
base64, which makes it a third larger than the file. Nothing loads it
unless you import it.

```ts
import { initInline } from "@quietmark/core/inline";

initInline();
```

`isReady()` says whether the module has loaded.

## Offsets

Every offset counts UTF-16 code units, as a JavaScript string does, so
`text.slice(range.from, range.to)` is the text a range covers. A `Range`
runs from `from` up to but not including `to`. Lines count from 0.

The core counts UTF-8 bytes and converts at the module's edge. A lone
surrogate can't be written in UTF-8, so a string holding one reaches the
core with U+FFFD in its place. Text typed into a page never holds one.

## Reading a text

`look(text, options?)` returns how the whole text looks, for a view that
keeps no document. Only which markers show depends on the selection, so a
view reads the look once per change and asks `shows` as the selection
moves.

```ts
import { look, shows } from "@quietmark/core";

const text = "Buy **milk**";
const caret = { from: 0, to: 0 };
const hidden = look(text).markers.filter((marker) => !shows(marker, caret));
// The two `**`, at 4..6 and 10..12.
```

A `Look` has these fields:

| Field | What it holds |
| --- | --- |
| `spans` | Inline styles: `strong`, `emphasis`, `strike`, `code`, `link`, `done` for a ticked task's words, `comment` for an HTML comment, and `tag` for what a paired HTML tag such as `<kbd>` holds, with the tag's name in `tag`. Spans can nest. |
| `lines` | The lines that have a block style: a heading's level, how many quotes deep, a line of code, a rule, a ticked task, a callout's kind, a table. |
| `markers` | Syntax that hides while the selection is off its `reveal` range. `glyph` is what draws in its place, and `fold` is a line that folds away while it hides. A marker with no `reveal` always shows, as an ordered list's number does. |
| `fences` | The first and last line of each fence. |
| `code` | The code of each top-level fence that names a language, and the language, for syntax colors. |
| `tables` | Each table's rows, cells, column alignment and delimiter row. |
| `links` | Each link, with its address in `url`, or the id of the definition it uses in `ref`. |
| `defines` | The link and footnote definitions in the text. |

A glyph is one of:

| `kind` | Draws | Fields |
| --- | --- | --- |
| `bullet` | a list's `-`, `*` or `+` as a bullet | |
| `taskBox` | `[ ]` or `[x]` as a box | `checked` |
| `rule` | a thematic break as a line | |
| `cellBorder` | a table's `\|` as a border | |
| `lineBreak` | `<br>` as a line break | |
| `footnote` | a footnote call as its number | `id`, `number` |
| `formula` | `$x$` in a sentence | `source` |
| `block` | a block whole, on its own lines | `block`, a `DrawnBlock` |

A `DrawnBlock` has its `source`, its `first` and `last` lines, and `caret`,
where the caret goes to edit it. Its `kind` is `math` for a `$$` block,
`image` with `url` and `alt`, `callout` with `callout`, the kind in lower
case, `html` for an HTML block, `fence` with `info`, or `directive` with
`name` and `attributes`.

`shows(marker, selection)` says whether a marker shows, and
`touches(range, selection)` whether a selection touches a range. Both ends
count, so a caret just before or just past a span shows its markers.

`view(text, selection, options?)` returns the text as it reads, the way the
corpus writes it: hidden markers gone, glyphs drawn as characters, and the
selection drawn with `‸`, which is exported as `CARET`.

```ts
import { view } from "@quietmark/core";

view("Buy **milk**", { from: 0, to: 0 }); // "‸Buy milk"
view("Buy **milk**", { from: 6, to: 6 }); // "Buy **‸milk**"
```

## Keys

`key(text, selection, pressed)` says what a key does where Markdown gives
it a meaning, such as Enter in a list. `pressed` is `"Enter"`, `"Tab"`,
`"ShiftTab"` or `"Backspace"`. Where the key means nothing in Markdown,
`key` returns `undefined` and the view does what it always does.

An `Edit` holds `changes` and `selection`. The changes don't overlap and
come in text order. Each one is a range in the text before the edit and the
string that replaces it. `selection` is where the selection goes in the
text after the edit. `applyEdit(text, edit)` applies one to a string.

```ts
import { applyEdit, key } from "@quietmark/core";

const text = "- [ ] milk";
const edit = key(text, { from: 10, to: 10 }, "Enter");
if (edit) {
  const after = applyEdit(text, edit); // "- [ ] milk\n- [ ] "
  const caret = edit.selection; // { from: 17, to: 17 }
}
```

`toggleTask(text, at)` ticks or clears the box on the line holding `at`.
It returns `undefined` when that line holds no task.

An edit changes only the characters it names. Ticking a task changes the
one character inside its box.

## Document

An editor keeps a `Document`. It reads the text block by block, so a change
reads again only the blocks it touched, and it says which blocks those
were.

```ts
import { Document } from "@quietmark/core";

const doc = new Document("# Groceries\n\n- [ ] milk\n");
const blocks = doc.blocks();

const changed = doc.replace({ from: 24, to: 24 }, "- [ ] eggs\n");
// Blocks from changed.at up to changed.at + changed.removed are gone.
// doc.blocks(changed.at, changed.at + changed.added) stand in their place.
blocks.splice(changed.at, changed.removed, ...doc.blocks(changed.at, changed.at + changed.added));
// The blocks in changed.reread kept their text but read differently.
for (const index of changed.reread) {
  const block = doc.block(index);
  if (block) blocks[index] = block;
}

doc.free();
```

| Member | What it does |
| --- | --- |
| `new Document(text, options?, marks?)` | Reads `text`. The options default to the note preset. `marks`, if given, are taken as `setMarks` takes them, but the text reads once. |
| `text` | The text. |
| `options` | The options, every field filled in. |
| `blockCount` | How many blocks there are. |
| `blocks(start?, end?)` | The blocks from `start` up to `end`, clamped, or all of them. Each call builds new objects, so fetch only the ones a change names. |
| `block(index)` | One block, or `undefined` past the last. |
| `look()` | The whole text's look, with offsets and lines from the text's start. |
| `setText(text)` | Replaces the text. Returns a `Changed`. |
| `setOptions(options)` | Changes what the look draws. Returns a `Changed`. |
| `replace(range, insert)` | Replaces `range` with `insert`. A range past the end changes nothing. Returns a `Changed`. |
| `apply(edit)` | Applies an edit, such as one `key` returned. Throws if its changes overlap or run backward. Returns a `Changed`. |
| `key(selection, pressed)` | What a key does in the document's text. It returns the edit and doesn't apply it. |
| `toggleTask(at)` | The edit that ticks or clears a task. It doesn't apply it. |
| `free()` | Releases the document's memory in the module. |

A `BlockLook` has `range`, where the block is in the whole text, `line`,
its first line, and `look`, which counts from the block's own start:
offsets from `range.from` and lines from `line`.

A `Changed` names blocks by index. The blocks from `at` up to
`at + removed` before the change are gone, and the ones from `at` up to
`at + added` after it stand in their place. `reread` lists blocks that kept
their text but read differently, because a link definition or a footnote's
number moved, or, from `setMarks`, a mark on them came or went, even one
that reads as the text did. The blocks after the change read as they did,
but a kept copy's `range` and `line` are from before it, so they move by
what the change added or removed.

A document holds memory inside the module. `free()` releases it at once.
Without it, the garbage collector releases it some time after the document
is dropped.

## Options

| Field | What it draws while the selection is off it |
| --- | --- |
| `foldLines` | A fence's own lines, a heading's underline and a table's delimiter row fold away. |
| `bullets` | A list's `-`, `*` or `+` draws as a bullet. |
| `tasks` | `[ ]` and `[x]` draw as boxes. |
| `math` | `$x$` in a sentence and `$$` blocks draw as formulas. |
| `images` | A picture on a line of its own draws. |
| `html` | A paired tag such as `<kbd>` styles what it holds, `<br>` breaks the line, a block such as `<details>` draws whole, and a comment dims. |
| `blocks` | Fences and `:::` containers that match a rule draw whole. `{ fence: "mermaid" }` matches a fence whose info string starts with those words, and `{ directive: "cloze" }` matches a `:::cloze` container. |
| `maxBlock` | Nothing past it: a block longer than this many characters stays plain, all but a fence it starts with, which reads from its lines. A block reads again on every change in it, so this keeps typing quick in a very long one. Both presets set 50,000. |

`noteOptions()` turns everything on. `messageOptions()` is for a message
box, where every line stays where it is and markers only hide: folding,
bullets, tasks, images and HTML are off, and math stays on. Both register
`{ fence: "mermaid" }`. Both call into the module, so they need it loaded.

A function that takes options takes any part of them. A field left out
takes the note preset's value, not the value it had before, so
`{ math: false }` is a note without formulas. To start from the message
preset, spread it:

```ts
import { Document, messageOptions } from "@quietmark/core";

const doc = new Document("Hello", { ...messageOptions(), math: false });
```

## Types

The package exports a type for everything it hands back: `Range`, `Look`,
`Span`, `SpanStyle`, `LineLook`, `CodeLine`, `Marker`, `Glyph`,
`DrawnBlock`, `Fence`, `FenceCode`, `Table`, `Row`, `Align`, `Link`,
`Definitions`, `LinkDefinition`, `NoteDefinition`, `BlockLook`, `Changed`,
`Change`, `Edit`, `Key`, `BlockRule`, `Options` and `InitInput`.

## Testing a view

The repository's
[`corpus/`](https://github.com/MaxMB15/Quietmark/tree/main/corpus) holds
Quietmark's behavior as Markdown cases. `view` writes a text the way a
case's `view` step does, so a view's tests can run the same cases. The
[corpus README](https://github.com/MaxMB15/Quietmark/blob/main/corpus/README.md)
says how a case is written.

## License

MIT. See [LICENSE](https://github.com/MaxMB15/Quietmark/blob/main/LICENSE).
