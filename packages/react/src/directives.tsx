// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// Directives the app draws with React: `:::name` around lines, `::name` on
// a line of its own and `:name` in a sentence. The plugin finds them and
// keeps an element in the text for each one; the component renders the
// app's drawing into that element through a portal, so the drawing lives
// in the app's React tree, with its context and state.
//
// A directive is the same one while its name, its form and its first
// character stay the same. Its drawing mounts once, renders again only
// when what it reads changed or the editor turned read-only or back, and
// unmounts when the directive leaves the text.

import type { Form } from "@quietmark/core";
import type {
  DirectiveContext,
  DirectiveData,
  DirectivePress,
  DirectiveSpec as PluginDirectiveSpec,
} from "@quietmark/prosemirror";
import { memo, type ReactNode, useMemo } from "react";
import { createPortal } from "react-dom";

/** A directive the app draws, and how. */
export interface DirectiveSpec {
  /** Its name, as written after the colons. */
  name: string;
  /** The forms it draws in. A form left out stays source. */
  forms: readonly Form[];
  /**
   * Draws it. Renders again only when the directive's data changes or the
   * editor turns read-only or editable, so read other app state from
   * context or a store rather than from the closure.
   */
  render(d: DirectiveData, ctx: DirectiveContext): ReactNode;
  /** `"edit-source"` unless given. */
  press?: DirectivePress | undefined;
  /**
   * The native editor's: the height a block keeps until its view lays out.
   * A web page lays the drawing out at once, so the web editor doesn't
   * read it.
   */
  estimatedHeight?: number | undefined;
}

/** A directive the app draws. It returns `spec` as it is, typed. */
export function defineDirective(spec: DirectiveSpec): DirectiveSpec {
  return spec;
}

/** A directive on the page, and the element its drawing renders into. */
export interface HeldDirective {
  id: number;
  dom: HTMLElement;
  data: DirectiveData;
  readonly: boolean;
  editSource: () => void;
}

/** What tells the specs apart for the plugin, which reads them when it's made. */
export function specsKey(specs: readonly DirectiveSpec[] | undefined): string {
  return JSON.stringify((specs ?? []).map(({ name, forms, press }) => [name, forms, press ?? "edit-source"]));
}

const NONE: readonly HeldDirective[] = [];

/** The directives an editor holds, as a store React reads. */
export class DirectiveHost {
  readonly #held = new Map<HTMLElement, HeldDirective>();
  readonly #listeners = new Set<() => void>();
  #list: readonly HeldDirective[] = NONE;
  #next = 1;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  readonly list = (): readonly HeldDirective[] => this.#list;

  /** The plugin's specs for the app's, each drawing into an element of its own. */
  specs(specs: readonly DirectiveSpec[]): PluginDirectiveSpec[] {
    return specs.map((spec) => ({
      name: spec.name,
      forms: spec.forms,
      press: spec.press ?? "edit-source",
      render: (d, ctx) => {
        const dom = document.createElement(d.form === "text" ? "span" : "div");
        this.#held.set(dom, { id: this.#next++, dom, data: d, readonly: ctx.readonly, editSource: () => ctx.editSource() });
        this.#changed();
        return dom;
      },
      update: (dom, d, ctx) => {
        const held = this.#held.get(dom);
        if (!held) return false;
        if (held.data !== d || held.readonly !== ctx.readonly) {
          this.#held.set(dom, { ...held, data: d, readonly: ctx.readonly });
          this.#changed();
        }
        return true;
      },
      destroy: (dom) => {
        if (this.#held.delete(dom)) this.#changed();
      },
    }));
  }

  #changed(): void {
    this.#list = [...this.#held.values()];
    for (const listener of this.#listeners) listener();
  }
}

/** The spec that draws `name`: a later one with the same name wins. */
function specNamed(specs: readonly DirectiveSpec[] | undefined, name: string): DirectiveSpec | undefined {
  if (!specs) return undefined;
  for (let index = specs.length - 1; index >= 0; index--) {
    const spec = specs[index];
    if (spec?.name === name) return spec;
  }
  return undefined;
}

interface DrawingProps {
  held: HeldDirective;
  specs: readonly DirectiveSpec[] | undefined;
}

/**
 * The app's drawing. Its spec is read when it renders, so a new spec
 * object alone, as an app that writes its specs out on every render
 * makes, doesn't draw it again.
 */
const Drawing = memo(
  function Drawing({ held, specs }: DrawingProps) {
    const { data, readonly, editSource } = held;
    const ctx = useMemo<DirectiveContext>(() => ({ editSource, readonly }), [editSource, readonly]);
    const spec = specNamed(specs, data.name);
    return <>{spec ? spec.render(data, ctx) : null}</>;
  },
  (before, after) => before.held.data === after.held.data && before.held.readonly === after.held.readonly,
);

/** Every directive's drawing, each in its element in the text. */
export function Directives({ held, specs }: { held: readonly HeldDirective[]; specs: readonly DirectiveSpec[] | undefined }) {
  return <>{held.map((one) => createPortal(<Drawing held={one} specs={specs} />, one.dom, String(one.id)))}</>;
}
