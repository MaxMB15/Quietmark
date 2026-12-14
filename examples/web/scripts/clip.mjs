// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// Records a short clip of the example page for the READMEs: markers hide
// and come back as the caret moves, a task is ticked, and a table cell is
// typed in, while the stored Markdown beside the editor changes only where
// the edit was. Run it after `pnpm build` at the top:
//
//   pnpm --filter quietmark-example-web clip [file.gif]
//
// It writes .github/assets/demo.gif at the top of the repository unless a
// file is given, and needs Playwright's Chromium and ffmpeg.

import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { createServer } from "vite";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = resolve(process.argv[2] ?? join(root, "../../.github/assets/demo.gif"));
const size = { width: 1120, height: 640 };

const server = await createServer({ root, logLevel: "error", server: { port: 0, host: "127.0.0.1" } });
await server.listen();
const url = server.resolvedUrls?.local[0];
if (!url) throw new Error("the page server gave no address");

const videos = mkdtempSync(join(tmpdir(), "quietmark-clip-"));
let skip = 0;
const browser = await chromium.launch();
try {
  const context = await browser.newContext({
    viewport: size,
    deviceScaleFactor: 1,
    colorScheme: "light",
    recordVideo: { dir: videos, size },
  });
  // The video starts with the page; the clip starts once it's set up.
  const started = Date.now();
  const page = await context.newPage();
  await page.goto(url);
  await page.waitForFunction(() => "demo" in window);
  // Only the editor and the stored Markdown, filling the frame.
  await page.addStyleTag({
    content: `
      .intro, .toolbar, .keys-hint, .status, .why, .guide, .foot, .skip { display: none !important; }
      main { padding: 0 !important; margin: 0 !important; max-width: none !important; }
      .bench { margin: 0 !important; border-radius: 0 !important; border: 0 !important; }
      .panes { height: ${size.height}px !important; }
    `,
  });
  const caret = (needle, into = 0) => page.evaluate(([n, i]) => window.demo.caret(n, i), [needle, into]);
  const pause = (ms) => page.waitForTimeout(ms);
  // Scrolls the editor so the line holding `needle` sits a third of the
  // way down, where the eye lands.
  const show = (needle) =>
    page.evaluate((n) => {
      const pane = document.querySelector(".editor-pane");
      const box = window.demo.box(n);
      const top = box.top - scrollY - pane.getBoundingClientRect().top + pane.scrollTop;
      pane.scrollTop = Math.max(0, top - pane.clientHeight / 3);
    }, needle);

  // The note as it reads, then the caret walks into one token and out.
  await caret("Put the caret", 0);
  await page.evaluate(() => window.demo.blur());
  await pause(300);
  skip = (Date.now() - started) / 1000;
  await pause(1200);
  await caret("**Markdown itself**", 0);
  await pause(300);
  for (let step = 0; step < 6; step++) {
    await page.keyboard.press("ArrowRight");
    await pause(140);
  }
  await pause(900);
  await caret("**strong**", 4);
  await pause(1100);
  await caret("[A link]", 3);
  await pause(1100);

  // A task: the box ticks, and the stored line changes by one character.
  await caret("- [ ] Press Enter", 30);
  await page.evaluate(() => window.demo.blur());
  await show("## Lists and tasks");
  await pause(700);
  const box = page.locator("input.qm-task").nth(1);
  await box.click();
  await pause(1500);

  // A table: typing in one cell leaves the other rows' spacing alone.
  await caret("| per token |", 11);
  await show("## A table");
  await pause(600);
  await page.keyboard.type(" and caret", { delay: 90 });
  await pause(700);
  await page.evaluate(() => window.demo.blur());
  await pause(1800);

  await context.close();
} finally {
  await browser.close();
  await server.close();
}

const [video] = readdirSync(videos).filter((name) => name.endsWith(".webm"));
if (!video) throw new Error("Playwright recorded no video");
// One palette for the whole clip keeps the text crisp, and 10 frames a
// second is enough for a caret.
execFileSync(
  "ffmpeg",
  [
    "-y",
    "-loglevel",
    "error",
    "-ss",
    skip.toFixed(2),
    "-i",
    join(videos, video),
    "-vf",
    "fps=10,scale=880:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=64:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle",
    out,
  ],
  { stdio: "inherit" },
);
rmSync(videos, { recursive: true, force: true });
console.log(`${out}: ${Math.round(statSync(out).size / 1024)} KB`);
