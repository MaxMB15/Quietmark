// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// The plugin's state and how commands reach the core. The core is one
// mutable document per editor, which the plugin keeps in step with the
// editor's document. States are values and the core isn't, so the plugin
// notes which document the core holds, and anything that finds the core
// holding another one gives it the text again before asking it anything.

import type { Document, Options, Range } from "quietmark";
import type { Node } from "prosemirror-model";
import { type EditorState, PluginKey } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import type { BlockDecorations } from "./decorations.js";
import type { Block, DrawContext, Highlight } from "./draw.js";
import { offsetAt, textOf } from "./schema.js";
import type { DrawHooks } from "./widgets.js";

/** How the editor draws and what it does. */
export interface QuietmarkOptions extends DrawHooks {
  /** What the look draws; the note preset by default. */
  options?: Partial<Options> | undefined;
  /** Colours a fence's code, by the language it names. */
  highlight?: Highlight | undefined;
  /**
   * Opens a link the user Command-clicked, or Control-clicked off a Mac.
   * Returning `false` leaves the click to the editor. Without it, web and
   * mail addresses open in a new window and nothing else opens.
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
  context: DrawContext;
}

/** What a transaction can tell the plugin through its meta. */
export interface QuietmarkMeta {
  held?: boolean;
  focused?: boolean;
  reading?: boolean;
  /** New look options, which draw everything again. */
  options?: Partial<Options>;
}

export const quietmarkKey = new PluginKey<QuietmarkState>("quietmark");

/** The core for `state`, holding `state`'s text, or undefined without the plugin. */
export function coreOf(state: EditorState): Document | undefined {
  const drawn = quietmarkKey.getState(state);
  if (!drawn) return undefined;
  if (drawn.head.doc !== state.doc) {
    drawn.core.setText(textOf(state.doc));
    drawn.head.doc = state.doc;
  }
  return drawn.core;
}

/** The selection as text offsets. */
export function selectionOf(state: EditorState): Range {
  const { doc, selection } = state;
  return { from: offsetAt(doc, selection.from, "down"), to: offsetAt(doc, selection.to, "up") };
}
