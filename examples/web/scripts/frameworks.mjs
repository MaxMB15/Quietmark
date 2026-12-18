// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// Builds the examples in plain JavaScript, Vue and Svelte and works each in
// Chromium and WebKit: it ticks a task, types, and where the page can set
// the text from outside, sets it. It fails if the Markdown shown doesn't
// follow, or on any error. Run it after `pnpm build` at the top:
//
//   pnpm frameworks

import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, webkit } from "playwright";
import { build, preview } from "vite";

const examples = join(dirname(fileURLToPath(import.meta.url)), "../..");
const START = "# Shopping\n\n- [ ] milk\n- [x] **eggs**\n";
const failures = [];

for (const example of ["plain", "vue", "svelte"]) {
  const root = join(examples, example);
  // Vite looks for an example's config, and its plugins, from its folder.
  process.chdir(root);
  await build({ root, logLevel: "warn" });
  const server = await preview({ root, logLevel: "error", preview: { port: 0, host: "127.0.0.1" } });
  const url = server.resolvedUrls?.local[0];
  if (!url) throw new Error(`the ${example} example's server gave no address`);
  for (const type of [chromium, webkit]) {
    const name = `${example} in ${type.name()}`;
    const browser = await type.launch();
    try {
      const page = await browser.newPage();
      page.on("pageerror", (error) => failures.push(`${name}: ${error.message}`));
      page.on("console", (message) => {
        if (message.type() === "error" || message.type() === "warning") failures.push(`${name}: ${message.text()}`);
      });
      await page.goto(url);
      const editor = page.getByRole("textbox", { name: "Note" }).or(page.locator('.qm-editor[aria-label="Note"]'));
      const holds = async (text, after) => {
        try {
          await page.waitForFunction((want) => document.querySelector("#markdown")?.textContent === want, text, { timeout: 3000 });
        } catch {
          const held = await page.locator("#markdown").textContent();
          failures.push(`${name}: after ${after} it holds ${JSON.stringify(held)}, not ${JSON.stringify(text)}`);
        }
      };
      await holds(START, "loading");
      await editor.locator("input.qm-task").first().click();
      await holds(START.replace("[ ]", "[x]"), "ticking milk");
      // A click past the end of the line puts the caret there. End would
      // only scroll in WebKit on a Mac.
      const milk = editor.locator("p", { hasText: "milk" });
      const { width, height } = await milk.boundingBox();
      await milk.click({ position: { x: width - 4, y: height / 2 } });
      await page.keyboard.press("Enter");
      await page.keyboard.type("bread");
      await holds("# Shopping\n\n- [x] milk\n- [ ] bread\n- [x] **eggs**\n", "typing");
      const other = page.getByRole("button", { name: "Another note" });
      if ((await other.count()) > 0) {
        await other.click();
        await holds("# Another note\n", "setting another text");
        const drawn = (await editor.textContent()).trim();
        if (!drawn.includes("Another note")) failures.push(`${name}: the editor shows ${JSON.stringify(drawn)}`);
      }
    } finally {
      await browser.close();
    }
  }
  await server.close();
}

if (failures.length > 0) {
  console.error(failures.join("\n"));
  process.exit(1);
}
console.log("The plain, Vue and Svelte examples passed in Chromium and WebKit.");
