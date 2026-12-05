// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// Every offset counts UTF-16 code units, as a JavaScript string does.

import type { ColorValue, ViewProps } from "react-native";

import type { Range } from "./data";
import type { DirectiveSpec } from "./directives";

/** A run of the text, from `start` up to but not including `end`. */
export interface Selection {
  start: number;
  end: number;
}

/** A block the app draws itself: `{ fence: "mermaid" }` or `{ directive: "note" }`. */
export type BlockRule = { fence: string } | { directive: string };

/** What the editor draws, on top of a preset. */
export interface EditorOptions {
  /** `note` draws everything; `message` keeps every line in place and only hides markers. */
  preset?: "note" | "message";
  /** Fence lines, a heading's underline and a table's delimiter row fold. */
  foldLines?: boolean;
  /** A list's `-`, `*` or `+` draws as a bullet. */
  bullets?: boolean;
  /** A task's `[ ]` or `[x]` draws as a box, which a tap ticks. */
  tasks?: boolean;
  /** `$x$` and `$$` blocks draw as formulas. */
  math?: boolean;
  /** A picture on a line of its own draws. */
  images?: boolean;
  /** Raw HTML blocks draw as cards. */
  html?: boolean;
  /**
   * Blocks drawn as cards that `onBlockPress` reports. When given, they
   * replace the preset's, which is `[{ fence: "mermaid" }]`.
   */
  blocks?: BlockRule[];
}

export type QuietmarkOptions = "note" | "message" | EditorOptions;

interface PressedBlockBase {
  /** What it draws from, such as the formula without its `$$` lines. */
  source: string;
  /** The block's whole text. */
  range: Selection;
  /** Its first line, from 0. */
  first: number;
  /** Its last line. */
  last: number;
  /** Where the caret goes to edit it. */
  caret: number;
}

/** A block drawn whole that was pressed. */
export type PressedBlock = PressedBlockBase &
  (
    | { kind: "math" }
    | { kind: "image"; url: string; alt: string }
    | { kind: "callout"; callout: string }
    | { kind: "html" }
    | { kind: "fence"; info: string }
    | { kind: "directive"; name: string; attributes: string }
  );

/**
 * A run of the text the editor keeps whole, such as a mention or a file
 * the app put there. The caret steps over it in one move, an edit that
 * reaches into it takes all of it, and it moves with the text around it.
 * Its text reads as plain, so Markdown inside it doesn't draw. The app
 * says what it is with `kind`, and how it looks with `markStyles`.
 */
export interface Mark {
  id: string;
  kind: string;
  range: Range;
}

/** How a kind of mark draws. Neither color changes the text's size. */
export interface MarkStyle {
  /** A fill behind the mark's text. */
  background?: ColorValue;
  /** The mark's text. */
  foreground?: ColorValue;
  /** The fill's corner radius. 0 by default. */
  radius?: number;
}

/** What `onChange` reports: the text and its marks after an edit. */
export interface TextChange {
  text: string;
  marks: Mark[];
}

export interface ContentSize {
  width: number;
  height: number;
}

export interface ContentInset {
  top?: number;
  left?: number;
  bottom?: number;
  right?: number;
}

/**
 * Colors and sizes. Anything left out keeps its default, which follows
 * light and dark mode. A plain color stays the same in both; use
 * `DynamicColorIOS` or `PlatformColor` for one that changes. Android has
 * no `DynamicColorIOS`: a `PlatformColor` naming a resource or theme
 * attribute that differs at night follows the mode there, or pass a
 * different theme when `useColorScheme` changes.
 */
export interface QuietmarkTheme {
  /** Body text size before the system's text size scales it. 17 by default. */
  baseFontSize?: number;
  /** How much taller than the font a line is. 1.3 by default. */
  lineHeightMultiple?: number;
  text?: ColorValue;
  /** Syntax that shows while the caret is on it, and list numbers. */
  syntax?: ColorValue;
  secondaryText?: ColorValue;
  placeholder?: ColorValue;
  link?: ColorValue;
  /** Ticked task boxes, and callouts without a tint of their own. */
  accent?: ColorValue;
  codeBackground?: ColorValue;
  inlineCodeBackground?: ColorValue;
  quoteBar?: ColorValue;
  rule?: ColorValue;
  tableGrid?: ColorValue;
  tableHeaderBackground?: ColorValue;
  cardBackground?: ColorValue;
  cardBorder?: ColorValue;
  /** Text in a `<mark>` tag. */
  highlight?: ColorValue;
  /** Callout tints by kind, such as `{ note: "#2f6fde" }`. */
  calloutTints?: Record<string, ColorValue>;
}

export interface QuietmarkEditorProps
  extends Omit<ViewProps, "onFocus" | "onBlur" | "onFocusCapture" | "onBlurCapture"> {
  /** The starting text, for an editor that keeps its own. */
  defaultValue?: string;
  /**
   * The text, for an editor the app controls. Set it from `onChangeText`;
   * a value that differs from what the editor shows replaces it. That
   * calls only `onSelectionChange`, and only if the caret moved.
   */
  value?: string;
  /**
   * The marks, for an editor whose marks the app controls. Set them from
   * `onChange`. Marks that differ from what the editor holds replace its
   * own, and setting them calls nothing, though a caret inside a new mark
   * moves to its nearer edge. A mark that is empty, off the text or
   * overlaps an earlier one is left out.
   */
  marks?: Mark[];
  /** The starting marks, with `defaultValue`, for an editor that keeps its own. */
  defaultMarks?: Mark[];
  /** How marks draw, by kind. A kind left out draws as the text around it. */
  markStyles?: Record<string, MarkStyle>;
  /** `note` by default. */
  options?: QuietmarkOptions;
  /** True by default. */
  editable?: boolean;
  placeholder?: string;
  autoFocus?: boolean;
  /**
   * True by default. Without scrolling the editor grows to fit its text,
   * as a message box does.
   */
  scrollEnabled?: boolean;
  /**
   * Space around the text, inside the scrolling area. Text starts at its
   * edge, so a title with the same padding lines up with it.
   */
  contentInset?: ContentInset;
  theme?: QuietmarkTheme;
  /**
   * Whether pressing a block drawn whole puts the caret in it to edit its
   * source. True by default.
   */
  editBlockOnPress?: boolean;
  /** Where relative image addresses resolve from. */
  imageBaseUrl?: string;
  /**
   * Folders that images may load from as files, as paths or `file://`
   * addresses. Only https images load otherwise.
   */
  allowedImageDirectories?: string[];
  /**
   * Directives the app draws with its own views, made with
   * `defineDirective`. A name or form not listed stays source.
   */
  directives?: readonly DirectiveSpec[];

  /**
   * An edit changed the text: the user's, or `setText`, `insertText` or
   * `insertMark`. It comes before `onChangeText` and before the
   * selection the edit moved.
   */
  onChange?: (change: TextChange) => void;
  onChangeText?: (text: string) => void;
  onSelectionChange?: (selection: Selection) => void;
  /** A block drawn whole was pressed. */
  onBlockPress?: (block: PressedBlock) => void;
  /**
   * A link was pressed. Without this, web and mail links open in the
   * system; with it, the app decides.
   */
  onLinkPress?: (link: { url: string }) => void;
  onFocus?: () => void;
  onBlur?: () => void;
  onContentSizeChange?: (size: ContentSize) => void;
}

/** What a ref to the editor can do. Each call finishes on the main thread. */
export interface QuietmarkEditorRef {
  focus(): Promise<void>;
  blur(): Promise<void>;
  /** The text as it is now. */
  getText(): Promise<string>;
  /** Replaces the text and clears undo. `onChangeText` reports it. */
  setText(text: string): Promise<void>;
  /** Inserts at the selection as typing would, so it undoes. */
  insertText(text: string): Promise<void>;
  /** Selects from `start` to `end`, or puts the caret at `start`. */
  setSelection(start: number, end?: number): Promise<void>;
  /**
   * Puts `text` in place of the selection as one mark, and the caret
   * after it, as one undo step. A mark the selection reaches into goes
   * whole. `onChange` reports it, then `onSelectionChange`. Empty text
   * does nothing.
   */
  insertMark(mark: { id: string; kind: string; text: string }): Promise<void>;
  /**
   * Replaces the marks, keeping the text and undo. Calls nothing. An app
   * that sets the `marks` prop changes the prop instead, so the editor
   * and the app hold the same marks.
   */
  setMarks(marks: Mark[]): Promise<void>;
}
