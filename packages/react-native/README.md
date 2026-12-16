# @quietmark/react-native

Quietmark for React Native: a native live-preview Markdown editor for iOS
and Android, in Expo apps and bare React Native apps.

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

`QuietmarkEditor` is the platform's own text view, a `UITextView` on iOS
and an `EditText` on Android, not a web page in a frame. Its text is
always the Markdown that was typed, byte for byte. Syntax hides while the
caret is away from it and shows again when the caret reaches it, and
tables, formulas and pictures draw as they will read.

On iOS it wraps the Swift editor in
[`apple/`](https://github.com/MaxMB15/Quietmark/tree/main/apple), and on
Android the Kotlin editor in
[`android/`](https://github.com/MaxMB15/Quietmark/tree/main/android). The
props, events and ref methods below are the same on both.
[Platform differences](#platform-differences) lists where the two behave
differently.

## When to pick it

Pick it when a React Native app stores Markdown and people should read it
formatted while they write, in the platform's own text view, so
selection, autocorrect and every keyboard work as in any other text
field. The text the app gets back is the text that was typed. A web app
can run the same editor with
[`@quietmark/react`](https://www.npmjs.com/package/@quietmark/react),
which takes the same props.

Look elsewhere when the app must run in Expo Go, since this package has
native code, or when people should never see Markdown, where a rich-text
editor fits better.

## Requirements

- An Expo app with a development build, or a bare React Native app with
  Expo Modules set up (see [Bare React Native](#bare-react-native)). Expo
  Go can't load the native code.
- React 19, since the component takes `ref` as a prop. The example app
  uses Expo SDK 58 and React Native 0.88.
- iOS 16.4 or later, or Android 7.0 (API 24) or later. On Android the
  package carries the core for arm64-v8a, armeabi-v7a and x86_64. There's
  no 32-bit x86 build, so use an x86_64 emulator image.

## Installing

```sh
npx expo install @quietmark/react-native
```

Then make a development build, which compiles the native code into the
app:

```sh
npx expo run:ios
npx expo run:android
```

The package carries the native core already built for both platforms, so
the app that installs it needs no Rust.

### Bare React Native

The package is an Expo module, so a bare React Native app sets up Expo
Modules once. It doesn't need Expo Go, EAS or prebuild. Checked on
2026-12-05 with React Native 0.88.1, `install-expo-modules` 0.18.3 and
Expo SDK 58, in release builds on an iOS Simulator and an Android
emulator.

1. Use a React Native version the current Expo SDK supports. Expo SDK 58
   goes with React Native 0.88.
2. In the app folder, run `npx install-expo-modules@latest`. It adds the
   `expo` package and sets up Babel, Metro, CocoaPods, Gradle and the
   native entry files.
3. Check the iOS entry files. On React Native 0.88 the tool can leave
   `AppDelegate.swift` and `SceneDelegate.swift` as they were, and the
   build then fails with "overriding declaration requires an 'override'
   keyword". They should read:

   ```swift
   // AppDelegate.swift
   internal import Expo
   import React
   import ReactAppDependencyProvider
   import UIKit

   @main
   class AppDelegate: ExpoAppDelegate, ExpoReactNativeFactoryProvider {
     var window: UIWindow?
     var reactNativeDelegate: ExpoReactNativeFactoryDelegate?
     var reactNativeFactory: RCTReactNativeFactory?

     // The name your index.js registers. Expo apps use "main".
     var reactNativeFactoryModuleName: String { "YourAppName" }

     override func application(
       _ application: UIApplication,
       didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
     ) -> Bool {
       let delegate = ReactNativeDelegate()
       let factory = ExpoReactNativeFactory(delegate: delegate)
       delegate.dependencyProvider = RCTAppDependencyProvider()
       reactNativeDelegate = delegate
       reactNativeFactory = factory
       return super.application(application, didFinishLaunchingWithOptions: launchOptions)
     }
   }

   class ReactNativeDelegate: ExpoReactNativeFactoryDelegate {
     override func sourceURL(for bridge: RCTBridge) -> URL? {
       bridge.bundleURL ?? bundleURL()
     }

     override func bundleURL() -> URL? {
   #if DEBUG
       RCTBundleURLProvider.sharedSettings().jsBundleURL(forBundleRoot: "index")
   #else
       Bundle.main.url(forResource: "main", withExtension: "jsbundle")
   #endif
     }
   }
   ```

   ```swift
   // SceneDelegate.swift
   internal import Expo

   class SceneDelegate: ExpoAppSceneDelegate {
   }
   ```

4. Check where the build finds the Expo CLI: `cliFile` in the `react { }`
   block of `android/app/build.gradle`, and `CLI_PATH` in the Xcode build
   phase "Bundle React Native code and images". Resolve it from the `expo`
   package:

   ```js
   require.resolve("@expo/cli", { paths: [require.resolve("expo/package.json")] })
   ```

   npm can put `@expo/cli` inside `node_modules/expo/node_modules`, where a
   plain `require.resolve("@expo/cli")` doesn't find it. The Android release
   build then stops at `createBundleReleaseJsAndAssets`.
5. Run `npm install @quietmark/react-native`.
6. On iOS, keep the deployment target at 16.4 or later (the tool sets it)
   and run `pod install` in `ios`.

After that, `QuietmarkEditor` works as it does in an Expo app. Steps 3
and 4 work around `install-expo-modules`, not Quietmark, and may not be
needed with a later release of it.

### Working on the package

To work on the package itself, link the folder into an app instead and run
`pnpm vendor` in it, once and again after every change to the Rust core or
the Swift or Kotlin sources. The native builds read from `ios/Vendor` and
`android/Vendor`, which that command fills and git ignores.
`pnpm vendor --ios` or `pnpm vendor --android` fills only one. Building
both cores needs a Mac with Xcode and the Rust toolchain that
[apple/README.md](https://github.com/MaxMB15/Quietmark/blob/main/apple/README.md#building-the-core) lists, plus the
Android SDK, an NDK and the Rust targets that
[android/README.md](https://github.com/MaxMB15/Quietmark/blob/main/android/README.md#building-the-core) lists. The
iOS core builds only on a Mac, so elsewhere `pnpm vendor` fills
`android/Vendor` alone.

The example app in `example/` is set up this way:

```sh
cd packages/react-native/example
pnpm install
pnpm vendor
pnpm ios        # or: pnpm android
```

To try a packed copy the way npm would install it, run `pnpm pack` in
`packages/react-native`, which builds the cores first, and install the
`.tgz` it writes into an app with `npm install path/to/quietmark-react-native-<version>.tgz`.

## Usage

A note editor that keeps its own text, and a message box the app controls:

```tsx
import { QuietmarkEditor, type QuietmarkEditorRef } from "@quietmark/react-native";
import { useRef, useState } from "react";
import { Button, View } from "react-native";

export function Note({ initial, onChange }: { initial: string; onChange: (text: string) => void }) {
  const editor = useRef<QuietmarkEditorRef>(null);
  return (
    <View style={{ flex: 1 }}>
      <QuietmarkEditor
        ref={editor}
        style={{ flex: 1 }}
        defaultValue={initial}
        placeholder="Write something"
        contentInset={{ top: 8, left: 16, bottom: 24, right: 16 }}
        onChangeText={onChange}
      />
      <Button title="Bold" onPress={() => editor.current?.insertText("**bold**")} />
    </View>
  );
}

export function MessageBox({ onSend }: { onSend: (text: string) => void }) {
  const [message, setMessage] = useState("");
  const send = () => {
    onSend(message);
    setMessage("");
  };
  return (
    <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 8 }}>
      <QuietmarkEditor
        style={{ flex: 1, minHeight: 38 }}
        value={message}
        onChangeText={setMessage}
        options="message"
        theme={{ baseFontSize: 16 }}
        scrollEnabled={false}
        placeholder="Message"
        contentInset={{ top: 8, left: 12, bottom: 8, right: 12 }}
      />
      <Button title="Send" onPress={send} />
    </View>
  );
}
```

Every offset, in a selection, a pressed block or `setSelection`, counts
UTF-16 code units, as a JavaScript string does. `text.slice(start, end)`
gives the selected text.

## Props

The editor also takes the usual view props, such as `style`. On iOS,
VoiceOver reads its `accessibilityLabel` and `accessibilityHint` on the
text itself, and [apple/README.md](https://github.com/MaxMB15/Quietmark/blob/main/apple/README.md#accessibility)
says what else it reads and does.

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
| `autoFocus` | `boolean` | `false` | Focuses the editor once it's on screen. |
| `scrollEnabled` | `boolean` | `true` | Without scrolling, the editor grows to fit its text, as a message box does. |
| `contentInset` | `{ top, left, bottom, right }` | | Space around the text, inside the scrolling area. Text starts at its edge, so a title with the same padding lines up with it. |
| `theme` | `QuietmarkTheme` | | Colors and sizes. See below. |
| `editBlockOnPress` | `boolean` | `true` | Whether pressing a card puts the caret in it to edit its source. |
| `imageBaseUrl` | `string` | | Where relative image addresses resolve from. |
| `allowedImageDirectories` | `string[]` | | Folders images may load from as files, as paths or `file://` addresses. Only https images load otherwise. A picture refused before loads once its folder is allowed. |
| `directives` | `DirectiveSpec[]` | | Directives the app draws with its own views. See [Directives](#directives). |

A controlled editor takes `value` and sets it from `onChangeText`. If the
app keeps the old value, the editor goes back to it, so the app can turn a
change down. A value that arrives after newer typing is dropped, so a slow
render doesn't undo keystrokes.

### Options

`"note"` draws everything. `"message"` keeps every line where it is and
only hides markers: folding, bullets, tasks, images and HTML are off, and
math stays on. An object starts from its `preset`, `"note"` by default, and
changes the fields it names:

```tsx
<QuietmarkEditor
  options={{ preset: "note", foldLines: false, blocks: [{ fence: "mermaid" }, { directive: "cloze" }] }}
/>
```

| Field | What it draws while the caret is off it |
| --- | --- |
| `foldLines` | A fence's own lines, a heading's underline and a table's delimiter row fold away. |
| `bullets` | A list's `-`, `*` or `+` draws as a bullet. |
| `tasks` | `[ ]` and `[x]` draw as boxes, which a tap ticks. |
| `math` | `$x$` in a sentence and `$$` blocks draw as formulas. |
| `images` | A picture on a line of its own draws. |
| `html` | Raw HTML blocks draw as cards. |
| `blocks` | Fences and `:::` containers that match a rule draw as cards and report presses. A list given here replaces the preset's, which is `[{ fence: "mermaid" }]`. |

### Theme

Anything left out keeps its default, and the defaults follow light and
dark mode. A plain color stays the same in both. For one that changes, pass
a `PlatformColor`, or a `DynamicColorIOS` on iOS. On Android a
`PlatformColor` names a resource or a theme attribute, such as
`PlatformColor("?attr/colorAccent")`, and the editor resolves it again when
the mode changes. Another way, on either platform, is to pass a different
theme when `useColorScheme()` changes.

```tsx
<QuietmarkEditor theme={{ baseFontSize: 16, accent: "#5b3fd9", calloutTints: { tip: "#1d8a52" } }} />
```

`baseFontSize` is 17 by default, before the system's text size setting
scales it, and `lineHeightMultiple` is 1.3. The colors are `text`, `syntax`
for markers that show and list numbers, `secondaryText`, `placeholder`,
`link`, `accent` for ticked boxes and untinted callouts, `codeBackground`,
`inlineCodeBackground`, `quoteBar`, `rule`, `tableGrid`,
`tableHeaderBackground`, `cardBackground`, `cardBorder` and `highlight` for
`<mark>`. `calloutTints` maps a callout's kind to its tint, as in
`{ note: "#2f6fde" }`.

## Events

| Event | Argument | Fires when |
| --- | --- | --- |
| `onChange` | `{ text, marks }` | the text changed, with the marks after it |
| `onChangeText` | `text: string` | the text changed |
| `onSelectionChange` | `{ start, end }` | the selection moved |
| `onBlockPress` | `PressedBlock` | a card was pressed |
| `onLinkPress` | `{ url }` | a link was pressed |
| `onFocus` | | the editor took focus |
| `onBlur` | | the editor gave up focus |
| `onContentSizeChange` | `{ width, height }` | the text's size changed |

An edit calls `onChange`, then `onChangeText`, then `onSelectionChange` if
it moved the selection. Typing, `setText`, `insertText`, `insertMark`,
undo and redo are edits. Setting `value`, `marks` or `setMarks` isn't. A
new `value` calls only `onSelectionChange`, and only if it moved the caret,
as clearing a message box does.

Without `onLinkPress`, web and mail links open in the system. With it, the
app decides what a link does.

A `PressedBlock` has the block's `source`, its `range` as
`{ start, end }`, its `first` and `last` lines counted from 0, and `caret`,
where the caret goes to edit it. Its `kind` says what it is and brings
fields of its own:

| `kind` | Markdown | Extra fields |
| --- | --- | --- |
| `"math"` | a `$$` block | |
| `"image"` | `![alt](url)` on a line of its own | `url`, `alt` |
| `"callout"` | `> [!NOTE]` and the other alerts | `callout` |
| `"html"` | an HTML block such as `<details>` | |
| `"fence"` | a fence that matches a `{ fence }` rule | `info` |
| `"directive"` | a `:::name` container that matches a `{ directive }` rule | `name`, `attributes` |

A directive the app draws with its own view doesn't report `onBlockPress`.

Only a block at the top level draws as a card. One inside a list or a
quote stays as text.

The [custom rendering guide](https://github.com/MaxMB15/Quietmark/blob/main/guides/custom-rendering.md) compares what each
platform lets you draw, and shows taking a card's press to open it your
own way.

## Ref methods

Each method returns a promise that settles once the editor has done it.

| Method | What it does |
| --- | --- |
| `focus()` | Focuses the editor. |
| `blur()` | Drops focus. |
| `getText()` | Resolves to the text as it is now. |
| `setText(text)` | Replaces the text and clears undo. `onChangeText` reports it. |
| `insertText(text)` | Inserts at the selection the way typing does, so it undoes. |
| `setSelection(start, end?)` | Selects from `start` to `end`, or puts the caret at `start`. |
| `insertMark({ id, kind, text })` | Puts `text` in place of the selection as one mark, with the caret after it, as one undo step. |
| `setMarks(marks)` | Replaces the marks and keeps the text and undo. Calls no event. |

## Marks

A mark is a run of the text the editor keeps whole, such as a mention or a
file the app put there. The caret steps over it in one move, an edit that
reaches into it takes all of it, and it moves with the text around it. Markdown inside a mark doesn't draw. A `Mark` has an `id`, a `kind`
the app names, and a `range` as `{ from, to }`, in UTF-16 code units like
a selection.

`defaultMarks` goes with `defaultValue`, and `marks` with `value`. An app
can control the marks alone and leave the text to the editor, or control
both. `onChange` reports the text and the marks after each edit, so a
controlled editor sets both from it:

```tsx
import { type Mark, QuietmarkEditor, type QuietmarkEditorRef } from "@quietmark/react-native";
import { useRef, useState } from "react";
import { Button, View } from "react-native";

export function Composer() {
  const editor = useRef<QuietmarkEditorRef>(null);
  const [text, setText] = useState("");
  const [marks, setMarks] = useState<Mark[]>([]);
  return (
    <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 8 }}>
      <QuietmarkEditor
        ref={editor}
        style={{ flex: 1, minHeight: 38 }}
        value={text}
        marks={marks}
        markStyles={{ mention: { background: "#e6e0ff", foreground: "#4a2fc4", radius: 4 } }}
        onChange={(change) => {
          setText(change.text);
          setMarks(change.marks);
        }}
        options="message"
        scrollEnabled={false}
      />
      <Button
        title="@ada"
        onPress={() => editor.current?.insertMark({ id: "user-17", kind: "mention", text: "@ada" })}
      />
    </View>
  );
}
```

A `value` that differs from the text replaces the marks too: with `marks`
if the app gives them, or with none. Marks that arrive after newer typing
are dropped, as a stale `value` is.

`markStyles` maps a kind to `{ background, foreground, radius }`. Colors
work as in the theme, and `radius` is in the same units as a style's
sizes. A kind left out draws as the text around it.

The editor leaves out a mark that is empty, reaches past the text or
overlaps one before it. It keeps marks in text order, so `onChange`
reports them sorted by `from`, and the same marks given in another order
count as unchanged.

Setting marks calls no event, even when the caret was inside a new mark
and had to move to its nearer edge. `onSelectionChange` reports the caret's
place at its next move.

## Directives

A directive is `:::name` around lines, `::name` on a line of its own, or
`:name` in a sentence, each with an optional `[label]` and
`{attributes}`, as remark-directive reads them. Register the ones the app
draws with `defineDirective` and pass them in `directives`. The editor lays
each view in the text where its directive is. With the caret in a
directive its source shows, and the view comes back when the caret leaves.

```tsx
import { defineDirective, QuietmarkEditor } from "@quietmark/react-native";
import { useState } from "react";
import { Button, Text, View } from "react-native";

const note = defineDirective({
  name: "note",
  forms: ["container"],
  estimatedHeight: 52,
  render: (d) => (
    <View style={{ padding: 12, borderRadius: 8, backgroundColor: "#fff6d6" }}>
      <Text>{d.content}</Text>
    </View>
  ),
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
  render: (d) => <Text style={{ paddingHorizontal: 6, borderRadius: 4, backgroundColor: "#e8e0ff" }}>{d.label?.text ?? d.name}</Text>,
});

function Counter({ start, onEdit }: { start: number; onEdit: () => void }) {
  const [count, setCount] = useState(start);
  return (
    <View style={{ flexDirection: "row", gap: 8 }}>
      <Button title={`Count ${count}`} onPress={() => setCount(count + 1)} />
      <Button title="Edit" onPress={onEdit} />
    </View>
  );
}

export function Notes() {
  return (
    <QuietmarkEditor
      style={{ flex: 1 }}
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
| `render(d, ctx)` | Draws the directive. |
| `press` | `"edit-source"`, the default, puts the caret in the directive's source when its view is pressed. `"widget"` leaves presses to the view's own controls. |
| `estimatedHeight` | The height a container or leaf keeps until its view lays out, so the text below moves less when it shows. One line's height without it. |

A block's view is as wide as the text. A directive in a sentence keeps
its label's width until its view lays out, and a view taller than its line
makes the line taller.

`render` gets the directive as `d`, in the same shape the web editor's
directives read. Every offset counts UTF-16 code units from the
directive's first character, so `d` stays the same while text before it
changes.

| Field | What it holds |
| --- | --- |
| `name`, `form` | Its name and form. |
| `range` | All of it as `{ from, to }`. `from` is 0. |
| `label` | Its `[label]` as `{ text, range }`, or null. |
| `attributes` | `{ id, classes, pairs }`, where `pairs` is every other `[key, value]` in source order. |
| `rawAttributes` | Its `{attributes}` as written, or `""`. |
| `body`, `content` | A container's lines between its fences as `{ from, to }` and as written, or null. |
| `source` | All of it as written. |
| `caret` | Where the caret goes to edit it. |

`ctx.editSource()` puts the caret in the directive's source, which a
widget's own edit button can call. `ctx.readonly` is true while `editable`
is false.

A view mounts when its directive comes into the text. It renders again
only when `d` changes or the editor turns read-only or back, never for
typing elsewhere or for text before it moving it. So a view that shows
other app state should read it from context or a store, not from the
closure `render` was made in. Beyond that:

- A widget keeps its React state while its directive is in the text,
  including while the caret shows its source. It loses it when the
  directive leaves the text or its name is no longer registered. An app
  that needs the state to last keeps it itself.
- After the whole text is replaced, by `setText` or a new `value`, a
  directive keeps its view if the new text holds one with the same name,
  form and source. They match in the order they come. The rest mount new
  views.
- A `:::name` with an empty body and no label or attributes stays text.
- A name that isn't registered stays source, as does a registered name in
  a form its spec leaves out.

When a view above the first line on screen grows or shrinks, the text on
screen stays where it is. That holds while the editor scrolls itself. Inside
a `ScrollView` with `scrollEnabled={false}` on the editor, the text on screen
moves by the change, and `maintainVisibleContentPosition` doesn't help: it
keeps the `ScrollView`'s first child in place, and that child is the editor,
whose top doesn't move. Let the editor scroll itself when its views can
change height.

`measure` on a view inside a directive reports where the text put it. On
iOS this borrows two methods Expo keeps for its SwiftUI views, and only
with ExpoModulesCore 57.0.14 through 58.2.1, the releases whose methods
have been read and found safe to borrow. `npm ls expo-modules-core` shows
the one an app has. With any other release, a prerelease included,
presses still work, but `measure` reports the place the view's own layout
gave it, and the app logs a line saying so once. Android uses a public
Expo API for this and needs no such check.

## Platform differences

Both editors run the same core against the same test corpus, so they hide,
show and edit the same Markdown. On Android:

- Changing `theme` or `options` sets the text again to restyle it, which
  clears undo and restarts the keyboard's input. iOS restyles in place.
- Undo is the platform's, so one step takes back what the keyboard
  grouped.
- While the keyboard is composing a word, Enter and Backspace go to the
  keyboard, not to the core's list and task rules.
- A fenced code block's background reaches the right edge, and `<kbd>`
  keys sit closer together.
- Inside a `ScrollView`, a drag on an editor whose text can scroll moves
  the text. A drag on one whose text fits moves the `ScrollView`.
- A directive's view is cut off where the text is. On Android that's inside
  `contentInset`. On iOS the text scrolls through `contentInset` up to the
  editor's edge, and so do the views.

[android/README.md](https://github.com/MaxMB15/Quietmark/blob/main/android/README.md#differences-from-ios) has the
full list for the native view.
