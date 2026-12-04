// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// Times a keystroke in a headless browser, in a 100 KB note with 200
// directives the page draws (see src/bench.ts), and prints a table in
// milliseconds. Run it after `pnpm build` at the top:
//
//   pnpm bench [--json]

import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { createServer } from "vite";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const json = process.argv.includes("--json");

// Isolated, so the page's clock reads to a few microseconds rather than
// a tenth of a millisecond.
const server = await createServer({
  root,
  logLevel: "error",
  server: {
    port: 0,
    host: "127.0.0.1",
    headers: { "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "require-corp" },
  },
});
await server.listen();
const url = server.resolvedUrls?.local[0];
if (!url) throw new Error("the page server gave no address");

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1180, height: 900 } });
  const problems = [];
  page.on("pageerror", (error) => problems.push(error.message));
  await page.goto(new URL("bench.html", url).href);
  await page.waitForFunction(() => "bench" in window);
  const result = await page.evaluate(() => window.bench.run());
  if (problems.length > 0) throw new Error(`the page failed:\n${problems.join("\n")}`);
  if (json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(`${result.bytes} bytes, ${result.directives} directives, ${result.marks} marks\n`);
    const ms = (value) => value.toFixed(2).padStart(7);
    console.log(
      `${"setup".padEnd(30)} ${"what".padEnd(30)} ${"rounds".padStart(6)} ${"median".padStart(7)} ${"95th".padStart(7)} ${"max".padStart(7)}  drew/updated/went`,
    );
    for (const row of result.rows) {
      console.log(
        `${row.setup.padEnd(30)} ${row.what.padEnd(30)} ${String(row.rounds).padStart(6)} ${ms(row.median)} ${ms(row.p95)} ${ms(row.max)}  ${row.render}/${row.update}/${row.destroy}`,
      );
    }
  }
} finally {
  await browser.close();
  await server.close();
}
