// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// The documentation, served beside the demo at
// https://maxmb15.github.io/Quietmark/docs/. Its pages are the READMEs and
// guides where they are (see pages.ts). Its search runs in the reader's
// browser, and no page asks another site for anything.

import { readFileSync } from "node:fs";
import { relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type MarkdownEnv } from "vitepress";
import { anchorOf } from "./anchor.js";
import { linkFrom, PAGES, REPOSITORY, trimRepeated } from "./pages.js";

const top = fileURLToPath(new URL("../../", import.meta.url));
const { version } = JSON.parse(readFileSync(`${top}packages/core/package.json`, "utf8")) as { version: string };
const fromTop = (path: string) => relative(top, path).split(sep).join("/");

const HOME = "https://maxmb15.github.io/Quietmark/";
const DESCRIPTION =
  "How to use Quietmark, a live-preview Markdown editor that never rewrites your text, in React, TipTap, ProseMirror, React Native, iOS and Android.";

/** A page's Markdown for the search, with the names of the cases a component shows in its place. */
function nameCases(source: string): string {
  return source.replace(/<CorpusCases file="(\w+)"[^>]*>/g, (_, file: string) => {
    const folder = ["enter", "tab", "backspace", "toggle"].includes(file) ? "edit" : "look";
    const names = readFileSync(`${top}corpus/${folder}/${file}.md`, "utf8").match(/^## .+$/gm) ?? [];
    return names.map((name) => `#${name}\n`).join("\n");
  });
}

export default defineConfig({
  title: "Quietmark",
  titleTemplate: ":title | Quietmark docs",
  description: DESCRIPTION,
  lang: "en-US",
  base: "/Quietmark/docs/",
  cleanUrls: true,
  // The whole repository. A page becomes a module that imports Vue from
  // where its file is, which is why the top package.json has Vue too.
  srcDir: "..",
  rewrites: { ...PAGES },
  // Every other Markdown file here is something else, such as a test case.
  srcExclude: [
    "vendor/**",
    "corpus/{edit,look,marks}/**",
    "examples/web/**",
    "docs/**",
    "packs/**",
    "target/**",
    "**/Vendor/**",
    "**/build/**",
    "RELEASING.md",
  ],
  sitemap: { hostname: `${HOME}docs/` },
  head: [
    ["link", { rel: "icon", href: "/Quietmark/icon.svg", type: "image/svg+xml" }],
    ["meta", { property: "og:type", content: "website" }],
    ["meta", { property: "og:site_name", content: "Quietmark" }],
    ["meta", { property: "og:image", content: `${HOME}social.png` }],
    ["meta", { name: "twitter:card", content: "summary_large_image" }],
  ],
  transformPageData(page) {
    if (!(page.filePath in PAGES)) throw new Error(`${page.filePath} isn't in pages.ts or srcExclude`);
  },
  transformHead({ pageData }) {
    const path = pageData.relativePath.replace(/(^|\/)index\.md$/, "$1").replace(/\.md$/, "");
    return [
      ["link", { rel: "canonical", href: `${HOME}docs/${path}` }],
      ["meta", { property: "og:title", content: `${pageData.title} | Quietmark docs` }],
    ];
  },
  markdown: {
    theme: { light: "github-light", dark: "github-dark" },
    anchor: { slugify: anchorOf },
    config(md) {
      md.core.ruler.push("quietmark-links", (state) => {
        const { realPath, path } = state.env as MarkdownEnv & { realPath?: string };
        const file = fromTop(realPath ?? path);
        for (const block of state.tokens) {
          for (const token of block.children ?? []) {
            const href = token.type === "link_open" ? token.attrGet("href") : null;
            if (href) token.attrSet("href", linkFrom(file, href));
          }
        }
      });
    },
  },
  vite: {
    plugins: [
      {
        name: "quietmark-trim",
        enforce: "pre",
        transform: (code, id) => (id.endsWith(".md") ? trimRepeated(code) : undefined),
      },
    ],
    // The editor's packages are built into the site, the server's half too.
    ssr: { noExternal: [/^@quietmark\//] },
  },
  themeConfig: {
    nav: [
      { text: "Demo", link: HOME, target: "_self", noIcon: true },
      { text: "Syntax", link: "/syntax" },
      { text: "Examples", link: "/examples" },
      { text: version, link: "/changelog" },
    ],
    sidebar: [
      {
        text: "Start",
        items: [
          { text: "Overview", link: "/" },
          { text: "Examples", link: "/examples" },
        ],
      },
      {
        text: "Web",
        items: [
          { text: "React", link: "/react" },
          { text: "TipTap", link: "/tiptap" },
          { text: "ProseMirror", link: "/prosemirror" },
          { text: "Core", link: "/core" },
        ],
      },
      {
        text: "Phones",
        items: [
          { text: "React Native", link: "/react-native" },
          { text: "iOS", link: "/ios" },
          { text: "Android", link: "/android" },
        ],
      },
      {
        text: "The editor",
        items: [
          { text: "Syntax", link: "/syntax" },
          { text: "Keys", link: "/keys" },
          { text: "Custom rendering", link: "/custom-rendering" },
        ],
      },
      {
        text: "Project",
        items: [
          { text: "Changelog", link: "/changelog" },
          { text: "Contributing", link: "/contributing" },
          { text: "The corpus", link: "/corpus" },
          { text: "Security", link: "/security" },
        ],
      },
    ],
    outline: [2, 3],
    socialLinks: [{ icon: "github", link: REPOSITORY }],
    editLink: {
      pattern: `${REPOSITORY}/edit/dev/:path`,
      text: "Edit this page on GitHub",
    },
    search: {
      provider: "local",
      options: {
        _render: (source, env, md) => md.render(nameCases(trimRepeated(source)), env),
      },
    },
    footer: { message: "MIT licensed." },
  },
});
