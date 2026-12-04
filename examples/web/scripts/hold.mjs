// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// Checks in Chromium and WebKit that the text on screen holds still while
// stale lines restyle above it (see src/hold.ts), and fails if any line
// moved. Run it after `pnpm build` at the top:
//
//   pnpm hold [--json]

import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, webkit } from "playwright";
import { createServer } from "vite";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const json = process.argv.includes("--json");

const server = await createServer({ root, logLevel: "error", server: { port: 0, host: "127.0.0.1" } });
await server.listen();
const url = server.resolvedUrls?.local[0];
if (!url) throw new Error("the page server gave no address");

let failed = false;
const results = [];
try {
  for (const type of [chromium, webkit]) {
    const browser = await type.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 1180, height: 900 } });
      const problems = [];
      page.on("pageerror", (error) => problems.push(error.message));
      await page.goto(new URL("hold.html", url).href);
      await page.waitForFunction(() => "hold" in window);
      const result = await page.evaluate(() => window.hold.run());
      if (problems.length > 0) throw new Error(`the page failed in ${type.name()}:\n${problems.join("\n")}`);
      results.push({ engine: type.name(), ...result });
    } finally {
      await browser.close();
    }
  }
} finally {
  await server.close();
}

for (const result of results) {
  for (const check of result.checks) {
    check.ok = check.moves.length === 0 && check.restyled > 0 && check.heightAbove > 0;
    if (!check.ok) failed = true;
  }
}

if (json) {
  console.log(JSON.stringify(results, null, 2));
} else {
  for (const result of results) {
    const without = result.withoutAnchoring ? "" : "; this engine can't act without it, so those checks are left out";
    console.log(`${result.engine}: overflow-anchor ${result.anchoring ? "supported" : "not supported"}${without}`);
    for (const check of result.checks) {
      const worst = check.moves.reduce((most, move) => Math.max(most, Math.abs(move.by)), 0);
      const caret = check.caretMoved === undefined ? "" : `, caret line moved ${check.caretMoved.toFixed(1)} px`;
      console.log(
        `  ${check.ok ? "ok  " : "FAIL"} ${check.stage}, ${check.check}: ${check.frames} frames, ` +
          `${check.restyled} restyled, ${check.heightAbove} changed the height above, ` +
          `${check.moves.length} moved (worst ${worst.toFixed(1)} px)${caret}`,
      );
      for (const move of check.moves.slice(0, 5)) {
        console.log(`       frame ${move.frame}: ${move.by.toFixed(1)} px after ${move.what}`);
      }
    }
  }
}
process.exit(failed ? 1 : 0);
