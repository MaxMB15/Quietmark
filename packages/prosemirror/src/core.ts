// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// The plugin's state and how commands reach the core. The core is one
// mutable document per editor, which the plugin keeps in step with the
// editor's document. States are values and the core isn't, so the plugin
// notes which document the core holds, and anything that finds the core
// holding another one gives it the text again before asking it anything.

import type { DirectiveRule, Document, Mark, Options, Range } from "@quietmark/core";
import type { Node } from "prosemirror-model";
import { type EditorState, PluginKey } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import type { BlockDecorations } from "./decorations.js";
import type { DirectiveSpec } from "./directives.js";
import type { Block, DrawContext, Highlight, MarkStyles } from "./draw.js";
import type { MarksRecord } from "./history.js";
import { offsetAt, textOf } from "./schema.js";
import type { DrawHooks } from "./widgets.js";

/** How the editor draws and what it does. */
export interface QuietmarkOptions extends DrawHooks {
  /** What the look draws; the note preset by default. */
  options?: Partial<Options> | undefined;
  /** Colors a fence's code, by the language it names. */
  highlight?: Highlight | undefined;
  /**
   * What a click on a link does. With `"open"`, the default, a plain click
   * opens it, and with the open key down a click puts the caret in it as it
   * would in text. The open key is Command on a Mac and Control elsewhere.
   * With `"edit"` a click puts the caret in it, and the open key and a click
   * open it. A link being edited takes clicks as `"edit"` does in either
   * mode. That's a link the selection touches, so its brackets and address
   * show. A read-only editor opens a link on a plain click in either mode.
   */
  linkClick?: LinkClick | undefined;
  /**
   * Opens a link the user clicked. With `linkClick: "open"` it runs when a
   * plain click on a link lets go. With `"edit"`, and for a link being
   * edited in either mode, it runs when a press with the open key goes
   * down. In a read-only editor it runs for either click. Returning `false`
   * leaves the click to the editor, which puts the caret there. Without it,
   * web and mail addresses open in a new window and nothing else opens.
   */
  onLinkClick?: ((url: string, event: MouseEvent, view: EditorView) => boolean | void) | undefined;
  /** Whether Tab and Shift-Tab stay in the editor to indent. On by default. */
  tab?: boolean | undefined;
  /**
   * How long markers stay as they were after a press lets go, in
   * milliseconds, so a click that focuses the editor doesn't shift the
   * text under the pointer. 250 by default.
   */
  heldMs?: number | undefined;
  /**
   * Directives the app draws. Each one's name and forms join the look's
   * `directives`, and only these draw; any other directive stays source.
   */
  directives?: readonly DirectiveSpec[] | undefined;
  /** The marks the text starts with. `setMarks` replaces them later. */
  marks?: readonly Mark[] | undefined;
  /** How each kind of mark looks. A kind left out draws with `.qm-mark` alone. */
  markStyles?: MarkStyles | undefined;
  /**
   * The text or its marks changed through an edit: typing, a key, a paste,
   * undo or redo, `insertMark`. Setting text or marks with `setMarkdown` or
   * `setMarks` says nothing.
   */
  onChange?: ((change: QuietmarkChange) => void) | undefined;
  /**
   * The selection moved, as text offsets. After an edit it comes once,
   * after `onChange`, and only if the selection moved.
   */
  onSelectionChange?: ((selection: Range) => void) | undefined;
}

/**
 * What a plain click on a link does. `"open"` opens it and `"edit"` puts the
 * caret in it. The open key and a click do the other.
 */
export type LinkClick = "open" | "edit";

/** What `onChange` reports: the whole text and its marks after the edit. */
export interface QuietmarkChange {
  text: string;
  marks: Mark[];
}

/** What the plugin knows about an editor's state. */
export interface QuietmarkState {
  core: Document;
  /** Which document the core holds now. Shared by every state of one editor. */
  head: { doc: Node };
  blocks: readonly Block[];
  decorations: BlockDecorations;
  /** The selection the drawing shows, as text offsets, or none. */
  selection: Range | null;
  /** A press is down, so markers stay as they were until it lets go. */
  held: boolean;
  focused: boolean;
  /** The editor is read-only, so everything draws as it reads. */
  reading: boolean;
  /** What a click on a link does now. */
  linkClick: LinkClick;
  context: DrawContext;
  /** The marks, in text order, where edits have moved them. */
  marks: readonly Mark[];
  /** What's left of marks an edit reached into, which goes next. */
  trim: readonly Range[];
  /** What edits did to the marks, which goes into the history next. */
  record: MarksRecord | null;
  /** The last change came from the app, not the user, so it says nothing. */
  quiet: boolean;
}

/** What a transaction can tell the plugin through its meta. */
export interface QuietmarkMeta {
  held?: boolean;
  focused?: boolean;
  reading?: boolean;
  /** New look options, which draw everything again. */
  options?: Partial<Options>;
  /** What a click on a link does from now on. */
  linkClick?: LinkClick;
  /** The change came from the app: no events report it. */
  quiet?: boolean;
  /** Every mark, replacing the ones there were. */
  marks?: readonly Mark[];
  /** A mark to add, its range in the text after the transaction. */
  mark?: Mark;
  /**
   * The plugin's own follow-up to an edit: it notes in the history what the
   * edit did to the marks, and takes away what the edit left of the marks it
   * reached into.
   */
  followUp?: boolean;
}

export const quietmarkKey = new PluginKey<QuietmarkState>("quietmark");

/** The core for `state`, holding `state`'s text, or undefined without the plugin. */
export function coreOf(state: EditorState): Document | undefined {
  const drawn = quietmarkKey.getState(state);
  if (!drawn) return undefined;
  syncCore(drawn, state.doc);
  return drawn.core;
}

/** Gives the core `doc`'s text and `drawn`'s marks, unless it holds them. */
export function syncCore(drawn: QuietmarkState, doc: Node): void {
  if (drawn.head.doc === doc) return;
  drawn.core.setText(textOf(doc));
  // Setting the text clears the marks.
  if (drawn.marks.length > 0) drawn.core.setMarks([...drawn.marks]);
  drawn.head.doc = doc;
}

/**
 * The look's options with the app's directives joined to `directives`. A
 * spec's rule stands over a rule of the same name in `options`.
 */
export function withDirectives(
  options: Partial<Options> | undefined,
  specs: readonly DirectiveSpec[],
): Partial<Options> | undefined {
  if (specs.length === 0) return options;
  const named = new Set(specs.map((spec) => spec.name));
  const directives: DirectiveRule[] = (options?.directives ?? []).filter((rule) => !named.has(rule.name));
  for (const spec of specs) directives.push({ name: spec.name, forms: [...spec.forms] });
  return { ...options, directives };
}

/** The selection as text offsets. */
export function selectionOf(state: EditorState): Range {
  const { doc, selection } = state;
  return { from: offsetAt(doc, selection.from, "down"), to: offsetAt(doc, selection.to, "up") };
}
