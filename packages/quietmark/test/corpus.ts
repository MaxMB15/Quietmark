// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// Reads the corpus, the Markdown files under corpus/ at the repository's
// top, as the Rust runner does. corpus/README.md says how a case is
// written. Offsets here are UTF-16, as the binding counts them.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import type { BlockRule, Form, Look, Mark, Options, Range } from "../src/index.js";

// A path, not a URL: under jsdom the page's URL class isn't the one Node's
// path calls accept.
export const CORPUS = join(dirname(fileURLToPath(import.meta.url)), "../../../corpus");
const CARET = "‸";
const KINDS = ["options", "text", "view", "keys", "expect", "marks", "directives"];
const VIEWS = ["web", "apple", "android"];

export interface Step {
  kind: string;
  body: string;
  /** The line its fence opens on, counting from 1. */
  line: number;
}

export interface Case {
  file: string;
  name: string;
  steps: Step[];
  /** The views its prose's `Pending:` line names, which skip it. */
  pending: string[];
  /**
   * Whether its prose has an `Only: views` line: it needs what only a view
   * keeps, such as undo, so the core and its bindings skip it.
   */
  viewsOnly: boolean;
}

export function corpusCases(): Case[] {
  const files: string[] = [];
  const collect = (dir: string) => {
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) collect(path);
      else if (name.endsWith(".md") && name !== "README.md") files.push(path);
    }
  };
  collect(CORPUS);
  return files.flatMap((file) => parse(readFileSync(file, "utf8"), relative(CORPUS, file)));
}

function fenceTicks(line: string): number {
  let ticks = 0;
  while (line[ticks] === "`") ticks++;
  return ticks;
}

export function parse(source: string, file: string): Case[] {
  const cases: Case[] = [];
  const lines = source.split("\n");
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index] ?? "";
    if (line.startsWith("## ")) {
      cases.push({ file, name: line.slice(3).trim(), steps: [], pending: [], viewsOnly: false });
      continue;
    }
    if (line.startsWith("Only:")) {
      const only = line.slice(5).trim();
      if (only !== "views") throw new Error(`corpus/${file}:${index + 1}: an Only: it doesn't know: ${only}`);
      const last = cases.at(-1);
      if (last) last.viewsOnly = true;
      continue;
    }
    if (line.startsWith("Pending:")) {
      const views = line.slice(8).split(",").map((view) => view.trim());
      const unknown = views.find((view) => !VIEWS.includes(view));
      if (unknown !== undefined) {
        throw new Error(`corpus/${file}:${index + 1}: a view it doesn't know: ${unknown}`);
      }
      cases.at(-1)?.pending.push(...views);
      continue;
    }
    const ticks = fenceTicks(line);
    if (ticks < 3) continue;
    const kind = line.slice(ticks).trim();
    const body: string[] = [];
    let closed = false;
    const opens = index;
    while (++index < lines.length) {
      const inner = lines[index] ?? "";
      const innerTicks = fenceTicks(inner);
      if (innerTicks >= ticks && inner.slice(innerTicks).trim() === "") {
        closed = true;
        break;
      }
      body.push(inner);
    }
    if (!closed) throw new Error(`corpus/${file}:${opens + 1}: a fence never closes`);
    if (!KINDS.includes(kind)) continue;
    const last = cases.at(-1);
    if (!last) throw new Error(`corpus/${file}:${opens + 1}: a ${kind} fence before any case`);
    last.steps.push({ kind, body: body.join("\n"), line: opens + 1 });
  }
  return cases;
}

/** Text with one `‸` for the caret, or two around a selection. */
export function carets(marked: string): { text: string; selection: Range } {
  const at: number[] = [];
  let from = marked.indexOf(CARET);
  while (from !== -1) {
    at.push(from - at.length * CARET.length);
    from = marked.indexOf(CARET, from + 1);
  }
  const text = marked.split(CARET).join("");
  const [first, second] = at;
  if (at.length === 1 && first !== undefined) return { text, selection: { from: first, to: first } };
  if (at.length === 2 && first !== undefined && second !== undefined) {
    return { text, selection: { from: first, to: second } };
  }
  throw new Error(at.length === 0 ? "the text needs a ‸" : "more than two ‸ in the text");
}

export function withCarets(text: string, selection: Range): string {
  const { from, to } = selection;
  if (from === to) return text.slice(0, from) + CARET + text.slice(to);
  return text.slice(0, from) + CARET + text.slice(from, to) + CARET + text.slice(to);
}

/** Options as a case writes them, starting from the presets it names. */
export function readOptions(
  body: string,
  presets: { note: Options; message: Options },
): Options {
  let options: Options = structuredClone(presets.note);
  for (const raw of body.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const space = line.indexOf(" ");
    const word = space === -1 ? line : line.slice(0, space);
    const rest = space === -1 ? "" : line.slice(space + 1).trim();
    const on = rest === "on" ? true : rest === "off" ? false : undefined;
    const switches: Record<string, keyof Options> = {
      fold_lines: "foldLines",
      bullets: "bullets",
      tasks: "tasks",
      math: "math",
      images: "images",
      html: "html",
    };
    if (word === "note") options = structuredClone(presets.note);
    else if (word === "message") options = structuredClone(presets.message);
    else if (word === "no-blocks") options.blocks = [];
    else if (word === "fence" && rest) options.blocks.push({ fence: rest } satisfies BlockRule);
    else if (word === "directive" && rest) {
      const [name = "", ...forms] = rest.split(/\s+/);
      const known: Form[] = ["container", "leaf", "text"];
      const unknown = forms.find((form) => !known.includes(form as Form));
      if (unknown !== undefined) throw new Error(`a directive form it doesn't know: ${unknown}`);
      if (forms.length === 0) options.blocks.push({ directive: name });
      else options.directives.push({ name, forms: forms as Form[] });
    }
    else if (word === "max_block" && /^\d+$/.test(rest)) options.maxBlock = Number(rest);
    else if (switches[word] && on !== undefined) {
      (options as unknown as Record<string, boolean>)[switches[word]] = on;
    } else throw new Error(`an option it doesn't know: ${line}`);
  }
  return options;
}

/** The UTF-16 offset of the character at `at`, counting characters. */
function unitAt(text: string, at: number): number {
  let units = 0;
  let chars = 0;
  for (const char of text) {
    if (chars === at) return units;
    units += char.length;
    chars++;
  }
  if (chars === at) return units;
  throw new Error(`past the text's end: ${at}`);
}

/** How many characters come before the UTF-16 offset `at`. */
function charsTo(text: string, at: number): number {
  return [...text.slice(0, at)].length;
}

/** The marks a `marks` fence sets, one per line as `id from..to kind`, counting characters. */
export function readMarks(text: string, body: string): Mark[] {
  return body
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line)
    .map((line) => {
      const match = /^(\S+) (\d+)\.\.(\d+) (\S+)$/.exec(line);
      if (!match) throw new Error(`a mark it can't read: ${line}`);
      const [, id = "", from = "", to = "", kind = ""] = match;
      return { id, kind, range: { from: unitAt(text, Number(from)), to: unitAt(text, Number(to)) } };
    });
}

/** The marks as a `marks` fence writes them. */
export function showMarks(text: string, marks: readonly Mark[]): string {
  return marks
    .map((mark) => `${mark.id} ${charsTo(text, mark.range.from)}..${charsTo(text, mark.range.to)} ${mark.kind}`)
    .join("\n");
}

/**
 * The directives a look draws, one per line in text order, as a
 * `directives` fence writes them: form, name, range in characters, then the
 * label in brackets, `#id`, each `.class` and each `key="value"`.
 */
export function showDirectives(text: string, look: Look): string {
  const found = look.markers.flatMap((marker) => {
    const glyph = marker.glyph;
    if (glyph?.kind === "directive") return [glyph.directive];
    if (glyph?.kind === "block" && glyph.block.kind === "directive") return [glyph.block.directive];
    return [];
  });
  found.sort((a, b) => a.range.from - b.range.from);
  const quoted = (value: string) =>
    value.replaceAll("\\", "\\\\").replaceAll('"', '\\"').replaceAll("\n", "\\n");
  const lines: string[] = [];
  let last: Range | undefined;
  for (const directive of found) {
    const { from, to } = directive.range;
    if (last && last.from === from && last.to === to) continue;
    last = directive.range;
    let line = `${directive.form} ${directive.name} ${charsTo(text, from)}..${charsTo(text, to)}`;
    if (directive.label) line += ` [${directive.label.text}]`;
    const { id, classes, pairs } = directive.attributes;
    if (id !== null) line += ` #${id}`;
    for (const name of classes) line += ` .${name}`;
    for (const [key, value] of pairs) line += ` ${key}="${quoted(value)}"`;
    lines.push(line);
  }
  return lines.join("\n");
}

/**
 * A `mark` line of a `keys` fence: `mark id kind text`, with quotes keeping
 * spaces at the text's ends.
 */
export function readMarkKey(line: string): { id: string; kind: string; text: string } | undefined {
  if (!line.startsWith("mark ")) return undefined;
  const match = /^mark (\S+) (\S+) (.+)$/.exec(line);
  if (!match) throw new Error(`a mark to insert it can't read: ${line}`);
  const [, id = "", kind = "", raw = ""] = match;
  const text = raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"') ? raw.slice(1, -1) : raw;
  return { id, kind, text };
}
