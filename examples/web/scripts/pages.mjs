// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// Checks the page as GitHub Pages serves it: built under /Quietmark/,
// served from there, and driven in Chromium and WebKit. In each browser it
// loads the page, types in the tour and watches the stored Markdown
// follow, opens the 100 KB note, works the switches, and ticks a task with
// Space. It clicks and taps the tour's link with a click opening links and
// without, and reads the cursor over it. It writes in My note and reloads
// to see it back, opens a file by its button and by a drop, downloads and
// copies the note, clears it, and runs again with a storage that throws.
// It fails on a console error, a request that doesn't load, and any
// request that isn't a GET to the page's own site. It then takes
// screenshots, wide and phone width, light and dark, with the caret in a
// directive, and of My note. Run it after `pnpm build` at the top:
//
//   pnpm pages [folder]
//
// The screenshots go in `shots/pages/` here unless a folder is given.

import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, webkit } from "playwright";
import { build, preview } from "vite";
import { PAGES } from "../../../site/.vitepress/pages.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = resolve(process.argv[2] ?? join(root, "shots", "pages"));
mkdirSync(out, { recursive: true });
const base = "/Quietmark/";
const { version } = JSON.parse(readFileSync(join(root, "../../packages/prosemirror/package.json"), "utf8"));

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

/**
 * A page that records console errors, anything that didn't load, and any
 * request that leaves the page's site or isn't a GET: the page says it
 * sends nothing anywhere. `init` runs in the page before its own script.
 */
async function open(browser, name, options, init) {
  const context = await browser.newContext(options);
  if (init) await context.addInitScript(init);
  const page = await context.newPage();
  const problems = [];
  const asked = [];
  const origin = new URL(url).origin;
  page.on("pageerror", (error) => problems.push(`${name}: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(`${name}: console: ${message.text()}`);
  });
  page.on("request", (request) => {
    const where = new URL(request.url());
    if (where.protocol === "blob:" || where.protocol === "data:") return;
    asked.push(where.pathname);
    if (where.origin !== origin) problems.push(`${name}: asked ${where.origin} for ${where.pathname}`);
    else if (request.method() !== "GET") problems.push(`${name}: sent a ${request.method()} to ${where.pathname}`);
  });
  page.on("requestfailed", (request) => problems.push(`${name}: didn't load ${request.url()}`));
  page.on("response", (response) => {
    const where = new URL(response.url());
    if (response.status() >= 400) problems.push(`${name}: ${response.status()} for ${where.pathname}`);
    else if (where.origin === origin && !where.pathname.startsWith(base)) {
      problems.push(`${name}: ${where.pathname} is outside ${base}`);
    }
  });
  await page.goto(url);
  await page.waitForFunction(() => "demo" in window);
  return { context, page, problems, asked };
}

const settle = (page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
const stored = (page) => page.locator("#markdown").evaluate((pre) => pre.firstChild?.textContent ?? "");

async function drive(browser, name) {
  const { context, page, problems } = await open(browser, name, { viewport: { width: 1280, height: 900 } });
  try {
    check((await page.locator(".version").textContent()) === version, `${name}: the version isn't ${version}`);
    check(!(await page.content()).includes("%QUIETMARK_"), `${name}: a build-time placeholder is left on the page`);

    // What search engines, link previews and coding agents read.
    const home = "https://maxmb15.github.io/Quietmark/";
    check((await page.locator('link[rel="canonical"]').getAttribute("href")) === home, `${name}: the canonical link isn't ${home}`);
    const facts = JSON.parse(await page.locator('script[type="application/ld+json"]').textContent());
    check(facts.version === version && facts.url === home, `${name}: the structured data doesn't name ${version} at ${home}`);
    const preview = await page.locator('meta[property="og:image"]').getAttribute("content");
    check(preview?.startsWith(home), `${name}: the preview image isn't under ${home}`);
    const image = await page.request.get(new URL(preview.slice(home.length), url).href);
    check(image.ok() && image.headers()["content-type"] === "image/png", `${name}: the preview image isn't served`);
    const summary = await page.request.get(new URL("llms.txt", url).href);
    const said = await summary.text();
    check(summary.ok() && said.startsWith("# Quietmark\n"), `${name}: llms.txt isn't served`);
    check(said.includes(`version ${version}.`) && !said.includes("%QUIETMARK_"), `${name}: llms.txt doesn't name ${version}`);
    check(said.includes(`/v${version}/README.md`), `${name}: llms.txt doesn't link the docs at v${version}`);

    // A prerelease installs from npm's `next` tag, and Copy copies just that.
    const tag = version.includes("-") ? "@next" : "";
    const install = `npm install @quietmark/react${tag} @quietmark/core${tag}`;
    check((await page.locator("#install-command").textContent()) === install, `${name}: the install line isn't "${install}"`);
    await page.evaluate(() => {
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: { writeText: async (text) => void (window.copied = text) },
      });
    });
    await page.getByRole("button", { name: "Copy", exact: true }).click();
    check((await page.evaluate(() => window.copied)) === install, `${name}: Copy didn't copy "${install}"`);

    // Links into the repository point at the tag this page was built from,
    // and links to the docs at pages the docs site makes. Its own check
    // opens those.
    for (const href of await page.locator('a[href*="/Quietmark/blob/"], a[href*="/Quietmark/tree/"]').evaluateAll((links) => links.map((a) => a.href))) {
      check(href.includes(`/v${version}/`), `${name}: ${href} isn't at v${version}`);
    }
    const docs = await page.locator('a[href^="docs/"]').evaluateAll((links) => links.map((a) => a.getAttribute("href")));
    check(docs.length > 0, `${name}: no link to the docs`);
    for (const href of docs) {
      const page = href.replace(/^docs\//, "").replace(/#.*/, "") || "index";
      check(Object.values(PAGES).includes(`${page}.md`), `${name}: ${href} isn't a page of the docs`);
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
    await page.getByRole("button", { name: "100 KB note" }).click();
    await settle(page);
    const size = Number((await page.locator("#bytes").textContent()).replace(/\D/g, ""));
    check(size > 100_000, `${name}: the long note holds ${size} bytes`);
    check(/^Opened \d+ KB in /.test(await page.locator("#timing").textContent()), `${name}: no time to open`);
    await page.evaluate(() => window.demo.caret("Planning went well", 0));
    await page.keyboard.type("x");
    await settle(page);
    check(/^Last keystroke: /.test(await page.locator("#timing").textContent()), `${name}: no keystroke time in the long note`);

    // Back to the tour, as it was left, and then as it started.
    await page.getByRole("button", { name: "Sample tour" }).click();
    await settle(page);
    check((await stored(page)).startsWith("# A quiet note her\n"), `${name}: the tour lost its edit on the way back`);
    check(await page.locator(".qm-editor .panel").first().isVisible(), `${name}: the tour's panel didn't draw again`);
    await page.getByRole("button", { name: "Reset the tour" }).click();
    await settle(page);
    check((await stored(page)).startsWith("# A quiet note\n"), `${name}: reset didn't bring the tour back`);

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

    // What a screen reader hears, and a box ticked from the keyboard, which
    // keeps the focus so a second Space clears it again.
    check(await page.getByRole("heading", { name: "A quiet note", level: 1, exact: true }).count() === 1, `${name}: the title isn't a heading`);
    const box = page.locator('.qm-editor input.qm-task:not(:checked)').first();
    const task = (await box.evaluate((each) => each.closest("p").textContent)).replace(/^.*\[ \] /, "");
    check(await page.getByRole("checkbox", { name: task, exact: true }).count() === 1, `${name}: the box for "${task}" isn't named by its task`);
    const untouched = await stored(page);
    await box.focus();
    await page.keyboard.press("Space");
    await settle(page);
    check((await stored(page)).includes(`[x] ${task}`), `${name}: Space didn't tick "${task}"`);
    await page.keyboard.press("Space");
    await settle(page);
    check((await stored(page)) === untouched, `${name}: a second Space didn't clear "${task}"`);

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

const KEEPING = "Your note stays in this browser. Nothing is sent anywhere.";
const STARTER = "# My note\n\n";
const pressed = (page, name) => page.getByRole("button", { name, exact: true }).getAttribute("aria-pressed");
const savedNote = (page) => page.evaluate(() => JSON.parse(localStorage.getItem("quietmark-demo-note") ?? "null"));
const ask = (page) => page.locator("#ask");
const answer = (page, name) => ask(page).getByRole("button", { name, exact: true }).click();
const stubClipboard = (page) =>
  page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async (text) => void (window.copied = text) },
    });
  });
// A drop of a file on the editor, as a browser sends one.
const drop = (page, text, fileName) =>
  page.evaluate(
    ([text, fileName]) => {
      const data = new DataTransfer();
      data.items.add(new File([text], fileName, { type: "text/markdown" }));
      const target = document.querySelector(".qm-editor");
      for (const type of ["dragenter", "dragover", "drop"]) {
        target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data }));
      }
    },
    [text, fileName],
  );

/** My note: written, kept across a reload, switched, opened, downloaded, copied and cleared. */
async function mine(browser, name) {
  const { context, page, problems, asked } = await open(browser, `${name} my note`, { viewport: { width: 1280, height: 900 } });
  const say = (what) => `${name} my note: ${what}`;
  try {
    check((await page.locator("#kept").textContent()) === KEEPING, say("the line by the editor doesn't say the note stays here"));
    check((await pressed(page, "Sample tour")) === "true", say("a first visit doesn't start on the tour"));

    // Written in, with a pill, and saved.
    await page.getByRole("button", { name: "My note", exact: true }).click();
    await settle(page);
    check((await stored(page)) === STARTER, say(`it doesn't start as ${JSON.stringify(STARTER)}`));
    check((await page.locator(".qm-editor").getAttribute("aria-label")) === "Markdown editor: my note", say("the editor isn't named for it"));
    check(await page.getByRole("button", { name: "Clear my note" }).isVisible(), say("no Clear button"));
    check(!(await page.getByRole("button", { name: "Reset the tour" }).isVisible()), say("Reset shows on it"));
    await page.evaluate(() => window.demo.caret("# My note", "# My note".length));
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.type("Lunch with Ada on Friday");
    await page.evaluate(() => window.demo.caret("Ada on", 0));
    for (let step = 0; step < 3; step++) await page.keyboard.press("Shift+ArrowRight");
    await page.getByRole("button", { name: "Add pill" }).click();
    await settle(page);
    const written = "# My note\n\nLunch with Ada on Friday";
    check((await stored(page)) === written, say("the stored Markdown didn't follow the typing"));
    await page.waitForTimeout(500);
    const saved = await savedNote(page);
    check(saved?.text === written, say("the note isn't saved"));
    check(saved?.marks?.length === 1 && saved.marks[0].range.from === written.indexOf("Ada"), say("the pill isn't saved"));

    // Back after a reload.
    await page.reload();
    await page.waitForFunction(() => "demo" in window);
    await settle(page);
    check((await pressed(page, "My note")) === "true", say("a reload doesn't come back to it"));
    check((await stored(page)) === written, say("a reload lost its text"));
    check((await page.locator("#marks").textContent()).includes('"Ada"'), say("a reload lost its pill"));

    // Switched away and back, both ways, and the 100 KB note beside it.
    await page.getByRole("button", { name: "Sample tour" }).click();
    await page.evaluate(() => window.demo.caret("Every character", 0));
    await page.keyboard.type("So: ");
    await page.getByRole("button", { name: "My note", exact: true }).click();
    await settle(page);
    check((await stored(page)) === written, say("the tour's typing reached it"));
    await page.getByRole("button", { name: "Sample tour" }).click();
    await settle(page);
    check((await stored(page)).includes("So: Every character"), say("the tour lost its typing"));
    await page.getByRole("button", { name: "100 KB note" }).click();
    await page.evaluate(() => window.demo.caret("Planning went well", 0));
    await page.keyboard.type("x");
    await page.waitForTimeout(500);
    check((await savedNote(page))?.text === written, say("the 100 KB note wrote over it"));
    check(!(await page.getByRole("button", { name: "Clear my note" }).isVisible()), say("Clear shows on the 100 KB note"));
    await page.getByRole("button", { name: "My note", exact: true }).click();
    await settle(page);
    check((await stored(page)) === written, say("the 100 KB note changed it"));

    // A file opened by the button: asked first, kept, then replaced.
    const plan = "# Plan\r\n\r\nStep one.\r\n\r\n![A map](./map.png)\r\n\r\n![A photo](https://example.com/photo.png)\r\n";
    const file = { name: "plan.md", mimeType: "text/markdown", buffer: Buffer.from(plan) };
    await page.locator("#file").setInputFiles(file);
    await ask(page).waitFor();
    check(
      await page.evaluate(() => document.activeElement?.textContent === "Keep my note"),
      say("the question doesn't start on Keep my note"),
    );
    await answer(page, "Keep my note");
    await settle(page);
    check((await stored(page)) === written, say("Keep my note didn't keep it"));
    await page.getByRole("button", { name: "Open a file" }).waitFor();
    await page.locator("#file").setInputFiles(file);
    await answer(page, "Replace my note");
    await settle(page);
    const opened = plan.replace(/\r\n/g, "\n");
    check((await stored(page)) === opened, say("the file didn't open with plain line breaks"));
    const told = await page.locator("#status").textContent();
    check(told.includes("Opened plan.md as My note.") && told.includes("line endings"), say(`the status said "${told}"`));
    check(told.includes("placeholders"), say("the status didn't say its pictures stay placeholders"));
    check((await page.locator(".qm-editor .picture-held").count()) === 2, say("its pictures aren't placeholders"));
    check(!asked.some((path) => path.endsWith("/map.png")), say("its picture was asked for"));
    await page.waitForTimeout(500);
    check((await savedNote(page))?.text === opened, say("the opened file isn't saved"));

    // Downloaded and copied.
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download .md" }).click()]);
    check(download.suggestedFilename() === "plan.md", say(`it downloads as ${download.suggestedFilename()}`));
    check(readFileSync(await download.path(), "utf8") === opened, say("the download doesn't hold the note"));
    await stubClipboard(page);
    await page.getByRole("button", { name: "Copy Markdown" }).click();
    check((await page.evaluate(() => window.copied)) === opened, say("Copy Markdown didn't copy the note"));

    // A file dropped on the editor.
    const dropped = "# Dropped\n\nIt landed.\n";
    await drop(page, dropped, "dropped.md");
    await answer(page, "Replace my note");
    await settle(page);
    check((await stored(page)) === dropped, say("the dropped file didn't open"));
    check(!(await page.locator("#try").getAttribute("class")).includes("dropping"), say("the drop outline stayed"));

    // Reset the tour leaves it alone.
    await page.getByRole("button", { name: "Sample tour" }).click();
    await page.getByRole("button", { name: "Reset the tour" }).click();
    await settle(page);
    check(!(await stored(page)).includes("So: "), say("Reset didn't reset the tour"));
    await page.getByRole("button", { name: "My note", exact: true }).click();
    await settle(page);
    check((await stored(page)) === dropped, say("Reset the tour changed it"));

    // Cleared, after a question.
    await page.getByRole("button", { name: "Clear my note" }).click();
    await answer(page, "Keep my note");
    await settle(page);
    check((await stored(page)) === dropped, say("Keep my note didn't keep it from clearing"));
    await page.getByRole("button", { name: "Clear my note" }).click();
    await answer(page, "Clear my note");
    await settle(page);
    check((await stored(page)) === STARTER, say("Clear didn't clear it"));
    check((await savedNote(page)) === null, say("Clear left it in storage"));
    const [empty] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download .md" }).click()]);
    check(empty.suggestedFilename() === "my-note.md", say(`a cleared note downloads as ${empty.suggestedFilename()}`));
    await page.reload();
    await page.waitForFunction(() => "demo" in window);
    await settle(page);
    check((await stored(page)) === STARTER, say("a reload after clearing doesn't start it over"));
  } finally {
    failures.push(...problems);
    await context.close();
  }
}

// The page opens links in a new window; here each address is noted instead.
const noteOpened = () => {
  window.opened = [];
  window.open = (address) => {
    window.opened.push(String(address));
    return null;
  };
};
const LINK = "https://github.com/MaxMB15/Quietmark";
const openedLinks = (page) => page.evaluate(() => window.opened);
const tourLink = (page) => page.locator(".qm-editor .qm-link", { hasText: "A link" }).first();
const cursorOn = (link) => link.evaluate((element) => getComputedStyle(element).cursor);
const editingLink = (link) => link.evaluate((element) => element.classList.contains("qm-link-editing"));
const linksOpen = (page) => page.locator(".qm-editor").evaluate((editor) => editor.classList.contains("qm-links-open"));
// Longer than the editor holds the markers after a click.
const afterHold = (page) => page.waitForTimeout(400);

/**
 * The tour's link with "Click opens links" on, as it starts, and off: the
 * pointer over it, a click, the open key and a click, the setting kept
 * across a reload, and a read-only editor.
 */
async function links(browser, name) {
  const desktop = { viewport: { width: 1280, height: 900 } };
  const { context, page, problems } = await open(browser, `${name} links`, desktop, noteOpened);
  const say = (what) => `${name} links: ${what}`;
  const button = page.getByRole("button", { name: "Click opens links" });
  try {
    check((await button.getAttribute("aria-pressed")) === "true", say("Click opens links isn't on at first"));
    check(await linksOpen(page), say("the editor doesn't say a click opens links"));

    // On: the pointer, and a click opens the link without the caret going in.
    await away(page);
    const link = tourLink(page);
    await link.scrollIntoViewIfNeeded();
    await link.hover();
    check((await cursorOn(link)) === "pointer", say(`a link shows the ${await cursorOn(link)} cursor, not the pointer`));
    await page.keyboard.down("ControlOrMeta");
    check((await cursorOn(link)) !== "pointer", say("a link shows the pointer with the open key down"));
    await page.keyboard.up("ControlOrMeta");
    await link.click();
    check((await openedLinks(page)).join() === LINK, say(`a click opened ${JSON.stringify(await openedLinks(page))}`));
    await afterHold(page);
    check(!(await editingLink(link)), say("a click that opened the link put the caret in it"));

    // The open key and a click put the caret in it, and then it's being edited.
    await link.click({ modifiers: ["ControlOrMeta"] });
    await afterHold(page);
    check((await openedLinks(page)).length === 1, say("the open key and a click opened the link"));
    check(await editingLink(link), say("the open key and a click didn't put the caret in the link"));
    await page.mouse.move(0, 0);
    await link.hover();
    check((await cursorOn(link)) !== "pointer", say("a link being edited shows the pointer"));
    await link.click();
    check((await openedLinks(page)).length === 1, say("a click on a link being edited opened it"));
    await page.keyboard.down("ControlOrMeta");
    check((await cursorOn(link)) === "pointer", say("a link being edited has no pointer with the open key down"));
    await link.click({ modifiers: ["ControlOrMeta"] });
    await page.keyboard.up("ControlOrMeta");
    check((await openedLinks(page)).length === 2, say("the open key and a click didn't open a link being edited"));

    // A drag from the link selects and opens nothing.
    await away(page);
    const box = await link.boundingBox();
    await page.mouse.move(box.x + 4, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width + 60, box.y + box.height / 2, { steps: 5 });
    await page.mouse.up();
    const dragged = await page.evaluate(() => window.demo.view.state.selection);
    check(!dragged.empty, say("a drag from the link selected nothing"));
    check((await openedLinks(page)).length === 2, say("a drag from the link opened it"));

    // Off: today's behavior, kept across a reload.
    await button.click();
    check((await button.getAttribute("aria-pressed")) === "false", say("Click opens links didn't turn off"));
    check(!(await linksOpen(page)), say("the editor still says a click opens links"));
    await page.reload();
    await page.waitForFunction(() => "demo" in window);
    await settle(page);
    check((await button.getAttribute("aria-pressed")) === "false", say("a reload turned Click opens links back on"));
    check(!(await linksOpen(page)), say("a reload made a click open links again"));
    await away(page);
    await link.scrollIntoViewIfNeeded();
    await link.hover();
    check((await cursorOn(link)) !== "pointer", say("with it off a link shows the pointer"));
    await page.keyboard.down("ControlOrMeta");
    check((await cursorOn(link)) === "pointer", say("with it off a link has no pointer with the open key down"));
    await page.keyboard.up("ControlOrMeta");
    await link.click();
    await afterHold(page);
    check((await openedLinks(page)).length === 0, say("with it off a click opened the link"));
    check(await editingLink(link), say("with it off a click didn't put the caret in the link"));
    await away(page);
    await link.click({ modifiers: ["ControlOrMeta"] });
    check((await openedLinks(page)).join() === LINK, say("with it off the open key and a click didn't open the link"));

    // Read-only, a plain click opens a link either way.
    await page.getByRole("button", { name: "Read-only" }).click();
    await link.hover();
    check((await cursorOn(link)) === "pointer", say("a read-only link shows no pointer"));
    await link.click();
    check((await openedLinks(page)).length === 2, say("a click didn't open a read-only link"));
    await page.getByRole("button", { name: "Read-only" }).click();
    await button.click();
    check((await page.evaluate(() => localStorage.getItem("quietmark-demo-link-click"))) === "open", say("turning it on isn't kept"));
  } finally {
    failures.push(...problems);
    await context.close();
  }
}

/** A tap on the tour's link opens it, on a phone. */
async function tap(browser, name) {
  const phone = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true };
  const { context, page, problems } = await open(browser, `${name} tap`, phone, noteOpened);
  const say = (what) => `${name} tap: ${what}`;
  try {
    await away(page);
    const link = tourLink(page);
    await link.scrollIntoViewIfNeeded();
    await link.tap();
    await afterHold(page);
    check((await openedLinks(page)).join() === LINK, say(`a tap opened ${JSON.stringify(await openedLinks(page))}`));
    check(!(await editingLink(link)), say("a tap that opened the link put the caret in it"));
  } finally {
    failures.push(...problems);
    await context.close();
  }
}

// Storage that throws, as with site data blocked: the page still works and
// says it can't keep the note.
const noStorage = () => {
  Object.defineProperty(window, "localStorage", {
    configurable: true,
    get() {
      throw new DOMException("The operation is insecure.", "SecurityError");
    },
  });
};

async function withoutStorage(browser, name) {
  const { context, page, problems } = await open(browser, `${name} no storage`, { viewport: { width: 1280, height: 900 } }, noStorage);
  const say = (what) => `${name} no storage: ${what}`;
  try {
    check((await page.locator("#kept").textContent()).startsWith("This browser isn’t keeping your note"), say("the line by the editor doesn't say so"));
    await page.getByRole("button", { name: "My note", exact: true }).click();
    await settle(page);
    check((await stored(page)) === STARTER, say("My note doesn't start"));
    await page.evaluate(() => window.demo.caret("# My note", "# My note".length));
    await page.keyboard.type(" here");
    await page.waitForTimeout(500);
    await settle(page);
    check((await stored(page)) === "# My note here\n\n", say("typing in it didn't work"));
    await page.getByRole("button", { name: "Dark" }).click();
    check((await page.evaluate(() => document.documentElement.dataset.theme)) === "dark", say("Dark didn't set the theme"));
    await page.getByRole("button", { name: "Sample tour" }).click();
    await page.getByRole("button", { name: "My note", exact: true }).click();
    await settle(page);
    check((await stored(page)) === "# My note here\n\n", say("switching lost the note"));
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download .md" }).click()]);
    check(download.suggestedFilename() === "my-note-here.md", say(`it downloads as ${download.suggestedFilename()}`));
  } finally {
    failures.push(...problems);
    await context.close();
  }
}

// A note for the screenshots, put in storage before the page loads.
const seeded = () => {
  const text = [
    "# Week of 7 December",
    "",
    "Ana is back on **Tuesday**, so the review moves to Wednesday.",
    "",
    "## To do",
    "",
    "- [x] Send the draft to Ana",
    "- [ ] Book the room for Wednesday",
    "- [ ] Read the notes from Friday",
    "",
    "> [!TIP]",
    "> Bring a printed copy. The projector in room 4 is still broken.",
    "",
    "| Day | Who | What |",
    "| --- | --- | --- |",
    "| Tue | Ana | Back from leave |",
    "| Wed | Everyone | The review |",
    "",
  ].join("\n");
  const from = text.indexOf("Ana");
  localStorage.setItem(
    "quietmark-demo-note",
    JSON.stringify({ text, marks: [{ id: "person-1", kind: "person", range: { from, to: from + 3 } }], name: null }),
  );
  localStorage.setItem("quietmark-demo-shown", "mine");
};

async function shoot(browser, name, { fullPage = false, init, ...options }, steps) {
  const { context, page, problems } = await open(browser, name, options, init);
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
// Away from the note, with the editor's frame at the top.
const toBench = (page) =>
  page.evaluate(() => {
    window.demo.blur();
    const bench = document.getElementById("try");
    window.scrollTo(0, bench.getBoundingClientRect().top + window.scrollY - 12);
  });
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
    await links(browser, kind);
    await tap(browser, kind);
    await mine(browser, kind);
    await withoutStorage(browser, kind);
    const desktop = { viewport: { width: 1280, height: 860 }, deviceScaleFactor: 2 };
    const phone = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true };
    for (const scheme of ["light", "dark"]) {
      await shoot(browser, `${kind}-desktop-${scheme}`, { ...desktop, colorScheme: scheme }, away);
      await shoot(browser, `${kind}-phone-${scheme}`, { ...phone, colorScheme: scheme }, away);
    }
    await shoot(browser, `${kind}-desktop-directive`, { ...desktop, colorScheme: "light" }, inDirective);
    await shoot(browser, `${kind}-phone-directive`, { ...phone, colorScheme: "dark" }, inDirective);
    await shoot(browser, `${kind}-desktop-full`, { ...desktop, colorScheme: "light", fullPage: true }, away);
    await shoot(browser, `${kind}-desktop-mynote`, { ...desktop, colorScheme: "light", init: seeded }, away);
    await shoot(browser, `${kind}-phone-mynote-dark`, { ...phone, colorScheme: "dark", init: seeded }, toBench);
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
