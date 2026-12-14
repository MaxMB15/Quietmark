// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// What a directive's view reads, in the same shapes as on the web, so a
// directive's drawing code reads the same data on both. Every offset
// counts UTF-16 code units, as a JavaScript string does. This file holds
// types only: the web package's tests import it to check the two match.

/** A run of the text, from `from` up to but not including `to`. */
export interface Range {
  from: number;
  to: number;
}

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

/**
 * A directive as the app reads it. Every offset counts from the directive's
 * first character, so `range.from` is 0 and the data stays the same while
 * the text before it changes.
 */
export interface DirectiveData {
  name: string;
  form: Form;
  /** All of it, from its first colon to the end of its closing line. */
  range: Range;
  /** Its `[label]`, or null. */
  label: Labeled | null;
  attributes: Attributes;
  /** Its `{attributes}` as written, braces and all, or empty. */
  rawAttributes: string;
  /** A container's lines between its fences, or null. */
  body: Range | null;
  /** Where the caret goes to edit it. */
  caret: number;
  /** All of it, as written. */
  source: string;
  /** A container's lines between its fences, as written, or null. */
  content: string | null;
}

/** What a directive's view can ask of the editor. */
export interface DirectiveContext {
  /** Puts the caret in the directive, which shows its source. */
  editSource(): void;
  /** Whether the editor is read-only now. */
  readonly readonly: boolean;
}

/**
 * What a press on a directive's view does: `"edit-source"` puts the caret
 * in its source; `"widget"` leaves presses to the view's own controls.
 */
export type DirectivePress = "edit-source" | "widget";
