// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// Directives the app draws itself: `:::name` around lines, `::name` on a
// line of its own and `:name` in a sentence. The core finds them and reads
// their labels and attributes; this file gives each one a widget and keeps
// that widget alive for as long as the directive is in the text.
//
// A directive is the same one while its name, its form and the position of
// its first character, moved along by every change, stay the same. The app
// draws it once, hears about it again only when what it reads changed, and
// hears it go when it leaves the text. Typing anywhere else never draws it
// again, even when the block around it is read again.

import type { Attributes, Directive, Form, Labelled, Range } from "quietmark";
import type { Node } from "prosemirror-model";
import { Decoration, type EditorView } from "prosemirror-view";
import { offsetAt, posAt } from "./schema.js";
import { placeCaret } from "./widgets.js";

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
  label: Labelled | null;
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

/** What a directive's widget can ask of the editor. */
export interface DirectiveContext {
  /** Puts the caret in the directive, which shows its source. */
  editSource(): void;
  /** Whether the editor is read-only now. */
  readonly readonly: boolean;
}

/**
 * What a press on a directive's widget does: `"edit-source"` puts the caret
 * in its source; `"widget"` leaves presses to the widget's own controls.
 */
export type DirectivePress = "edit-source" | "widget";

/** A directive the app draws, and how. */
export interface DirectiveSpec {
  /** Its name, as written after the colons. */
  name: string;
  /** The forms it draws in. A form left out stays source. */
  forms: readonly Form[];
  /** Draws it. Runs once for each directive in the text. */
  render(d: DirectiveData, ctx: DirectiveContext): HTMLElement;
  /**
   * Brings a drawing up to date when what the directive reads changed, or
   * when the editor turns read-only or editable. Returning `false`, or
   * leaving it out, draws it again from `render`.
   */
  update?(dom: HTMLElement, d: DirectiveData, ctx: DirectiveContext): boolean;
  /** Called once the directive left the text, or the editor closed. */
  destroy?(dom: HTMLElement): void;
  /** `"edit-source"` unless given. */
  press?: DirectivePress;
}

/** A directive the app draws. It returns `spec` as it is, typed. */
export function defineDirective(spec: DirectiveSpec): DirectiveSpec {
  return spec;
}

/** The directives by name, as the plugin looks them up. */
export type DirectiveSpecs = ReadonlyMap<string, DirectiveSpec>;

/** The spec that draws `directive`, if one is registered for its form. */
export function specFor(specs: DirectiveSpecs, directive: Directive): DirectiveSpec | undefined {
  const spec = specs.get(directive.name);
  return spec?.forms.includes(directive.form) ? spec : undefined;
}

/** The data for `directive`, whose offsets count in `text`. */
export function directiveData(directive: Directive, text: string): DirectiveData {
  const base = directive.range.from;
  const local = (range: Range): Range => ({ from: range.from - base, to: range.to - base });
  const { body, label, attributes } = directive;
  return {
    name: directive.name,
    form: directive.form,
    range: local(directive.range),
    label: label ? { text: label.text, range: local(label.range) } : null,
    // The module leaves out what is missing; the data says null.
    attributes: { id: attributes.id ?? null, classes: attributes.classes, pairs: attributes.pairs },
    rawAttributes: directive.rawAttributes,
    body: body ? local(body) : null,
    caret: directive.caret - base,
    source: text.slice(directive.range.from, directive.range.to),
    content: body ? text.slice(body.from, body.to) : null,
  };
}

/**
 * A directive a block holds, drawn or not: who it is, where its first
 * character is from the block's opening, and which version of its data
 * the widget last drew.
 */
export interface DirectiveSlot {
  id: number;
  name: string;
  form: Form;
  /** Its first character's position, from the block's `from`. */
  at: number;
  /** Its data, as a string to compare. */
  data: string;
  /** Goes up each time its data changes. */
  version: number;
}

let nextId = 1;

/**
 * The directives the blocks a change read again held, where each one's
 * first character is now. A block drawn anew takes back the one at its
 * directive's place, so the widget stays the same one.
 */
export class Claims {
  readonly #free = new Map<string, DirectiveSlot>();
  readonly #lost: number[] = [];

  /** Offers `slot`, its first character now at `pos`. */
  offer(slot: DirectiveSlot, pos: number): void {
    this.#free.set(`${slot.name}\n${slot.form}\n${pos}`, slot);
  }

  /** Notes a directive whose first character the change took away. */
  lose(slot: DirectiveSlot): void {
    this.#lost.push(slot.id);
  }

  /** The directive at `pos`, as it was if it was there before. */
  take(name: string, form: Form, pos: number, at: number, data: string): DirectiveSlot {
    const key = `${name}\n${form}\n${pos}`;
    const old = this.#free.get(key);
    if (!old) return { id: nextId++, name, form, at, data, version: 0 };
    this.#free.delete(key);
    return { ...old, at, data, version: old.data === data ? old.version : old.version + 1 };
  }

  /** The directives no block took back: they left the text. */
  left(): number[] {
    const out = [...this.#lost];
    for (const slot of this.#free.values()) out.push(slot.id);
    return out;
  }
}

/** A block's own directives, offered back at their own places. */
export function ownClaims(from: number, slots: readonly DirectiveSlot[]): Claims {
  const claims = new Claims();
  for (const slot of slots) claims.offer(slot, from + slot.at);
  return claims;
}

/** Where a widget's caret goes in `doc`, given where the widget is. */
type Locate = (doc: Node, pos: number) => number;

interface Entry {
  spec: DirectiveSpec;
  /** The editor's own element around the app's drawing. It never changes. */
  wrapper: HTMLElement;
  dom: HTMLElement;
  data: DirectiveData;
  version: number;
  ctx: DirectiveContext;
  /** How many of the view's widgets hold the wrapper now. */
  mounts: number;
  /** The directive left the text. */
  gone: boolean;
  view: EditorView | null;
  getPos: () => number | undefined;
  locate: Locate;
}

/**
 * Every directive widget an editor drew, by the directive's id. A widget
 * that leaves the page while its directive stays, as when the caret goes
 * into its source, is kept, so it comes back as it was.
 */
export class DirectiveRegistry {
  readonly #entries = new Map<number, Entry>();

  /** The wrapper for a widget the view is placing, drawn or brought up to date. */
  mount(
    slot: DirectiveSlot,
    data: DirectiveData,
    spec: DirectiveSpec,
    view: EditorView,
    getPos: () => number | undefined,
    locate: Locate,
  ): HTMLElement {
    let entry = this.#entries.get(slot.id);
    if (!entry || entry.spec !== spec) {
      if (entry) this.#destroy(slot.id, entry);
      entry = this.#create(slot, data, spec, view, getPos, locate);
    } else {
      Object.assign(entry, { view, getPos, locate });
      if (entry.version !== slot.version) {
        entry.data = data;
        entry.version = slot.version;
        this.#update(entry);
      }
    }
    entry.mounts++;
    return entry.wrapper;
  }

  /** A widget holding the directive's wrapper left the page. */
  unmount(id: number): void {
    const entry = this.#entries.get(id);
    if (!entry) return;
    entry.mounts = Math.max(0, entry.mounts - 1);
    if (entry.mounts === 0 && entry.gone) this.#destroy(id, entry);
  }

  /** The directives left the text: each widget goes once it's off the page. */
  drop(ids: Iterable<number>): void {
    for (const id of ids) {
      const entry = this.#entries.get(id);
      if (!entry) continue;
      entry.gone = true;
      if (entry.mounts === 0) this.#destroy(id, entry);
    }
  }

  /** Every directive left the text, as when the editor starts again. */
  reset(): void {
    this.drop([...this.#entries.keys()]);
  }

  /** The editor turned read-only or editable: each widget hears of it. */
  refresh(): void {
    for (const entry of this.#entries.values()) if (!entry.gone) this.#update(entry);
  }

  /** The editor closed. */
  destroyAll(): void {
    for (const [id, entry] of [...this.#entries]) this.#destroy(id, entry);
  }

  /** How many widgets it keeps, for tests. */
  get size(): number {
    return this.#entries.size;
  }

  #create(
    slot: DirectiveSlot,
    data: DirectiveData,
    spec: DirectiveSpec,
    view: EditorView,
    getPos: () => number | undefined,
    locate: Locate,
  ): Entry {
    const block = slot.form !== "text";
    const wrapper: HTMLElement = document.createElement(block ? "div" : "span");
    wrapper.className = block ? "qm-block qm-directive" : "qm-directive";
    wrapper.dataset.kind = "directive";
    wrapper.dataset.name = slot.name;
    wrapper.dataset.form = slot.form;
    wrapper.contentEditable = "false";
    const entry = {
      spec,
      wrapper,
      data,
      version: slot.version,
      mounts: 0,
      gone: false,
      view,
      getPos,
      locate,
    } as Omit<Entry, "dom" | "ctx"> as Entry;
    entry.ctx = {
      editSource: () => editSource(entry),
      get readonly() {
        return !entry.view?.editable;
      },
    };
    wrapper.addEventListener("mousedown", (event) => {
      if ((entry.spec.press ?? "edit-source") === "widget" || event.button !== 0) return;
      event.preventDefault();
      editSource(entry);
    });
    entry.dom = spec.render(data, entry.ctx);
    wrapper.append(entry.dom);
    this.#entries.set(slot.id, entry);
    return entry;
  }

  #update(entry: Entry): void {
    if (entry.spec.update?.(entry.dom, entry.data, entry.ctx)) return;
    entry.spec.destroy?.(entry.dom);
    entry.dom = entry.spec.render(entry.data, entry.ctx);
    entry.wrapper.replaceChildren(entry.dom);
  }

  #destroy(id: number, entry: Entry): void {
    this.#entries.delete(id);
    entry.spec.destroy?.(entry.dom);
  }
}

function editSource(entry: Entry): void {
  const { view } = entry;
  const pos = entry.getPos();
  if (!view || view.isDestroyed || !view.editable || pos === undefined) return;
  placeCaret(view, entry.locate(view.state.doc, pos));
}

const quiet = { side: -1, ignoreSelection: true, stopEvent: () => true } as const;

/**
 * A container or leaf directive's widget, placed just past its last line.
 * `back` is how far its edit caret sits before the end of its lines.
 */
export function directiveBlockWidget(
  slot: DirectiveSlot,
  data: DirectiveData,
  spec: DirectiveSpec,
  at: number,
  back: number,
  registry: DirectiveRegistry,
): Decoration {
  const locate: Locate = (doc, pos) => posAt(doc, offsetAt(doc, pos - 1) - back);
  return Decoration.widget(at, (view, getPos) => registry.mount(slot, data, spec, view, getPos, locate), {
    ...quiet,
    key: `directive:${slot.id}:${slot.version}:${back}`,
    destroy: () => registry.unmount(slot.id),
  });
}

/**
 * A text directive's widget, placed where its source starts. `forward` is
 * how far its edit caret sits after that.
 */
export function directiveTextWidget(
  slot: DirectiveSlot,
  data: DirectiveData,
  spec: DirectiveSpec,
  at: number,
  forward: number,
  registry: DirectiveRegistry,
): Decoration {
  const locate: Locate = (doc, pos) => posAt(doc, offsetAt(doc, pos) + forward);
  return Decoration.widget(at, (view, getPos) => registry.mount(slot, data, spec, view, getPos, locate), {
    ...quiet,
    key: `directive:${slot.id}:${slot.version}:${forward}`,
    destroy: () => registry.unmount(slot.id),
  });
}
