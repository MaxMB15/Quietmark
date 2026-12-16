// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// The corpus's cases, read when the site is built, for CorpusCases.vue to
// show. The same files are the tests every platform runs, so what the
// pages show is what the editors do.

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename } from "node:path";
import { defineLoader } from "vitepress";
import { initSync, messageOptions, noteOptions, type Options, type Range } from "@quietmark/core";
import { carets, parse, readOptions } from "../packages/core/test/corpus.js";

/** A step a page shows: the text with its caret, or keys pressed in it. */
export type Shown = { kind: "text"; text: string; selection: Range } | { kind: "keys"; keys: string[] };

export interface Case {
  name: string;
  options: Options;
  steps: Shown[];
}

/** One corpus file: its title, what it says first, and its cases. */
export interface Group {
  id: string;
  title: string;
  cases: Case[];
}

declare const data: Group[];
export { data };

export default defineLoader({
  watch: ["../corpus/look/*.md", "../corpus/edit/*.md"],
  load(files): Group[] {
    const wasm = createRequire(import.meta.url).resolve("@quietmark/core/quietmark_bg.wasm");
    initSync(readFileSync(wasm));
    const presets = { note: noteOptions(), message: messageOptions() };
    return files.map((file) => {
      const source = readFileSync(file, "utf8");
      const cases = parse(source, basename(file)).map((each): Case => {
        let options = presets.note;
        const steps: Shown[] = [];
        for (const { kind, body } of each.steps) {
          if (kind === "options") options = readOptions(body, presets);
          else if (kind === "text" || kind === "expect") steps.push({ kind: "text", ...carets(body) });
          else if (kind === "keys") steps.push({ kind: "keys", keys: body.split("\n").filter(Boolean) });
        }
        return { name: each.name, options, steps };
      });
      const title = /^# (.+)$/m.exec(source)?.[1] ?? basename(file);
      return { id: basename(file, ".md"), title, cases };
    });
  },
});
