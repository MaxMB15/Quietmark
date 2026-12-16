# Examples

Each one is a small app with one editor and the Markdown it holds, to copy
from.

| Example | What it shows |
| --- | --- |
| [`plain`](plain) | ProseMirror with the plugin, in JavaScript with no framework |
| [`vue`](vue) | A Vue component with `v-model` over the Markdown |
| [`svelte`](svelte) | A Svelte 5 component whose `text` binds to the Markdown |
| [`ios`](ios) | A SwiftUI app on the Swift package |
| [`android`](android) | A Jetpack Compose app on `quietmark-compose` |
| [`web`](web) | The [demo](https://maxmb15.github.io/Quietmark/): directives, pills, a fence of its own, files and themes |
| [`packages/react-native/example`](../packages/react-native/example) | An Expo app: a note, a message box, pills and directives |

In React, `QuietmarkEditor` is one component, as the
[`@quietmark/react` README](../packages/react/README.md#usage) shows.

They all run on this checkout. The web ones need the packages built once,
with the tools [CONTRIBUTING.md](../CONTRIBUTING.md#web) lists:

```sh
pnpm install
pnpm build
pnpm --filter quietmark-example-vue dev    # or plain, svelte or web
```

For iOS, open `ios/Notes.xcodeproj` in Xcode and run it. It needs no Rust,
since the core comes from the last release unless `apple/build.sh` has built
one here. For Android, run `android/build.sh` at the top first, then open
`android` in this folder in Android Studio.

In an app of your own, the core and the editor come from npm, the Swift
package by its address, or Maven Central, as each
[README](../README.md#which-package-to-use) says. In
`android/settings.gradle.kts`, leave out `includeBuild`. In Xcode, add the
package by its address in place of the folder.

`pnpm --filter quietmark-example-web frameworks` builds the plain, Vue and
Svelte examples and works each in Chromium and WebKit.
