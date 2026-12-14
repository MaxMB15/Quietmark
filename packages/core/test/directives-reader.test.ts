// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// The directives the core finds, checked against the ones
// micromark-extension-directive finds, which is what remark-directive reads
// a saved page with. Each corpus case with a `directives` fence and a
// generated set of texts go through both, with every name in them
// registered in every form, and the two must agree on each directive's
// form, name, range, label and attributes.
//
// The core differs from the reader in these ways, and what they touch is
// left out of what it must find:
//
// - A text directive that runs over lines stays text.
// - A leaf directive in a list item or a quote stays text, as other blocks
//   drawn whole do, and so does a container in one, or in a container.
// - A container comes from the text's lines, so one with no closing line
//   stays text rather than taking in all the rest, and the Markdown around
//   it reads as if its fence lines were a paragraph's. Text and leaf
//   directives are checked against the reader with no containers, which
//   reads the same way; the two readers differ only where a list or a
//   quote around a container's fences would go on differently.
// - A container's fences start their lines, and a closing line closes the
//   innermost container it can, while a line in code is code. The reader
//   takes fences after up to three spaces or in a list item, and closes
//   the outermost container it can on any line, ending what it holds. So
//   containers are checked up to the first that has an indented fence or
//   holds one that never closes, and the generated texts put no code in a
//   container.
// - A container with no label, no attributes and nothing in it stays text.
// - A line with no pipe right after a table can read on as a paragraph,
//   where the reader takes it as a row, which is the Markdown reader's and
//   not about directives. The generated texts end a table with a blank
//   line.
// - A directive inside the label or attributes of a text or leaf directive
//   that draws draws as part of it.
//
// A leaf or container below the top, and the containers from where the two
// close them differently, are said when left out: a corpus case that has
// one gets a skipped test naming it, and the generated texts print how many
// have one, with some of their seeds.

import { directiveFromMarkdown } from "mdast-util-directive";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { parse, postprocess, preprocess } from "micromark";
import { directive } from "micromark-extension-directive";
import { gfm } from "micromark-extension-gfm";
import type { Extension } from "micromark-util-types";
import { describe, expect, it } from "vitest";
import "./setup.js";
import { type Directive, type Form, type Look, look } from "../src/index.js";
import { carets, corpusCases } from "./corpus.js";

/** A directive as both sides say it, offsets in UTF-16 units. */
interface Found {
  form: Form;
  name: string;
  from: number;
  to: number;
  label: [number, number] | null;
  attributes: Record<string, string>;
}

/** A directive the reader finds, and where in the tree it is. */
interface Read extends Found {
  /** Its parent's node type, `root` at the top. */
  parent: string;
  /** A container with its closing line. */
  closed: boolean;
  /** It has braces for attributes, empty or not. */
  braces: boolean;
  /** A container with a fence in it that starts past the start of its line. */
  indented: boolean;
}

const FORMS: Record<string, Form> = {
  containerDirective: "container",
  leafDirective: "leaf",
  textDirective: "text",
};

const TOKENS = new Set(["directiveContainer", "directiveLeaf", "directiveText"]);
const LABELS = new Set(["directiveContainerLabel", "directiveLeafLabel", "directiveTextLabel"]);
const BRACES = new Set([
  "directiveContainerAttributes",
  "directiveLeafAttributes",
  "directiveTextAttributes",
]);

/** The reader, and the reader with no containers, which are its one concrete construct. */
const WITH_CONTAINERS: Extension = directive();
const WITHOUT_CONTAINERS: Extension = {
  text: WITH_CONTAINERS.text,
  flow: Object.fromEntries(
    Object.entries(WITH_CONTAINERS.flow ?? {}).map(([code, constructs]) => [
      code,
      [constructs ?? []].flat().filter((construct) => !construct.concrete),
    ]),
  ),
};

/** The part of a tree node read here. */
interface Node {
  type: string;
  name?: string;
  attributes?: Record<string, string | null | undefined> | null;
  position?: { start: { offset?: number }; end: { offset?: number } };
  children?: Node[];
}

/** What the reader finds, read with `extension`. */
function read(text: string, extension: Extension): Read[] {
  const tree = fromMarkdown(text, {
    extensions: [gfm(), extension],
    mdastExtensions: [gfmFromMarkdown(), directiveFromMarkdown()],
  });
  // The tree keeps no label's place, so labels come from the tokens, each
  // from just inside its brackets, by the offset its directive starts at.
  // A container's tokens say whether it has its closing line.
  const labels = new Map<number, [number, number]>();
  const fences = new Map<number, number>();
  const braces = new Set<number>();
  const starts: number[] = [];
  const events = postprocess(
    parse({ extensions: [gfm(), extension] })
      .document()
      .write(preprocess()(text, undefined, true)),
  );
  const open: number[] = [];
  for (const [kind, token] of events) {
    const at = open.at(-1);
    if (TOKENS.has(token.type)) {
      if (kind === "enter") open.push(token.start.offset);
      else open.pop();
    } else if (kind === "enter" && at !== undefined) {
      if (LABELS.has(token.type) && !labels.has(at)) {
        labels.set(at, [token.start.offset + 1, token.end.offset - 1]);
      }
      if (token.type === "directiveContainerFence") {
        fences.set(at, (fences.get(at) ?? 0) + 1);
        starts.push(token.start.offset);
      }
      if (BRACES.has(token.type)) braces.add(at);
    }
  }
  const found: Read[] = [];
  const visit = (node: Node, parent: string) => {
    const form = FORMS[node.type];
    if (form && node.name !== undefined && node.position) {
      const from = node.position.start.offset ?? 0;
      const to = node.position.end.offset ?? 0;
      found.push({
        form,
        name: node.name,
        from,
        to,
        label: labels.get(from) ?? null,
        attributes: cleaned(node.attributes ?? {}),
        parent,
        closed: fences.get(from) === 2,
        braces: braces.has(from),
        indented: starts.some((at) => from <= at && at < to && at > 0 && text[at - 1] !== "\n"),
      });
    }
    for (const child of node.children ?? []) visit(child, node.type);
  };
  visit(tree as Node, "");
  return found;
}

/** Attributes as the reader keeps them, the classes one word apart. */
function cleaned(attributes: Record<string, string | null | undefined>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(attributes)) {
    if (value === null || value === undefined) continue;
    if (key === "class") {
      const words = value.split(/[\t\n\f\r ]+/).filter(Boolean);
      if (words.length > 0) out.class = words.join(" ");
    } else out[key] = value;
  }
  return out;
}

/** What the core finds with every name in `names` registered in every form. */
function core(text: string, names: Set<string>): Found[] {
  const drawn: Look = look(text, {
    directives: [...names].map((name) => ({ name, forms: ["container", "leaf", "text"] })),
  });
  const found = new Map<string, Found>();
  const add = (directive: Directive) => {
    const { id, classes, pairs } = directive.attributes;
    const attributes: Record<string, string> = {};
    for (const [key, value] of pairs) attributes[key] = value;
    if (id !== null) attributes.id = id;
    if (classes.length > 0) attributes.class = classes.join(" ");
    const { from, to } = directive.range;
    found.set(`${from}:${to}`, {
      form: directive.form,
      name: directive.name,
      from,
      to,
      label: directive.label ? [directive.label.range.from, directive.label.range.to] : null,
      attributes: Object.fromEntries(Object.entries(attributes).sort()),
    });
  };
  for (const marker of drawn.markers) {
    const glyph = marker.glyph;
    if (glyph?.kind === "directive") add(glyph.directive);
    if (glyph?.kind === "block" && glyph.block.kind === "directive") add(glyph.block.directive);
  }
  return [...found.values()].sort((a, b) => a.from - b.from || a.to - b.to);
}

/**
 * Every word after a colon, which may be a directive's name: it starts with
 * neither white space nor punctuation, and holds those only as `-` and `_`.
 */
function names(text: string): Set<string> {
  const words = [...text.matchAll(/:([^\s\p{P}\p{S}][^\s\p{P}\p{S}]*(?:[-_]+[^\s\p{P}\p{S}]+)*)/gu)];
  return new Set(words.map((match) => match[1] as string));
}

function sorted(found: Found[]): Found[] {
  return found.map((one) => ({
    ...one,
    attributes: Object.fromEntries(Object.entries(one.attributes).sort()),
  }));
}

/** A small seeded generator, so a failure names a text that comes back. */
function random(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
  return <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)] as T;
}

const NAMES = ["a", "abbr", "note-1", "x_y", "Tip", "1x"];
const LABEL_TEXTS = [
  "",
  "[]",
  "[word]",
  "[*em* and `code`]",
  "[a [b] c]",
  "[x\\]y]",
  "[:b[c]]",
  "[ spaced ]",
  "[unclosed",
  "[two\nlines]",
];
const ATTRIBUTE_TEXTS = [
  "",
  "{}",
  "{#id}",
  "{.c .d}",
  '{k="v w"}',
  "{k=v}",
  "{k='v'}",
  "{#a #b}",
  '{class="x y" .z}',
  "{k}",
  '{k="&amp;&#65;&#x42;"}',
  "{ k=v  #i }",
  '{k="a\nb"}',
  '{k="open}',
  "{#}",
  "{k=v w=x}",
  "{id=one #two}",
];

function directiveText(pick: ReturnType<typeof random>, colons: string): string {
  return `${colons}${pick(NAMES)}${pick(LABEL_TEXTS)}${pick(ATTRIBUTE_TEXTS)}`;
}

function generated(seed: number): string {
  const pick = random(seed);
  const text = () => directiveText(pick, ":");
  const leaf = () => directiveText(pick, "::");
  const container = () => {
    const fence = pick([":::", "::::"]);
    const close = pick([fence, "::::", "", ":::"]);
    const body = pick(["Body.", `Body with ${text()}.`, leaf(), "- a\n- b", ""]);
    return `${fence}${pick(NAMES)}${pick(LABEL_TEXTS)}${pick(ATTRIBUTE_TEXTS)}\n${body}${close ? `\n${close}` : ""}`;
  };
  const blocks: (() => string)[] = [
    () => `Before ${text()} after.`,
    () => `${text()}${text()}`,
    () => `# A ${text()}`,
    () => `- item ${text()}`,
    () => `> quote ${text()}`,
    () => `| a | b |\n| - | - |\n| ${text()} | c |\n`,
    () => `*em ${text()}*`,
    () => `\`code ${text()}\``,
    () => `\\${text()}`,
    () => `word${text()}`,
    () => `10:30 and Note:this`,
    () => leaf(),
    () => `  ${leaf()}  `,
    () => `- ${leaf()}`,
    () => `> ${leaf()}`,
    // Containers come up least, so they're picked more.
    () => container(),
    () => container(),
    () => container(),
    () => `- ${container().replaceAll("\n", "\n  ")}`,
  ];
  const count = 1 + Math.floor(pick([0, 1, 2]));
  return Array.from({ length: count }, () => pick(blocks)()).join(pick(["\n\n", "\n"]));
}

/** The lines between a closed container's fences. */
function body(text: string, container: Found): string {
  const opened = text.indexOf("\n", container.from) + 1;
  const closing = text.lastIndexOf("\n", container.to - 1) + 1;
  return opened < closing ? text.slice(opened, closing) : "";
}

/** A directive the reader finds and the check leaves out, and why. */
interface Left {
  one: Read;
  why: string;
}

/** Where a leaf or container below the top is, by its parent's node type. */
const PLACES: Record<string, string> = {
  listItem: "in a list item",
  blockquote: "in a quote",
  containerDirective: "in a container",
};

function told({ one, why }: Left): string {
  return `${one.form} ${one.name} at ${one.from}..${one.to} ${why}`;
}

/**
 * What the core should find of what the reader finds, and what of the rest
 * the check leaves out because the two read it differently on purpose: a
 * leaf or a container below the top, which the core leaves as text, and the
 * containers from where the two close them differently.
 */
function wanted(text: string): { found: Found[]; left: Left[] } {
  const all = read(text, WITH_CONTAINERS).filter((one) => one.form === "container");
  const left: Left[] = [];
  // Where the two close containers differently, every container after
  // differs too, so the check stops there.
  const containers: Read[] = [];
  let stopped = false;
  for (const one of all.filter((one) => one.parent === "root")) {
    const holdsOpen = all.some(
      (inner) => !inner.closed && one.from < inner.from && inner.to <= one.to,
    );
    stopped ||= one.indented || holdsOpen;
    if (stopped) left.push({ one, why: "at or past a container the readers close differently" });
    else if (one.closed && (one.label !== null || one.braces || body(text, one).trim() !== "")) {
      containers.push(one);
    }
  }
  const rest = read(text, WITHOUT_CONTAINERS);
  for (const one of [...all, ...rest.filter((one) => one.form === "leaf")]) {
    if (one.parent !== "root") left.push({ one, why: PLACES[one.parent] ?? `in a ${one.parent}` });
  }
  const kept = rest.filter((one) =>
    one.form === "text" ? !text.slice(one.from, one.to).includes("\n") : one.parent === "root",
  );
  const whole = kept.filter((one) => one.form !== "text" || one.label !== null);
  return {
    found: [
      ...containers,
      ...kept.filter((one) => !whole.some((outer) => outer.from < one.from && one.to <= outer.to)),
    ]
      .map(({ parent: _, closed: __, braces: ___, indented: ____, ...one }) => one)
      .sort((a, b) => a.from - b.from || a.to - b.to),
    left: left.sort((a, b) => a.one.from - b.one.from || a.one.to - b.one.to),
  };
}

function compare(text: string) {
  const { found, left } = wanted(text);
  const reader = sorted(found);
  const all = names(text);
  for (const one of reader) all.add(one.name);
  return { reader, core: core(text, all), left };
}

describe("directives as the reader finds them", () => {
  const cases = corpusCases().filter((one) => one.steps.some((step) => step.kind === "directives"));

  it("has corpus cases to check", () => {
    expect(cases.length).toBeGreaterThan(0);
  });

  for (const one of cases) {
    const step = one.steps.find((step) => step.kind === "text");
    if (!step) continue;
    const title = `corpus/${one.file}:${step.line} ${one.name}`;
    const { text } = carets(step.body);
    it(title, () => {
      const { reader, core } = compare(text);
      expect(core, JSON.stringify(text)).toEqual(reader);
    });
    // What the check leaves out shows as a skipped test that names it.
    const { left } = wanted(text);
    if (left.length > 0) it.skip(`${title} leaves out ${left.map(told).join("; ")}`);
  }

  // Each text takes some milliseconds, so a run checks a share of them
  // that CI can afford; QUIETMARK_SEEDS checks more.
  const seeds = Number(process.env.QUIETMARK_SEEDS ?? 1000);

  it(`in ${seeds} generated texts`, { timeout: 120_000 }, () => {
    const failures: string[] = [];
    const forms = { container: 0, leaf: 0, text: 0 };
    const skipped = new Map<string, number[]>();
    for (let seed = 1; seed <= seeds; seed++) {
      const text = generated(seed);
      const { reader, core, left } = compare(text);
      for (const one of reader) forms[one.form]++;
      for (const why of new Set(left.map((one) => one.why))) {
        skipped.set(why, [...(skipped.get(why) ?? []), seed]);
      }
      if (JSON.stringify(reader) !== JSON.stringify(core)) {
        failures.push(
          `seed ${seed}: ${JSON.stringify(text)}\n  reader: ${JSON.stringify(reader)}\n  core:   ${JSON.stringify(core)}`,
        );
      }
    }
    // What the check leaves out is said rather than passed over.
    for (const [why, at] of skipped) {
      const some = at.slice(0, 5).join(", ") + (at.length > 5 ? " and more" : "");
      console.info(`${at.length} of ${seeds} texts have a directive ${why}, left out: seeds ${some}`);
    }
    expect(failures.slice(0, 20).join("\n"), `${failures.length} texts differ`).toBe("");
    // Every form turns up often enough that agreeing means something.
    for (const count of Object.values(forms)) expect(count).toBeGreaterThan(seeds / 20);
  });
});
