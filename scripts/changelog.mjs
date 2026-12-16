// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// Reads CHANGELOG.md for a release.
//
//   node scripts/changelog.mjs cut 1.2.3 [file]     name the Unreleased section 1.2.3, with today's date
//   node scripts/changelog.mjs notes 1.2.3 [file]   print what 1.2.3 changed, for its GitHub release
//
// Both fail when there's nothing written for the version. A pre-release,
// such as 1.2.3-next.0, has no section of its own: `cut` leaves the file
// alone and `notes` prints what's unreleased. `file` is another changelog
// to read, or - for standard input.

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const REPOSITORY = "https://github.com/MaxMB15/Quietmark";

/** The file in three parts around the section named `name`: before its body, its body, and after. */
function around(text, name) {
  const heads = [...text.matchAll(/^## (\S+).*$/gm)];
  const index = heads.findIndex((head) => head[1] === name);
  if (index === -1) throw new Error(`CHANGELOG.md has no section for ${name}`);
  const head = heads[index];
  const start = head.index + head[0].length;
  const end = heads[index + 1]?.index ?? text.length;
  const body = text.slice(start, end).trim();
  if (body === "") throw new Error(`CHANGELOG.md says nothing under ${name}`);
  // The release before it, which the list of every commit starts from.
  const previous = heads[index + 1]?.[1];
  return { before: text.slice(0, head.index), body, after: text.slice(end), previous };
}

const preRelease = (version) => version.includes("-");

/** `text` with its Unreleased section named for `version`, and a new empty one above it. */
export function cut(text, version, date) {
  const { before, body, after } = around(text, "Unreleased");
  if (preRelease(version)) return text;
  return `${before}## Unreleased\n\n## ${version} (${date})\n\n${body}\n\n${after}`;
}

/** What `version` changed, with a link to every commit in it. */
export function notes(text, version) {
  const { body, previous } = around(text, preRelease(version) ? "Unreleased" : version);
  const commits = previous ? `\n\n[Every commit](${REPOSITORY}/compare/v${previous}...v${version})` : "";
  return `${unwrap(body)}${commits}\n`;
}

/**
 * GitHub breaks a release's lines where the text does, so a wrapped
 * paragraph or item goes on one line.
 */
function unwrap(text) {
  const out = [];
  let open = false;
  for (const line of text.split("\n")) {
    const words = line.trim();
    const starts = words === "" || /^([-*|#>]|\d+\.)/.test(words);
    if (open && !starts) out[out.length - 1] += ` ${words}`;
    else out.push(line);
    open = words !== "" && !/^[#|]/.test(words);
  }
  return out.join("\n");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [mode, given, from] = process.argv.slice(2);
  const version = given?.replace(/^v/, "");
  if (!version || (mode !== "cut" && mode !== "notes")) {
    console.error("Usage: node scripts/changelog.mjs cut|notes <version> [file]");
    process.exit(2);
  }
  const file = from ?? join(dirname(fileURLToPath(import.meta.url)), "..", "CHANGELOG.md");
  try {
    const text = readFileSync(file === "-" ? 0 : file, "utf8");
    if (mode === "notes") process.stdout.write(notes(text, version));
    else writeFileSync(file, cut(text, version, new Date().toLocaleDateString("en-CA")));
  } catch (error) {
    console.error(`changelog: ${error.message}`);
    process.exit(1);
  }
}
