// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// Takes screenshots of the example page in a headless browser: markers
// revealed one token at a time, a task's box, a table as a grid, blocks the
// page draws, its directives and pills, and the dark look. The editor's
// pane grows to the whole note for these, so every line has a place on the
// page to clip. Run it after
// `pnpm build` at the top:
//
//   pnpm shots [folder]
//
// The folder is `shots/` here unless one is given.

import { mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { createServer } from "vite";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = resolve(process.argv[2] ?? join(root, "shots"));
mkdirSync(out, { recursive: true });

const server = await createServer({ root, logLevel: "error", server: { port: 0, host: "127.0.0.1" } });
await server.listen();
const url = server.resolvedUrls?.local[0];
if (!url) throw new Error("the page server gave no address");

const browser = await chromium.launch();
const taken = [];
try {
  const page = await browser.newPage({ viewport: { width: 1180, height: 900 }, deviceScaleFactor: 2 });
  const problems = [];
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(message.text());
  });
  await page.goto(url);
  await page.waitForFunction(() => "demo" in window);
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "light";
    const style = document.createElement("style");
    style.textContent = ".panes { height: auto !important } .editor-pane, #markdown { overflow: visible !important }";
    document.head.append(style);
  });

  /** A shot of the lines from `first` to `last`, with room around them. */
  const lines = async (name, first, last) => {
    const box = await page.evaluate(([a, b]) => window.demo.box(a, b), [first, last]);
    const pad = 14;
    const path = join(out, `${name}.png`);
    await page.screenshot({
      path,
      fullPage: true,
      clip: {
        x: Math.max(0, box.left - pad),
        y: Math.max(0, box.top - pad),
        width: box.right - box.left + pad * 2,
        height: box.bottom - box.top + pad * 2,
      },
    });
    taken.push(path);
  };
  const caret = (needle, into = 0) => page.evaluate(([n, i]) => window.demo.caret(n, i), [needle, into]);
  const away = () => caret("Footnotes number");

  // Every marker hidden, then one token's markers back with the caret in it.
  await away();
  await lines("reveal-none", "Every character");
  await caret("**Markdown itself**", 4);
  await lines("reveal-strong", "Every character");
  await caret("[A link]", 3);
  await lines("reveal-link", "[A link]");

  // Tasks: boxes while the caret is away, and the source back with the
  // caret inside the box.
  await away();
  await lines("task-boxes", "- [x] Click a box", "- Enter on an empty item");
  await caret("- [ ] Press Enter", 3);
  await lines("task-caret", "- [x] Click a box", "- Enter on an empty item");

  // The table: a grid, then the caret's row with its pipes and the
  // delimiter row back.
  await away();
  await lines("table-grid", "| Feature", "| Pictures");
  await caret("per token");
  await lines("table-caret", "| Feature", "| Pictures");

  // Blocks drawn whole: a callout, the page's own flow drawing and a
  // picture; then the caret in the flow, which shows its source.
  await away();
  await lines("blocks-callout", "> [!TIP]", "A callout draws");
  await lines("blocks-flow", "```js", "```flow");
  await lines("blocks-picture", "A picture on a line", "![The quiet mark]");
  await caret("write -> read");
  await lines("blocks-flow-caret", "A fence named", "ship\n```");

  // Directives the page draws, one in each form, and pills over names;
  // then the caret in the panel, which shows its source.
  await away();
  await lines("directives", "The page registers three", "A text directive sits");
  await lines("pills", "Pills are marks");
  await caret("A container directive wraps");
  await lines("directives-caret", "The page registers three", "A text directive sits");

  // The whole page, light and dark.
  await away();
  await page.evaluate(() => window.demo.blur());
  const full = join(out, "page-light.png");
  await page.screenshot({ path: full, fullPage: true });
  taken.push(full);
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
  });
  const dark = join(out, "page-dark.png");
  await page.screenshot({ path: dark, fullPage: true });
  taken.push(dark);
  await caret("**Markdown itself**", 4);
  await lines("dark-reveal", "# A quiet note", "- Enter on an empty item");

  if (problems.length > 0) throw new Error(`the page reported problems:\n${problems.join("\n")}`);
} finally {
  await browser.close();
  await server.close();
}
for (const path of taken) console.log(path);
