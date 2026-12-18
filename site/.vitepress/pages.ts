// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// The site's pages. Each is a Markdown file that already lives in the
// repository, so the docs can't say something the README doesn't. Here is
// where each one goes, and how links between them are carried over: on
// GitHub and npm they point at files and packages, and here at pages.

import { posix } from "node:path";

export const REPOSITORY = "https://github.com/MaxMB15/Quietmark";

/** Each page's file, from the repository's top, and its address under docs/. */
export const PAGES: Readonly<Record<string, string>> = {
  "README.md": "index.md",
  "examples/README.md": "examples.md",
  "packages/react/README.md": "react.md",
  "packages/tiptap/README.md": "tiptap.md",
  "packages/prosemirror/README.md": "prosemirror.md",
  "packages/react-native/README.md": "react-native.md",
  "apple/README.md": "ios.md",
  "android/README.md": "android.md",
  "packages/core/README.md": "core.md",
  "guides/custom-rendering.md": "custom-rendering.md",
  "site/syntax.md": "syntax.md",
  "site/keys.md": "keys.md",
  "CHANGELOG.md": "changelog.md",
  "CONTRIBUTING.md": "contributing.md",
  "corpus/README.md": "corpus.md",
  "SECURITY.md": "security.md",
};

const address = (page: string, hash: string): string =>
  `/${page === "index.md" ? "" : page.replace(/\.md$/, "")}${hash === "#readme" ? "" : hash}`;

/** Where a link written in `file` goes on the site: to a page, or to GitHub. */
export function linkFrom(file: string, href: string): string {
  const [, target = "", hash = ""] = /^([^#]*)(#.*)?$/.exec(href) ?? [];
  if (target === "") return href;

  const onNpm = /^https:\/\/www\.npmjs\.com\/package\/@quietmark\/([\w-]+)$/.exec(target);
  const onGitHub = /^https:\/\/github\.com\/MaxMB15\/Quietmark\/(?:blob|tree)\/main\/(.+)$/.exec(target);
  let path: string;
  if (onNpm) path = `packages/${onNpm[1]}`;
  else if (onGitHub?.[1]) path = onGitHub[1];
  else if (/^[a-z][a-z0-9+.-]*:|^\//i.test(target)) return href;
  else path = posix.join(posix.dirname(file), target);

  path = path.replace(/\/$/, "");
  const page = PAGES[path] ?? PAGES[posix.join(path, "README.md")];
  if (page) return address(page, hash);
  if (onNpm || onGitHub) return href;
  return `${REPOSITORY}/${/\.\w+$/.test(path) ? "blob" : "tree"}/main/${path}${hash}`;
}

/**
 * A page's Markdown without what every package README repeats for npm: the
 * opening that says what Quietmark is, which the sidebar stands in for, and
 * the clip of the demo, which the overview has and npm loads from GitHub.
 */
export function trimRepeated(source: string): string {
  return source
    .replace(/<!-- family -->[\s\S]*?<!-- \/family -->\n*/, "")
    .replace(/^!\[[^\]]*\]\(https:\/\/raw\.githubusercontent\.com\/[^)]*\/demo\.gif\)\n+/m, "");
}
