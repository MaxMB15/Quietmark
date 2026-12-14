// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// Writes the same opening into every package's README: what Quietmark is,
// and which package is for which app. npm shows each README on its own, so
// each one says it again, and this keeps the copies the same.
//
//   node scripts/family.mjs           write the block into every README
//   node scripts/family.mjs --check   fail if a README's block differs
//   node scripts/family.mjs FILE...   only these READMEs
//
// The block goes between <!-- family --> and <!-- /family -->. A README
// that has only <!-- FAMILY --> gets the block in that line's place.

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

const READMES = [
  "packages/react/README.md",
  "packages/tiptap/README.md",
  "packages/prosemirror/README.md",
  "packages/react-native/README.md",
  "apple/README.md",
  "android/README.md",
  "packages/core/README.md",
];

const npm = (name) => `[\`${name}\`](https://www.npmjs.com/package/${name})`;
const github = (path) => `https://github.com/MaxMB15/Quietmark/tree/main/${path}#readme`;

const BLOCK = `<!-- family -->
Quietmark is a live-preview Markdown editor that never rewrites your
text. It works like Obsidian's live preview, as a library for your own
app. While the caret is away, \`**bold**\` reads as bold and \`- [ ] milk\`
as a box to tick. When the caret reaches a token, its syntax shows again
so you can edit it. The text you save is the Markdown as it was typed.
One Rust core runs the editor on the web, in native iOS and Android
views, and in React Native.

Try it in your browser: <https://maxmb15.github.io/Quietmark/>

| Package | For |
| --- | --- |
| ${npm("@quietmark/react")} | React web apps |
| ${npm("@quietmark/tiptap")} | Editors built on TipTap |
| ${npm("@quietmark/prosemirror")} | Editors built on ProseMirror, and web apps in Vue, Svelte, Angular or plain JavaScript |
| ${npm("@quietmark/react-native")} | React Native and Expo apps on iOS and Android |
| [Quietmark for iOS](${github("apple")}) | SwiftUI and UIKit apps, through Swift Package Manager |
| [Quietmark for Android](${github("android")}) | Jetpack Compose and Android View apps, from Maven Central |
| ${npm("@quietmark/core")} | The WebAssembly core the web packages run on, for a view of your own or tests |
<!-- /family -->`;

const SPAN = /<!-- family -->[\s\S]*?<!-- \/family -->/;
const PLACEHOLDER = /^<!-- FAMILY -->$/m;

const args = process.argv.slice(2);
const check = args.includes("--check");
const only = args.filter((arg) => !arg.startsWith("--"));
const stale = [];
for (const file of only.length > 0 ? only : READMES) {
  const path = join(root, file);
  const text = readFileSync(path, "utf8");
  let next;
  if (SPAN.test(text)) next = text.replace(SPAN, () => BLOCK);
  else if (PLACEHOLDER.test(text)) next = text.replace(PLACEHOLDER, () => BLOCK);
  else {
    console.error(`${file}: no <!-- family --> block to fill`);
    process.exit(1);
  }
  if (next === text) continue;
  if (check) stale.push(file);
  else writeFileSync(path, next);
}

if (stale.length > 0) {
  console.error(`These READMEs' opening differs from scripts/family.mjs:\n  ${stale.join("\n  ")}`);
  console.error("Run node scripts/family.mjs to write it.");
  process.exit(1);
}
