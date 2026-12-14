// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// The shapes the core hands a page. Every offset counts UTF-16 code units,
// as a JavaScript string does, and every line counts from 0.

/** A run of the text, from `from` up to but not including `to`. */
export interface Range {
  from: number;
  to: number;
}

/**
 * An inline style. `tag` is what a paired HTML tag such as `<kbd>` holds,
 * with the tag's name in the span's `tag`.
 */
export type SpanStyle =
  | "strong"
  | "emphasis"
  | "strike"
  | "code"
  | "link"
  | "done"
  | "comment"
  | "tag";

export interface Span {
  range: Range;
  style: SpanStyle;
  /** The tag's name, for a `tag` span. */
  tag?: string;
}

/** A line of a fence or a formula block. */
export interface CodeLine {
  first: boolean;
  last: boolean;
  /** One of the block's own fence lines, not its code. */
  fence: boolean;
}

/** A line's block style. A line can be in a quote and a fence at once. */
export interface LineLook {
  line: number;
  /** A heading's level as written, 1 through 6. */
  heading?: number;
  /** How many quotes deep the line is. */
  quote: number;
  code?: CodeLine;
  /** A thematic break on a line of its own. */
  rule: boolean;
  /** A ticked task's line. */
  taskDone: boolean;
  /** A callout's kind in lower case, such as `note` for `> [!NOTE]`. */
  callout?: string;
  table: boolean;
}

interface DrawnBlockBase {
  /** What it draws from, such as the formula without its `$$` lines. */
  source: string;
  /** Its first line. */
  first: number;
  /** Its last line. */
  last: number;
  /** Where the caret goes to edit it. */
  caret: number;
}

/** A block on lines of its own, drawn whole while the selection is off it. */
export type DrawnBlock = DrawnBlockBase &
  (
    | { kind: "math" }
    | { kind: "image"; url: string; alt: string }
    | { kind: "callout"; callout: string }
    | { kind: "html" }
    | { kind: "fence"; info: string }
    | {
        kind: "directive";
        directive: Directive;
        /** @deprecated Read `directive.name`. */
        name: string;
        /** @deprecated What followed the name; read `directive` instead. */
        attributes: string;
      }
  );

/** Where a directive stands: `:::name` around lines, `::name` on a line, `:name` in one. */
export type Form = "container" | "leaf" | "text";

/** `{#id .class key=value}`, read the way remark-directive reads it. */
export interface Attributes {
  id: string | null;
  classes: string[];
  /** Every other key, in source order. A later key repeats over an earlier one. */
  pairs: [string, string][];
}

/** A directive's `[label]`: its text, and its range inside the brackets. */
export interface Labeled {
  text: string;
  range: Range;
}

/** @deprecated Use Labeled. */
export type Labelled = Labeled;

/** A directive the app registered, read whole. */
export interface Directive {
  name: string;
  form: Form;
  /** All of it, from its first colon. */
  range: Range;
  label: Labeled | null;
  attributes: Attributes;
  /** Its `{attributes}` as written, braces and all, or empty. */
  rawAttributes: string;
  /** A container's lines between its fences. */
  body: Range | null;
  /** Where the caret goes to edit it. */
  caret: number;
}

/** What draws in a hidden marker's place. */
export type Glyph =
  | { kind: "bullet" }
  | { kind: "taskBox"; checked: boolean }
  | { kind: "rule" }
  | { kind: "cellBorder" }
  | { kind: "lineBreak" }
  | { kind: "footnote"; id: string; number: number }
  | { kind: "formula"; source: string }
  | { kind: "block"; block: DrawnBlock }
  | { kind: "directive"; directive: Directive };

/**
 * Syntax that hides while the selection is off `reveal`, and may draw
 * something in its place. With no `reveal` it always shows, as an ordered
 * list's number does.
 */
export interface Marker {
  range: Range;
  reveal?: Range;
  glyph?: Glyph;
  /** A line that folds away while the marker hides. */
  fold?: number;
}

/** A fence's lines, from the first through the last. */
export interface Fence {
  first: number;
  last: number;
}

/** The code of a top-level fence that names its language. */
export interface FenceCode {
  lang: string;
  range: Range;
}

export type Align = "none" | "left" | "center" | "right";

export interface Row {
  range: Range;
  /** Each cell's text without the spaces around it. */
  cells: Range[];
}

/** A table, which a view lays out as a grid around its cells' text. */
export interface Table {
  range: Range;
  align: Align[];
  delimiter: Range;
  /** The header row first. */
  rows: Row[];
}

/** A link: `url` for an inline target, `ref` for a reference link's id. */
export interface Link {
  range: Range;
  url?: string;
  ref?: string;
}

export interface LinkDefinition {
  /** The normalized label a reference matches on. */
  id: string;
  /** The label as written. */
  label: string;
  url: string;
}

export interface NoteDefinition {
  id: string;
  label: string;
}

export interface Definitions {
  links: LinkDefinition[];
  notes: NoteDefinition[];
}

/** How a text looks. Only which markers show depends on the selection. */
export interface Look {
  spans: Span[];
  lines: LineLook[];
  markers: Marker[];
  fences: Fence[];
  code: FenceCode[];
  tables: Table[];
  links: Link[];
  defines: Definitions;
}

/**
 * One block's look. `range` is where the block is in the whole text, and
 * the look counts from the block's start: offsets from `range.from`, lines
 * from `line`.
 */
export interface BlockLook {
  range: Range;
  line: number;
  look: Look;
}

/**
 * Which blocks a change drew differently, by index. The blocks from `at`
 * up to `at + removed` before the change are gone, the ones from `at` up to
 * `at + added` after it stand in their place, and the ones in `reread` kept
 * their text but read differently, or, from `setMarks`, a mark on them came
 * or went.
 */
export interface Changed {
  at: number;
  removed: number;
  added: number;
  reread: number[];
}

/** One replacement, by its range in the text before the edit. */
export interface Change {
  range: Range;
  insert: string;
}

/**
 * What a key does: changes that don't overlap, in text order, and where the
 * selection goes in the text after them.
 */
export interface Edit {
  changes: Change[];
  selection: Range;
}

/** A key that means something in Markdown, or steps over a mark. */
export type Key = "Enter" | "Tab" | "ShiftTab" | "Backspace" | "Delete" | "Left" | "Right";

/**
 * A run of text the app owns, such as a pill for a file or a person. The
 * reader sees it as plain characters, the caret steps over it whole, and an
 * edit that reaches into it removes all of it.
 */
export interface Mark {
  id: string;
  range: Range;
  kind: string;
}

/** A mark to put in place of the selection, with the text it holds. */
export interface NewMark {
  id: string;
  kind: string;
  text: string;
}

/** A directive the app draws, in the forms it draws it in. */
export interface DirectiveRule {
  name: string;
  forms: Form[];
}

/** A block the app draws itself: `{ fence: "mermaid" }` or `{ directive: "note" }`. */
export type BlockRule = { fence: string } | { directive: string };

/** What the look draws. */
export interface Options {
  /** Fence lines, a heading's underline and a table's delimiter row fold. */
  foldLines: boolean;
  /** A list's `-`, `*` or `+` draws as a bullet. */
  bullets: boolean;
  /** A task's `[ ]` or `[x]` draws as a box. */
  tasks: boolean;
  /** `$x$` and `$$` blocks draw as formulas. */
  math: boolean;
  /** A picture on a line of its own draws. */
  images: boolean;
  /** Raw HTML that a rendered reply would draw draws. */
  html: boolean;
  /** Blocks the app draws itself. */
  blocks: BlockRule[];
  /** Directives the app draws. `{ directive: "note" }` in `blocks` is a container rule. */
  directives: DirectiveRule[];
  /**
   * The longest block, in characters, that reads as Markdown. A longer one
   * stays plain, all but a fence it starts with.
   */
  maxBlock: number;
}
