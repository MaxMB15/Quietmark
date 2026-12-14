// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// The editor behind the component: the ProseMirror view, made once the
// core has loaded, and how each prop and ref method reaches it. React
// renders the element and calls in here from its effects; ProseMirror owns
// everything inside the element.

import { type Mark, messageOptions, type Options } from "@quietmark/core";
import {
  docOf,
  insertMark,
  insertText,
  type LinkClick,
  posAt,
  type QuietmarkChange,
  type QuietmarkMeta,
  type QuietmarkOptions as PluginOptions,
  quietmark,
  quietmarkKey,
  schema,
  selectionOf,
  setMarks,
  sliceOf,
  textLength,
  textOf,
} from "@quietmark/prosemirror";
import { baseKeymap } from "prosemirror-commands";
import { history, redo, undo } from "prosemirror-history";
import { keymap } from "prosemirror-keymap";
import type { Node } from "prosemirror-model";
import { EditorState, type Selection, TextSelection, type Transaction } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { DirectiveHost, specsKey } from "./directives.js";
import { placeholder, setPlaceholder } from "./placeholder.js";
import type { QuietmarkEditorProps, QuietmarkEditorRef, QuietmarkOptions } from "./types.js";

/** What the editor's state holds of the props, to compare new props against. */
interface Applied {
  /** What the plugin reads only when it's made. */
  made: string;
  look: string;
  linkClick: LinkClick;
  placeholder: string;
}

/** The core's options for the `options` prop. A field left out takes the note preset's value. */
export function lookOptions(options: QuietmarkOptions | undefined): Partial<Options> {
  if (options === undefined) return {};
  const { preset, ...fields } = typeof options === "string" ? { preset: options } : options;
  const look: Record<string, unknown> = preset === "message" ? { ...messageOptions() } : {};
  for (const [name, value] of Object.entries(fields)) if (value !== undefined) look[name] = value;
  return look as Partial<Options>;
}

const madeKey = (props: QuietmarkEditorProps): string =>
  JSON.stringify([
    specsKey(props.directives),
    props.markStyles ?? null,
    props.tab ?? true,
    props.highlight !== undefined,
    props.onLinkPress !== undefined,
  ]);

const lookKey = (options: QuietmarkOptions | undefined): string => JSON.stringify(options ?? null);

/** Whether two lists hold the same marks, in any order. */
export function sameMarks(a: readonly Mark[], b: readonly Mark[]): boolean {
  if (a.length !== b.length) return false;
  const sorted = (marks: readonly Mark[]) =>
    [...marks].sort((x, y) => x.range.from - y.range.from || x.range.to - y.range.to);
  const right = sorted(b);
  return sorted(a).every((mark, index) => {
    const other = right[index];
    return (
      other !== undefined &&
      mark.id === other.id &&
      mark.kind === other.kind &&
      mark.range.from === other.range.from &&
      mark.range.to === other.range.to
    );
  });
}

const isHigh = (unit: number) => unit >= 0xd800 && unit <= 0xdbff;
const isLow = (unit: number) => unit >= 0xdc00 && unit <= 0xdfff;

/**
 * The transaction that turns `before` into `after`, replacing only what
 * differs between their common start and end, so the caret keeps its
 * place in the text around the change. A surrogate pair stays whole.
 */
export function replaceText(state: EditorState, before: string, after: string): Transaction {
  const shorter = Math.min(before.length, after.length);
  let start = 0;
  while (start < shorter && before.charCodeAt(start) === after.charCodeAt(start)) start++;
  if (start > 0 && isLow(before.charCodeAt(start)) && isHigh(before.charCodeAt(start - 1))) start--;
  let end = 0;
  while (
    end < shorter - start &&
    before.charCodeAt(before.length - 1 - end) === after.charCodeAt(after.length - 1 - end)
  ) {
    end++;
  }
  if (end > 0 && isLow(before.charCodeAt(before.length - end)) && isHigh(before.charCodeAt(before.length - end - 1))) {
    end--;
  }
  const { doc } = state;
  const insert = sliceOf(after.slice(start, after.length - end), state.schema);
  return state.tr.replace(posAt(doc, start), posAt(doc, before.length - end), insert);
}

export class Controller {
  props: QuietmarkEditorProps = {};
  view: EditorView | null = null;
  readonly directives = new DirectiveHost();
  /** How many edits the app has heard of, so a value from before the latest typing can be told apart. */
  heard = 0;
  /** Renders the component again. */
  rerender: () => void = () => {};
  readonly handle: QuietmarkEditorRef;
  #applied: Applied | null = null;
  /**
   * The state of a view React took down, which comes back if the element
   * does, as in strict mode's second mount or a hidden tree shown again.
   */
  #saved: EditorState | null = null;
  #waiting: (() => void)[] = [];

  constructor() {
    const self = this;
    this.handle = {
      focus: () => this.#act((view) => view.focus(), undefined),
      blur: () => this.#act((view) => view.dom.blur(), undefined),
      getText: () => this.#act((view) => textOf(view.state.doc), this.props.value ?? this.props.defaultValue ?? ""),
      setText: (text) => this.#act((view) => this.#setText(view, text), undefined),
      insertText: (text) =>
        this.#act((view) => {
          insertText(text)(view.state, view.dispatch, view);
        }, undefined),
      setSelection: (start, end = start) => this.#act((view) => select(view, start, end), undefined),
      insertMark: (mark) =>
        this.#act((view) => {
          insertMark(mark)(view.state, view.dispatch, view);
        }, undefined),
      setMarks: (marks) =>
        this.#act((view) => {
          setMarks(marks)(view.state, view.dispatch, view);
        }, undefined),
      get view() {
        return self.view;
      },
    };
  }

  /** Makes the editor in `dom`, the element React rendered. */
  mount(dom: HTMLElement): void {
    const { props } = this;
    const state = this.#saved ?? this.#make(docOf(props.value ?? props.defaultValue ?? ""), props.marks ?? props.defaultMarks);
    this.#saved = null;
    const view = new EditorView(
      { mount: dom },
      {
        state,
        editable: () => this.props.editable !== false,
        handleDOMEvents: {
          focus: (_view, event) => {
            this.props.onFocus?.(event);
            return false;
          },
          blur: (_view, event) => {
            this.props.onBlur?.(event);
            return false;
          },
        },
      },
    );
    this.view = view;
    // A state that comes back may say the editor had the focus.
    if (quietmarkKey.getState(view.state)?.focused && !view.hasFocus()) {
      view.dispatch(view.state.tr.setMeta(quietmarkKey, { focused: false } satisfies QuietmarkMeta));
    }
    if (props.autoFocus) view.focus();
    this.#wake();
  }

  unmount(): void {
    const { view } = this;
    if (!view) return;
    this.#saved = view.state;
    this.view = null;
    view.destroy();
    this.#wake();
  }

  /**
   * Brings the editor up to the props, after each render. `heard` is how
   * many edits the app had heard of when the render began.
   */
  sync(heard: number): void {
    const { view, props } = this;
    if (!view || !this.#applied) return;
    if (madeKey(props) !== this.#applied.made) {
      // The plugin reads directives, mark styles and the like when it's
      // made, so the editor starts again on the same text, marks and
      // selection. That clears undo.
      const { state } = view;
      view.updateState(this.#make(state.doc, quietmarkKey.getState(state)?.marks, state.selection));
    }
    const applied = this.#applied;
    if (view.editable !== (props.editable !== false)) view.setProps({});
    const meta: QuietmarkMeta = {};
    const look = lookKey(props.options);
    if (look !== applied.look) {
      meta.options = lookOptions(props.options);
      applied.look = look;
    }
    const linkClick = props.linkClick ?? "open";
    if (linkClick !== applied.linkClick) {
      meta.linkClick = linkClick;
      applied.linkClick = linkClick;
    }
    let tr: Transaction | null = null;
    if (meta.options || meta.linkClick) tr = view.state.tr.setMeta(quietmarkKey, meta);
    const hint = props.placeholder ?? "";
    if (hint !== applied.placeholder) {
      tr = setPlaceholder(tr ?? view.state.tr, hint);
      applied.placeholder = hint;
    }
    if (tr) view.dispatch(tr);
    this.#control(view, heard);
  }

  /** The editor's state for `doc`, with plugins made from the props as they are now. */
  #make(doc: Node, marks: readonly Mark[] | undefined, selection?: Selection): EditorState {
    const { props } = this;
    const options: PluginOptions = {
      options: lookOptions(props.options),
      marks,
      markStyles: props.markStyles,
      directives: this.directives.specs(props.directives ?? []),
      linkClick: props.linkClick,
      tab: props.tab,
      // The hooks read the props as they are when they run, so new
      // functions on every render cost nothing.
      highlight: props.highlight && ((code, lang) => this.props.highlight?.(code, lang) ?? []),
      renderBlock: (block, view) => this.props.renderBlock?.(block, view),
      destroyBlock: (dom) => this.props.destroyBlock?.(dom),
      renderFormula: (source, view) => this.props.renderFormula?.(source, view),
      onLinkClick: props.onLinkPress && ((url, event) => this.props.onLinkPress?.({ url }, event)),
      onChange: (change) => this.#edited(change),
      onSelectionChange: ({ from, to }) => this.props.onSelectionChange?.({ start: from, end: to }),
    };
    this.#applied = {
      made: madeKey(props),
      look: lookKey(props.options),
      linkClick: props.linkClick ?? "open",
      placeholder: props.placeholder ?? "",
    };
    // The keys as the plugin's README sets them up: the plugin first, so
    // Enter, Tab and Backspace reach the core before the base keymap.
    const plugins = [
      quietmark(options),
      history(),
      keymap({ "Mod-z": undo, "Shift-Mod-z": redo, "Mod-y": redo }),
      keymap(baseKeymap),
      placeholder(props.placeholder ?? ""),
    ];
    return EditorState.create(selection ? { schema, doc, selection, plugins } : { schema, doc, plugins });
  }

  #edited({ text, marks }: QuietmarkChange): void {
    this.heard++;
    const { props } = this;
    props.onChange?.({ text, marks });
    props.onChangeText?.(text);
    // A controlled editor renders again after every edit, so an edit the
    // app turned down, by keeping its value, is undone.
    if (props.value !== undefined || props.marks !== undefined) this.rerender();
  }

  /** Gives the editor a controlled `value` or `marks` that differ from its own. */
  #control(view: EditorView, heard: number): void {
    const { value, marks } = this.props;
    if (value === undefined && marks === undefined) return;
    // Typing came after the render that gave these, and the render that
    // follows it brings what the app made of it. An input method's word is
    // left to finish.
    if (heard !== this.heard || view.composing) return;
    const { state } = view;
    const text = textOf(state.doc);
    if (value !== undefined && value !== text) {
      const before = selectionOf(state);
      // A new value replaces the marks too, with `marks` or with none, and
      // isn't an edit: it calls nothing and undo doesn't take it back.
      const meta: QuietmarkMeta = { quiet: true, marks: marks ?? [] };
      view.dispatch(replaceText(state, text, value).setMeta(quietmarkKey, meta).setMeta("addToHistory", false));
      const after = selectionOf(view.state);
      if (after.from !== before.from || after.to !== before.to) {
        this.props.onSelectionChange?.({ start: after.from, end: after.to });
      }
    } else if (marks !== undefined && !sameMarks(marks, quietmarkKey.getState(state)?.marks ?? [])) {
      setMarks(marks)(state, view.dispatch, view);
    }
  }

  #setText(view: EditorView, text: string): void {
    const before = selectionOf(view.state);
    const doc = docOf(text);
    // A new state, so undo starts empty, with the caret at the end.
    view.updateState(this.#make(doc, undefined, TextSelection.atEnd(doc)));
    this.#edited({ text, marks: [] });
    const after = selectionOf(view.state);
    if (after.from !== before.from || after.to !== before.to) {
      this.props.onSelectionChange?.({ start: after.from, end: after.to });
    }
  }

  /**
   * Runs `work` on the view, at once if there is one, or once the core has
   * loaded and the view is made. An editor that's gone gives `otherwise`.
   */
  #act<T>(work: (view: EditorView) => T, otherwise: T): Promise<T> {
    const { view } = this;
    if (view) {
      try {
        return Promise.resolve(work(view));
      } catch (error) {
        return Promise.reject(error);
      }
    }
    if (this.#saved) return Promise.resolve(otherwise);
    return new Promise<void>((resolve) => this.#waiting.push(resolve)).then(() => {
      // Read when it runs: strict mode makes the view a second time first.
      const now = this.view;
      return now ? work(now) : otherwise;
    });
  }

  #wake(): void {
    const waiting = this.#waiting;
    this.#waiting = [];
    for (const resolve of waiting) resolve();
  }
}

/** Selects from `start` to `end`, text offsets kept inside the text. */
function select(view: EditorView, start: number, end: number): void {
  const { doc } = view.state;
  const length = textLength(doc);
  const clamp = (offset: number) => Math.max(0, Math.min(length, Math.trunc(offset) || 0));
  const selection = TextSelection.create(doc, posAt(doc, clamp(start)), posAt(doc, clamp(end)));
  view.dispatch(view.state.tr.setSelection(selection).scrollIntoView());
}
