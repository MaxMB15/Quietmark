# Quietmark

A live-preview Markdown editor that never rewrites your text. It runs in
React, TipTap and ProseMirror on the web, in SwiftUI and UIKit on iOS, in
Jetpack Compose and Android Views, and in React Native, on one Rust core.

Try it in your browser: <https://maxmb15.github.io/Quietmark/>

![The Quietmark editor beside the Markdown it stores. Markers show only around the caret, ticking a task changes one character, and typing in a table cell changes only that row.](.github/assets/demo.gif)

You edit the Markdown itself. While the caret is away, `**bold**` reads as
bold, `- [ ] milk` as a box beside "milk", and a table as a grid. Move the
caret onto a token and only that token shows its syntax again, so you can
edit it. Every list, task and table is made and removed by typing, and an
edit changes only the characters you typed: filling in a table cell never
pads the rest of the table. If you know Obsidian's live preview, it works
like that, as a library for your own app.

One Rust core decides all of this, and editors on the web, iOS, Android
and React Native draw what it says. On a phone the editor is the
platform's own text view, not a web page in a frame.

## Which package to use

| You're building | Use |
| --- | --- |
| A React web app | [`@quietmark/react`](packages/react) |
| An editor on TipTap, with React, Vue or no framework | [`@quietmark/tiptap`](packages/tiptap) |
| An editor on ProseMirror, or a web app in Vue, Svelte, Angular or plain JavaScript | [`@quietmark/prosemirror`](packages/prosemirror) |
| A React Native or Expo app | [`@quietmark/react-native`](packages/react-native) |
| An iOS app in SwiftUI or UIKit | [Quietmark for iOS](apple), a Swift package |
| An Android app in Jetpack Compose or Views | [Quietmark for Android](android), on Maven Central |
| A view of your own, or tests | [`@quietmark/core`](packages/core) |

- Every web package runs on `@quietmark/core`, the core compiled to
  WebAssembly. Install it beside the package you use. `@quietmark/react`
  loads it for you; with the others, the page loads it once at start.
- An app that already uses TipTap should take `@quietmark/tiptap`. A React
  app without TipTap should take `@quietmark/react`, which has nothing to
  set up.
- `@quietmark/react` and `@quietmark/react-native` take the same props, so
  a note screen can share its code between the web and the phone.
- Desktop apps built with Electron or Tauri use the web packages. A
  webview that loads its page from disk can load the core from
  `@quietmark/core/inline`, which holds the WebAssembly inside a script.

## When to pick it

Pick Quietmark when:

- The Markdown file is what you keep, and a diff should show only what
  someone typed. Editors that import Markdown into rich text write it out
  again in their own style, so lines nobody touched can change.
- Notes should read formatted while people write them, with no second
  preview pane.
- One editor should behave the same in a web app and in iOS, Android or
  React Native apps, with the platform's own text view on phones.
- The app puts its own components in the text, such as a chart block or a
  pill for a person, and the file should keep plain directive syntax.

Look elsewhere when:

- People should never see Markdown at all. A rich-text editor such as
  TipTap or Lexical on its own fits better.
- You want every marker on screen all the time, as in a code editor.
  CodeMirror or Monaco fit better.
- You need collaboration built in. On the web Quietmark is a ProseMirror
  plugin, and its steps go to and from JSON like any other, but it ships
  no collaboration of its own, and the iOS and Android editors have none.
- A React Native app must run in Expo Go. `@quietmark/react-native` has native
  code, so it needs a development build.

| | Quietmark | Rich-text editors that import Markdown | Source editors and split previews |
| --- | --- | --- | --- |
| What you edit | The Markdown | A rich-text copy, turned back into Markdown | The Markdown |
| Text you didn't touch | Stays as it was | Can come back changed | Stays as it was |
| What you read while you write | Formatting, with markers at the caret | Formatting | Markers, or a second copy beside them |
| One editor on the web, iOS and Android | Yes, with native views on phones | Rarely | Rarely |

## Used in

- [MaxHQ](https://github.com/MaxMB15/MaxHQ), a desktop and phone app for
  running coding agents. On the desktop its notes and message box use
  `@quietmark/tiptap`, and on the phone its notes use
  `@quietmark/react-native`.

## What it does

While the selection is off them:

- `**`, `*`, `~~`, `` ` `` and a link's brackets and address hide, and the
  text inside draws bold, italic, struck, as code or as a link. An
  escape's backslash hides. A heading's `#` hides, and a heading's
  underline folds away.
- A list's `-`, `*` or `+` draws as a bullet. An ordered list's numbers
  always show.
- `[ ]` and `[x]` draw as boxes you can tick, and a ticked task's words
  dim.
- A quote draws with a bar beside it, and `> [!NOTE]` and the other
  callouts in their own color.
- A table draws as a grid. The row with the caret shows its pipes.
- A fence's own lines fold away. On the web, the app can color the code.
- A footnote call draws as its number, counted in the order the calls
  come.
- `$x$` in a sentence and `$$` blocks draw as formulas, and a picture on a
  line of its own draws.
- `<kbd>`, `<mark>` and other paired HTML tags style what they hold, `<br>`
  breaks the line, an HTML block such as `<details>` draws whole, and a
  comment dims.
- Mermaid fences, and any fences or `:::` containers the app registers,
  draw whole. A view shows their source until the app draws them its own
  way.
- Directives read as remark-directive reads them, and a name the app
  registers draws in the forms it registers: `:name[label]{attributes}` in
  a sentence, `::name` on a line of its own, and `:::name` around lines.
  For now a leaf or container directive draws only at the top, not in a
  list item or a quote, where remark-directive reads one too.

Keys:

- Enter continues a list, a task or a quote, keeping the bullet, the next
  number and the indent. On an empty item it ends the list with a blank
  line after it, or moves the item out a level.
- Tab nests an item under the one above, and Shift-Tab moves it out,
  taking its own items along.
- Backspace at the start of an item's text takes its box, then its bullet
  or number, then a quote's `>`.

A message box can turn the folding, bullets, boxes, pictures and HTML
off, so every line stays where it is and only markers hide.

### Drawing parts your own way

An app can draw a fence as a diagram, formulas with KaTeX, a directive
such as `:::note` as one of its components, a mention as a pill, and code
in its highlighter's colors. The file stays plain Markdown. The
[custom rendering guide](guides/custom-rendering.md) shows each, with
examples for Mermaid, KaTeX, Prism and React components, and what the
native editors offer.

## Quick start

### React

```sh
npm install @quietmark/react @quietmark/core
```

```tsx
import { QuietmarkEditor } from "@quietmark/react";
import "@quietmark/react/style.css";

export function Note({ initial, onChange }: { initial: string; onChange: (text: string) => void }) {
  return <QuietmarkEditor defaultValue={initial} onChangeText={onChange} />;
}
```

The component loads the core the first time it mounts, in Vite 8,
Next.js and other bundlers that copy a module named by
`new URL(..., import.meta.url)`. Under Vite 6 or 7's dev server, pass it
the module's URL with
`import wasm from "@quietmark/core/quietmark_bg.wasm?url"` and
`<QuietmarkEditor wasm={wasm} />`. The
[`@quietmark/react` README](packages/react/README.md) covers that, props,
the ref, marks, directives, server rendering and styling.

### TipTap

```sh
npm install @quietmark/tiptap @quietmark/core @tiptap/core @tiptap/pm
```

```ts
import { init } from "@quietmark/core";
import wasmUrl from "@quietmark/core/quietmark_bg.wasm?url";
import { Editor } from "@tiptap/core";
import { markdownContent, markdownOf, Quietmark, QuietmarkKit } from "@quietmark/tiptap";
import "@quietmark/tiptap/style.css";

await init(wasmUrl);

const editor = new Editor({
  element: document.querySelector("#editor"),
  extensions: [...QuietmarkKit, Quietmark],
  content: markdownContent("- [ ] milk\n"),
});

const markdown = markdownOf(editor.state.doc);
```

The [`@quietmark/tiptap` README](packages/tiptap/README.md) has the same
with `@tiptap/react`.

### ProseMirror

```sh
npm install @quietmark/prosemirror @quietmark/core prosemirror-model prosemirror-state prosemirror-transform prosemirror-view
```

```ts
import { init } from "@quietmark/core";
import wasmUrl from "@quietmark/core/quietmark_bg.wasm?url";
import { docOf, quietmark, schema, textOf } from "@quietmark/prosemirror";
import "@quietmark/prosemirror/style.css";
import { EditorState } from "prosemirror-state";
import { EditorView } from "prosemirror-view";

await init(wasmUrl);

const view = new EditorView(document.querySelector("#editor"), {
  state: EditorState.create({ schema, doc: docOf("- [ ] milk\n"), plugins: [quietmark()] }),
});

const markdown = textOf(view.state.doc);
```

The TipTap and ProseMirror samples load the core with Vite's `?url`
import. The [`@quietmark/prosemirror` README](packages/prosemirror/README.md)
covers undo, options, links, drawing blocks, directives, pills, read-only
editors and styling, and the [`@quietmark/core` README](packages/core/README.md)
the other ways to load the core.

### React Native and Expo

```sh
npx expo install @quietmark/react-native
npx expo run:ios        # or: npx expo run:android
```

```tsx
import { QuietmarkEditor } from "@quietmark/react-native";

export function Note({ initial, onChange }: { initial: string; onChange: (text: string) => void }) {
  return <QuietmarkEditor style={{ flex: 1 }} defaultValue={initial} onChangeText={onChange} />;
}
```

Expo Go can't load native code, so the app needs a development build. A
bare React Native app works too, once it sets up Expo Modules. The
[`@quietmark/react-native` README](packages/react-native/README.md#bare-react-native)
has the steps.

### iOS

In Xcode, choose File > Add Package Dependencies and enter
`https://github.com/MaxMB15/Quietmark`. Or in `Package.swift`:

```swift
.package(url: "https://github.com/MaxMB15/Quietmark", from: "0.3.0"),
```

```swift
import Quietmark
import SwiftUI

struct NoteView: View {
    @Binding var text: String

    var body: some View {
        QuietmarkEditor(text: $text)
    }
}
```

The core comes prebuilt, so the app needs no Rust. UIKit apps use
`QuietmarkTextView`. See [apple/README.md](apple/README.md).

### Android

```kotlin
dependencies {
    implementation("io.github.maxmb15:quietmark-android:0.3.1")
    implementation("io.github.maxmb15:quietmark-compose:0.3.1") // for Jetpack Compose
}
```

```kotlin
@Composable
fun Note(text: String, onTextChange: (String) -> Unit) {
    QuietmarkEditor(value = text, onValueChange = onTextChange, modifier = Modifier.fillMaxSize())
}
```

The libraries come from Maven Central with the core built for each ABI.
View-based apps use `QuietmarkEditText`. See
[android/README.md](android/README.md).

## How it's built

The rules live in one Rust core, so every platform behaves the same:

- `crates/quietmark` reads the text with
  [markdown-rs](https://github.com/wooorm/markdown-rs) and says how it
  looks: which spans are styled, which markers hide while the selection is
  off them, and what draws in their place. It also says what Enter, Tab and
  Backspace do in lists, tasks and quotes. Its `Document` reads the text
  block by block, so a keystroke reads again only the blocks it touched.
  It counts in UTF-8 bytes, and `Utf16Map` converts for views that count
  in UTF-16.
- `crates/quietmark-wasm` binds the core for the web with wasm-bindgen.
  `packages/core` ships what it builds, with TypeScript types.
- `crates/quietmark-ffi` binds the core for Swift and Kotlin with UniFFI.
  `apple/` and `android/` build it into a framework and into libraries
  for each Android ABI.
- Both bindings count offsets in UTF-16, as web pages, UIKit and Android
  do, so no view converts.
- The views draw the core's look: `packages/prosemirror` with
  ProseMirror decorations, `apple/` in a `UITextView`, and `android/` in
  an `EditText`. `packages/tiptap` and `packages/react` wrap the
  ProseMirror plugin, `packages/react-native` wraps the iOS and Android
  views, and SwiftUI and Compose wrappers sit beside the native views.
- `corpus/` holds the behavior as plain Markdown cases: a text with a
  caret, keys to press, and what the text and the view should be after.
  The Rust tests, the core and ProseMirror packages, and the iOS and
  Android tests run every case.
  See [corpus/README.md](corpus/README.md).
- `vendor/markdown` is the Markdown parser with three fixes. See
  [vendor/README.md](vendor/README.md). That's why the crate isn't on
  crates.io: a copy from there would build with the parser as published.

## Building and testing

### Rust

```sh
cargo test --workspace
cargo clippy --workspace --all-targets -- -D warnings
cargo fmt --all --check
```

Set `QUIETMARK_CASE` to part of a case's name to run only the corpus cases
that match it. The iOS and Android tests read it too.

### Web

The web packages need Node 20 or later, pnpm, the `wasm32-unknown-unknown`
Rust target, and wasm-bindgen's command-line tool at the version the crate
pins:

```sh
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --version 0.2.130 --locked
cargo install wasm-opt --version 0.133.0 --locked  # optional; shrinks the module
```

Then, from the repository root:

```sh
pnpm install
pnpm build        # the WebAssembly core, then both packages
pnpm test
pnpm typecheck
```

`pnpm build:wasm` builds only the WebAssembly core. The example page in
`examples/web` runs on what `pnpm build` made. It is also the demo that
GitHub Pages serves:

```sh
pnpm --filter quietmark-example-web dev
```

`pnpm --filter quietmark-example-web pages` builds the page as Pages
serves it, under `/Quietmark/`, and checks it in Chromium and WebKit:
the tour, a note of your own kept across a reload, opening, downloading
and copying a note, a browser that keeps nothing, and that the page asks
no other site for anything. It needs Playwright's Chromium and WebKit.

`pnpm --filter quietmark-example-web bench` opens a 100 KB note with 200
directives in a headless browser, times typing in it, and prints a table
in milliseconds. It needs Playwright's Chromium.

`pnpm --filter quietmark-example-web clip` records the page in a headless
browser and writes `.github/assets/demo.gif`, the clip at the top of this README.
It needs Playwright's Chromium and ffmpeg.

### iOS

On a Mac with Xcode, after the Rust setup in
[apple/README.md](apple/README.md#building-the-core):

```sh
apple/build.sh --debug
swift test
xcodebuild build -scheme Quietmark -destination 'generic/platform=iOS Simulator' -quiet
```

The Swift package's `Package.swift` is at the root, so these run from
there. It uses the core `apple/build.sh` made when there is one, and the
release's otherwise. `swift test` runs on macOS, which leaves out the
UIKit and SwiftUI views, so the `xcodebuild` line builds them for iOS.

### Android

With JDK 21, the Android SDK with an NDK, and the Rust setup in
[android/README.md](android/README.md#building-the-core):

```sh
android/build.sh --debug
cd android
./gradlew testDebugUnitTest assembleRelease
```

That runs the view's tests and the Compose wrapper's, and builds both
AARs. `./gradlew publishToMavenLocal` puts them in `~/.m2` as Maven
Central would get them.

### Expo

With the Rust setup for iOS and Android above, `pnpm vendor` builds the
cores it doesn't find and copies them into the package. Then run the
example app:

```sh
cd packages/react-native/example
pnpm install
pnpm vendor
pnpm ios          # or: pnpm android
pnpm typecheck
```

## Changing the behavior

New behavior starts as a corpus case. Write the case in `corpus/`, watch
it fail in `cargo test`, then change the core until it passes. The web
packages and the iOS and Android tests then run the same case against
what they draw. The [corpus README](corpus/README.md) says how a case is written.

## Releasing

See [RELEASING.md](RELEASING.md).

## Older package names

Up to 0.2.0 the npm packages had other names. Those versions still
install, but the old names get no new releases.

| Up to 0.2.0 | From 0.3.0 |
| --- | --- |
| `quietmark` | `@quietmark/core` |
| `quietmark-prosemirror` | `@quietmark/prosemirror` |
| `quietmark-prosemirror/tiptap` | `@quietmark/tiptap` |
| `expo-quietmark` | `@quietmark/react-native` |

To move, change the names in `package.json` and in imports. Install
`@quietmark/core` beside the web package you use, since the packages now
share it as a peer rather than each bringing their own.

## License

MIT. See [LICENSE](LICENSE).
