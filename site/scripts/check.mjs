// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// Checks the built docs as GitHub Pages serves them, under
// /Quietmark/docs/. Every link between pages has to reach a page, and its
// anchor a heading. Then, in Chromium and WebKit, it opens each page,
// scrolls to every live case so its editor opens, types in one, and
// searches. It fails on an error in the page or a request to any other
// site. It leaves screenshots, wide and phone width, light and dark. Run
// it after the build:
//
//   pnpm --filter quietmark-site check [built folder] [screenshot folder]

import { createServer } from "node:http";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, webkit } from "playwright";

const site = join(dirname(fileURLToPath(import.meta.url)), "..");
const built = resolve(process.argv[2] ?? join(site, ".vitepress/dist"));
const shots = resolve(process.argv[3] ?? join(site, "shots"));
mkdirSync(shots, { recursive: true });
const BASE = "/Quietmark/docs/";
const failures = [];

const pages = readdirSync(built).filter((name) => name.endsWith(".html") && name !== "404.html");
const html = new Map(pages.map((name) => [name, readFileSync(join(built, name), "utf8")]));
const ids = new Map([...html].map(([name, text]) => [name, new Set([...text.matchAll(/ id="([^"]+)"/g)].map((each) => each[1]))]));

for (const [name, text] of html) {
  const article = text.slice(text.indexOf("<main"), text.indexOf("</main>"));
  for (const [, href] of article.matchAll(/<a[^>]* href="([^"]+)"/g)) {
    const url = new URL(href.replaceAll("&amp;", "&"), `https://here${BASE}${name}`);
    if (url.host !== "here" || !url.pathname.startsWith(BASE)) continue;
    const path = url.pathname.slice(BASE.length);
    const page = path === "" ? "index.html" : extname(path) === "" ? `${path}.html` : path;
    if (!html.has(page)) failures.push(`${name} links to ${href}, which isn't a page`);
    else if (url.hash && !ids.get(page).has(decodeURIComponent(url.hash.slice(1)))) {
      failures.push(`${name} links to ${href}, and that page has no such heading`);
    }
  }
}

const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".wasm": "application/wasm",
  ".json": "application/json", ".gif": "image/gif", ".svg": "image/svg+xml", ".png": "image/png", ".xml": "text/xml",
};
const server = createServer((request, response) => {
  const path = decodeURIComponent(new URL(request.url, "http://here").pathname);
  // The demo holds the icon the docs use, and isn't here to check.
  if (path === "/Quietmark/icon.svg") return void response.writeHead(204).end();
  const inside = path.startsWith(BASE) ? path.slice(BASE.length) || "index.html" : null;
  const file = inside === null ? null : [inside, `${inside}.html`].map((each) => join(built, each)).find((each) => existsSync(each) && statSync(each).isFile());
  if (!file) return void response.writeHead(404).end();
  response.writeHead(200, { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const origin = `http://127.0.0.1:${server.address().port}`;

for (const type of [chromium, webkit]) {
  const browser = await type.launch();
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    let at = "";
    const fail = (what) => failures.push(`${type.name()}, ${at}: ${what}`);
    page.on("pageerror", (error) => fail(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") fail(message.text());
    });
    page.on("request", (request) => {
      if (!request.url().startsWith(`${origin}/`) && !/^(data|blob):/.test(request.url())) fail(`asked for ${request.url()}`);
    });

    for (at of pages) {
      await page.goto(origin + BASE + at.replace(/(index)?\.html$/, ""), { waitUntil: "load" });
      const cases = page.locator(".live");
      const count = await cases.count();
      for (let index = 0; index < count; index++) {
        await cases.nth(index).scrollIntoViewIfNeeded();
        await cases.nth(index).locator(".qm-editor").waitFor({ timeout: 5000 }).catch(async () =>
          fail(`no editor for "${await cases.nth(index).getAttribute("data-name")}"`),
        );
      }
      const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (wide > 0) fail(`scrolls ${wide} pixels sideways`);
    }

    at = "syntax.html";
    await page.goto(`${origin}${BASE}syntax`);
    const first = page.locator(".live .qm-editor").first();
    await first.click();
    await page.keyboard.type("typed ");
    if (!(await first.textContent()).includes("typed ")) fail("typing in a case did nothing");

    at = "the search";
    await page.keyboard.press("Escape");
    await page.locator("#local-search button").click();
    for (const [words, found] of [["linkClick", "prosemirror"], ["footnotes are numbered", "syntax"]]) {
      await page.locator(".VPLocalSearchBox input").fill(words);
      const result = page.locator(`.VPLocalSearchBox a.result[href*="${found}"]`).first();
      await result.waitFor({ timeout: 5000 }).catch(() => fail(`"${words}" doesn't find ${found}`));
    }

    at = "phone width";
    await page.setViewportSize({ width: 390, height: 844 });
    for (const name of pages) {
      await page.goto(origin + BASE + name.replace(/(index)?\.html$/, ""));
      const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (wide > 0) fail(`${name} scrolls ${wide} pixels sideways`);
    }

    for (const scheme of ["light", "dark"]) {
      for (const [size, width, height] of [["desktop", 1280, 900], ["phone", 390, 844]]) {
        const context = await browser.newContext({ viewport: { width, height }, colorScheme: scheme, deviceScaleFactor: 2 });
        const page = await context.newPage();
        for (const name of ["", "react", "syntax"]) {
          await page.goto(origin + BASE + name);
          if (name === "syntax") await page.locator(".live .qm-editor").nth(2).waitFor();
          await page.screenshot({ path: join(shots, `${type.name()}-${size}-${scheme}-${name || "index"}.png`) });
        }
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
}
server.close();

if (failures.length > 0) {
  console.error([...new Set(failures)].join("\n"));
  process.exit(1);
}
console.log(`${pages.length} pages passed in Chromium and WebKit. Screenshots are in ${shots}.`);
