// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// Checks the page as GitHub Pages serves it: built under /Quietmark/,
// served from there, and driven in Chromium and WebKit. In each browser it
// loads the page, types in the note and watches the stored Markdown follow,
// opens the 100 KB note, works the switches, and fails on a console error
// or a request that doesn't load. It then takes screenshots, wide and phone
// width, light and dark, and one with the caret in a directive. Run it after
// `pnpm build` at the top:
//
//   pnpm pages [folder]
//
// The screenshots go in `shots/pages/` here unless a folder is given.

import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, webkit } from "playwright";
import { build, preview } from "vite";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = resolve(process.argv[2] ?? join(root, "shots", "pages"));
mkdirSync(out, { recursive: true });
const base = "/Quietmark/";
const { version } = JSON.parse(readFileSync(join(root, "../../packages/quietmark-prosemirror/package.json"), "utf8"));

await build({ root, base, logLevel: "warn" });
for (const tool of ["bench.html", "hold.html"]) {
  if (existsSync(join(root, "dist", tool))) throw new Error(`the Pages build holds ${tool}, a developer page`);
}

const server = await preview({ root, base, logLevel: "error", preview: { port: 4319, host: "127.0.0.1" } });
const url = server.resolvedUrls?.local[0];
if (!url?.endsWith(base)) throw new Error(`the preview isn't under ${base}: ${url}`);

const failures = [];
const taken = [];
const check = (ok, what) => {
  if (!ok) failures.push(what);
};

/** A page that records console errors and anything that didn't load. */
async function open(browser, name, options) {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  const problems = [];
  page.on("pageerror", (error) => problems.push(`${name}: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(`${name}: console: ${message.text()}`);
  });
  page.on("requestfailed", (request) => problems.push(`${name}: didn't load ${request.url()}`));
  page.on("response", (response) => {
    const where = new URL(response.url());
    if (response.status() >= 400) problems.push(`${name}: ${response.status()} for ${where.pathname}`);
    else if (where.origin === new URL(url).origin && !where.pathname.startsWith(base)) {
      problems.push(`${name}: ${where.pathname} is outside ${base}`);
    }
  });
  await page.goto(url);
  await page.waitForFunction(() => "demo" in window);
  return { context, page, problems };
}

const settle = (page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
const stored = (page) => page.locator("#markdown").evaluate((pre) => pre.firstChild?.textContent ?? "");

async function drive(browser, name) {
  const { context, page, problems } = await open(browser, name, { viewport: { width: 1280, height: 900 } });
  try {
    check((await page.locator(".version").textContent()) === version, `${name}: the version isn't ${version}`);
    check(!(await page.content()).includes("%QUIETMARK_"), `${name}: a build-time placeholder is left on the page`);

    // A prerelease installs from npm's `next` tag, and Copy copies just that.
    const install = `npm install quietmark-prosemirror${version.includes("-") ? "@next" : ""}`;
    check((await page.locator("#install-command").textContent()) === install, `${name}: the install line isn't "${install}"`);
    await page.evaluate(() => {
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: { writeText: async (text) => void (window.copied = text) },
      });
    });
    await page.getByRole("button", { name: "Copy" }).click();
    check((await page.evaluate(() => window.copied)) === install, `${name}: Copy didn't copy "${install}"`);

    // Links into the repository point at the tag this page was built from.
    for (const href of await page.locator('a[href*="/Quietmark/blob/"], a[href*="/Quietmark/tree/"]').evaluateAll((links) => links.map((a) => a.href))) {
      check(href.includes(`/v${version}/`), `${name}: ${href} isn't at v${version}`);
    }
    check(
      await page.locator(".qm-editor img").first().evaluate((image) => image.complete && image.naturalWidth > 0),
      `${name}: the picture didn't load`,
    );

    // Typing at the end of the title, as a person would.
    await page.evaluate(() => window.demo.caret("A quiet note", "A quiet note".length));
    await page.keyboard.type(" here");
    await settle(page);
    check((await stored(page)).startsWith("# A quiet note here\n"), `${name}: the stored Markdown didn't follow the typing`);
    check(/^Last keystroke: /.test(await page.locator("#timing").textContent()), `${name}: no keystroke time`);
    const before = await page.locator("#bytes").textContent();
    await page.keyboard.press("Backspace");
    await settle(page);
    check((await page.locator("#bytes").textContent()) !== before, `${name}: the byte count didn't change`);

    // The 100 KB note, then a keystroke in it.
    await page.getByRole("button", { name: "Load a 100 KB note" }).click();
    await settle(page);
    const size = Number((await page.locator("#bytes").textContent()).replace(/\D/g, ""));
    check(size > 100_000, `${name}: the long note holds ${size} bytes`);
    check(/^Opened \d+ KB in /.test(await page.locator("#timing").textContent()), `${name}: no time to open`);
    await page.evaluate(() => window.demo.caret("Planning went well", 0));
    await page.keyboard.type("x");
    await settle(page);
    check(/^Last keystroke: /.test(await page.locator("#timing").textContent()), `${name}: no keystroke time in the long note`);
    await page.getByRole("button", { name: "Reset to the sample" }).click();
    await settle(page);
    check((await stored(page)).startsWith("# A quiet note\n"), `${name}: reset didn't bring the sample back`);

    // The switches.
    await page.getByRole("button", { name: "Dark" }).click();
    check((await page.evaluate(() => document.documentElement.dataset.theme)) === "dark", `${name}: Dark didn't set the theme`);
    await page.getByRole("button", { name: "System" }).click();
    check((await page.evaluate(() => document.documentElement.dataset.theme)) === undefined, `${name}: System didn't clear the theme`);
    await page.getByRole("button", { name: "Read-only" }).click();
    check((await page.locator(".qm-editor").getAttribute("contenteditable")) === "false", `${name}: read-only didn't hold`);
    await page.getByRole("button", { name: "Read-only" }).click();
    await page.getByRole("button", { name: "Show Markdown" }).click();
    check(!(await page.locator("#source-pane").isVisible()), `${name}: the Markdown didn't hide`);
    await page.getByRole("button", { name: "Show Markdown" }).click();
    check(await page.locator("#source-pane").isVisible(), `${name}: the Markdown didn't come back`);

    // A pill over a selected word.
    await page.evaluate(() => window.demo.caret("Select a word", "Select a ".length));
    await page.keyboard.press("Shift+ArrowRight");
    await page.keyboard.press("Shift+ArrowRight");
    await page.keyboard.press("Shift+ArrowRight");
    await page.keyboard.press("Shift+ArrowRight");
    await page.getByRole("button", { name: "Add pill" }).click();
    await settle(page);
    check((await page.locator("#marks").textContent()).includes('"word"'), `${name}: no pill over the selected word`);

    // A picture's link resolves under the base.
    check(
      await page.locator(".qm-editor img").first().evaluate((image, b) => new URL(image.src).pathname.startsWith(b), base),
      `${name}: the picture isn't under ${base}`,
    );
  } finally {
    failures.push(...problems);
    await context.close();
  }
}

async function shoot(browser, name, { fullPage = false, ...options }, steps) {
  const { context, page, problems } = await open(browser, name, options);
  try {
    await steps(page);
    await settle(page);
    const path = join(out, `${name}.png`);
    await page.screenshot({ path, fullPage });
    taken.push(path);
    const sideways = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    check(sideways <= 0, `${name}: the page scrolls ${sideways}px sideways`);
  } finally {
    failures.push(...problems);
    await context.close();
  }
}

const away = (page) => page.evaluate(() => window.demo.blur());
// The caret in the panel's source, with the editor brought into view and
// the caret's line in the middle of it.
const inDirective = (page) =>
  page.evaluate(() => {
    const { view } = window.demo;
    window.demo.caret("A container directive wraps", 2);
    const bench = document.getElementById("try");
    window.scrollTo(0, bench.getBoundingClientRect().top + window.scrollY - 12);
    const pane = document.getElementById("editor");
    const at = view.coordsAtPos(view.state.selection.head);
    pane.scrollTop += at.top - pane.getBoundingClientRect().top - pane.clientHeight / 2;
  });

for (const [kind, launcher] of [
  ["chromium", chromium],
  ["webkit", webkit],
]) {
  const browser = await launcher.launch();
  try {
    await drive(browser, kind);
    const desktop = { viewport: { width: 1280, height: 860 }, deviceScaleFactor: 2 };
    const phone = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true };
    for (const scheme of ["light", "dark"]) {
      await shoot(browser, `${kind}-desktop-${scheme}`, { ...desktop, colorScheme: scheme }, away);
      await shoot(browser, `${kind}-phone-${scheme}`, { ...phone, colorScheme: scheme }, away);
    }
    await shoot(browser, `${kind}-desktop-directive`, { ...desktop, colorScheme: "light" }, inDirective);
    await shoot(browser, `${kind}-phone-directive`, { ...phone, colorScheme: "dark" }, inDirective);
    await shoot(browser, `${kind}-desktop-full`, { ...desktop, colorScheme: "light", fullPage: true }, away);
  } finally {
    await browser.close();
  }
}
await server.close();

for (const path of taken) console.log(path);
if (failures.length > 0) {
  console.error(`\n${failures.length} problem(s):\n${failures.join("\n")}`);
  process.exit(1);
}
console.log(`\nThe page under ${base} passed in Chromium and WebKit.`);
