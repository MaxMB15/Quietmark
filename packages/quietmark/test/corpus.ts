// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// Reads the corpus, the Markdown files under corpus/ at the repository's
// top, as the Rust runner does. corpus/README.md says how a case is
// written. Offsets here are UTF-16, as the binding counts them.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import type { BlockRule, Directive, Form, Look, Mark, Options, Range } from "../src/index.js";

// A path, not a URL: under jsdom the page's URL class isn't the one Node's
// path calls accept.
export const CORPUS = join(dirname(fileURLToPath(import.meta.url)), "../../../corpus");
const CARET = "‸";
const KINDS = ["options", "text", "view", "keys", "expect", "marks", "directives"];

/** The views a case can name as not passing yet, on a `Pending:` line. */
export type ViewName = "web" | "apple" | "android";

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
  /** The views its prose names on a `Pending:` line, which skip it. */
  pending: ViewName[];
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
      cases.push({ file, name: line.slice(3).trim(), steps: [], pending: [] });
      continue;
    }
    if (line.startsWith("Pending:")) {
      const last = cases.at(-1);
      if (!last) throw new Error(`corpus/${file}:${index + 1}: a Pending line before any case`);
      for (const word of line.slice("Pending:".length).split(",")) {
        const name = word.trim();
        if (name !== "web" && name !== "apple" && name !== "android") {
          throw new Error(`corpus/${file}:${index + 1}: a view it doesn't know: ${name}`);
        }
        last.pending.push(name);
      }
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
      const [name = "", ...words] = rest.split(/\s+/);
      const forms = words.map((form) => {
        if (form === "container" || form === "leaf" || form === "text") return form satisfies Form;
        throw new Error(`a directive form it doesn't know: ${form}`);
      });
      if (forms.length === 0) options.blocks.push({ directive: name });
      else options.directives.push({ name, forms });
    }
    else if (word === "max_block" && /^\d+$/.test(rest)) options.maxBlock = Number(rest);
    else if (switches[word] && on !== undefined) {
      (options as unknown as Record<string, boolean>)[switches[word]] = on;
    } else throw new Error(`an option it doesn't know: ${line}`);
  }
  return options;
}

/** The UTF-16 offset of each character's start in `text`, and its end. */
function charStarts(text: string): number[] {
  const starts: number[] = [];
  for (let at = 0; at < text.length; ) {
    starts.push(at);
    const code = text.codePointAt(at) ?? 0;
    at += code > 0xffff ? 2 : 1;
  }
  starts.push(text.length);
  return starts;
}

/** The marks a `marks` fence sets, one per line as `id from..to kind`, counting characters. */
export function readMarks(text: string, body: string): Mark[] {
  const starts = charStarts(text);
  const unit = (at: string) => {
    const offset = /^\d+$/.test(at) ? starts[Number(at)] : undefined;
    if (offset === undefined) throw new Error(`a mark's end it can't read: ${at}`);
    return offset;
  };
  const marks: Mark[] = [];
  for (const raw of body.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const [id, range, kind, ...extra] = line.split(/\s+/);
    const [from, to, ...more] = range?.split("..") ?? [];
    if (!id || !kind || extra.length > 0 || from === undefined || to === undefined || more.length > 0) {
      throw new Error(`a mark it can't read: ${line}`);
    }
    marks.push({ id, range: { from: unit(from), to: unit(to) }, kind });
  }
  return marks;
}

/** The marks as a `marks` fence writes them. */
export function showMarks(text: string, marks: readonly Mark[]): string {
  const chars = (at: number) => [...text.slice(0, at)].length;
  return marks.map((mark) => `${mark.id} ${chars(mark.range.from)}..${chars(mark.range.to)} ${mark.kind}`).join("\n");
}

/**
 * The directives a look draws, one per line in text order, as a
 * `directives` fence writes them: form, name, range in characters, then the
 * label in brackets, `#id`, each `.class` and each `key="value"`.
 */
export function showDirectives(text: string, look: Look): string {
  const found: Directive[] = [];
  for (const { glyph } of look.markers) {
    if (glyph?.kind === "directive") found.push(glyph.directive);
    else if (glyph?.kind === "block" && glyph.block.kind === "directive") found.push(glyph.block.directive);
  }
  found.sort((a, b) => a.range.from - b.range.from);
  const chars = (at: number) => [...text.slice(0, at)].length;
  const quoted = (value: string) => value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n");
  return found
    .filter((directive, index) => {
      const before = found[index - 1]?.range;
      return !before || before.from !== directive.range.from || before.to !== directive.range.to;
    })
    .map((directive) => {
      const { form, name, range, label, attributes } = directive;
      let line = `${form} ${name} ${chars(range.from)}..${chars(range.to)}`;
      if (label) line += ` [${label.text}]`;
      if (attributes.id != null) line += ` #${attributes.id}`;
      for (const name of attributes.classes) line += ` .${name}`;
      for (const [key, value] of attributes.pairs) line += ` ${key}="${quoted(value)}"`;
      return line;
    })
    .join("\n");
}

/**
 * A `mark` line of a `keys` fence: `mark id kind text`, with quotes keeping
 * spaces at the text's ends.
 */
export function readMarkKey(line: string): { id: string; kind: string; text: string } | undefined {
  if (!line.startsWith("mark ")) return undefined;
  const [id, kind, ...rest] = line.slice(5).split(" ");
  let text = rest.join(" ");
  if (!id || !kind || !text) throw new Error(`a mark to insert it can't read: ${line}`);
  if (text.length >= 2 && text.startsWith('"') && text.endsWith('"')) text = text.slice(1, -1);
  return { id, kind, text };
}

// A character that styles nothing, as the core reads a mark's text.
const MASK = "\u0001";

/**
 * What `view` shows of a text with marks: the view of the text with each
 * mark's characters but its line breaks masked, as the core reads it, then
 * those characters put back. A mark never hides or draws, so its masked
 * characters show in order. Each UTF-16 unit is masked on its own, which
 * keeps every offset where it was.
 */
export function markedView(
  text: string,
  selection: Range,
  marks: readonly Mark[],
  view: (text: string, selection: Range) => string,
): string {
  if (marks.length === 0) return view(text, selection);
  const units = text.split("");
  const hidden: string[] = [];
  for (const { range } of marks) {
    for (let at = range.from; at < range.to; at++) {
      const unit = units[at] ?? "";
      if (unit === "\n" || unit === "\r") continue;
      hidden.push(unit);
      units[at] = MASK;
    }
  }
  const shown = view(units.join(""), selection);
  let next = 0;
  return shown.replace(/\u0001/g, () => hidden[next++] ?? MASK);
}
