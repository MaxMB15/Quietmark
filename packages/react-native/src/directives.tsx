// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// Directives the app draws with its own React views: `:::name` around
// lines, `::name` on a line of its own and `:name` in a sentence. The core
// finds them and reads their labels and attributes; the editor lays each
// view in the text in the directive's place.
//
// A directive is the same one while its name, its form and the place of
// its first character, moved along by every change, stay the same. Its
// view mounts once, renders again only when what it reads changed, and
// unmounts when the directive leaves the text. Typing anywhere else never
// renders it again.

import { requireNativeView } from "expo";
import { type ComponentType, memo, type ReactNode, useMemo } from "react";
import type { ViewProps } from "react-native";

import type { DirectiveContext, DirectiveData, DirectivePress, Form } from "./data";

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
  press?: DirectivePress;
  /**
   * The height a container or leaf keeps before its view has laid out,
   * so the text below moves less when it shows. One line's height unless
   * given.
   */
  estimatedHeight?: number;
}

/** A directive the app draws. It returns `spec` as it is, typed. */
export function defineDirective(spec: DirectiveSpec): DirectiveSpec {
  return spec;
}

/** A directive the editor holds, under an id that lasts while it's in the text. */
export interface HeldDirective {
  id: number;
  data: DirectiveData;
}

/** The directives the editor holds, and the text's width, which a block's view takes. */
export interface HeldDirectives {
  width: number;
  directives: readonly HeldDirective[];
}

/** What the editor needs of each spec. */
export interface NativeDirectiveSpec {
  name: string;
  forms: Form[];
  press: DirectivePress;
  estimatedHeight?: number;
}

export function nativeSpecs(specs: readonly DirectiveSpec[]): NativeDirectiveSpec[] {
  return specs.map(({ name, forms, press, estimatedHeight }) => {
    const spec: NativeDirectiveSpec = { name, forms: [...forms], press: press ?? "edit-source" };
    if (estimatedHeight !== undefined) spec.estimatedHeight = estimatedHeight;
    return spec;
  });
}

/** The spec that draws `data`, if one is registered for its form. A later spec with the same name wins. */
export function specFor(specs: readonly DirectiveSpec[], data: DirectiveData): DirectiveSpec | undefined {
  for (let index = specs.length - 1; index >= 0; index--) {
    const spec = specs[index];
    if (spec?.name === data.name) return spec.forms.includes(data.form) ? spec : undefined;
  }
  return undefined;
}

function sameRange(a: { from: number; to: number } | null, b: { from: number; to: number } | null): boolean {
  return a === b || (a !== null && b !== null && a.from === b.from && a.to === b.to);
}

/** Whether two reads of a directive say the same. */
export function sameData(a: DirectiveData, b: DirectiveData): boolean {
  return (
    a.name === b.name &&
    a.form === b.form &&
    sameRange(a.range, b.range) &&
    (a.label === b.label ||
      (a.label !== null && b.label !== null && a.label.text === b.label.text && sameRange(a.label.range, b.label.range))) &&
    a.attributes.id === b.attributes.id &&
    a.attributes.classes.length === b.attributes.classes.length &&
    a.attributes.classes.every((name, index) => name === b.attributes.classes[index]) &&
    a.attributes.pairs.length === b.attributes.pairs.length &&
    a.attributes.pairs.every(([key, value], index) => {
      const other = b.attributes.pairs[index];
      return other !== undefined && other[0] === key && other[1] === value;
    }) &&
    a.rawAttributes === b.rawAttributes &&
    sameRange(a.body, b.body) &&
    a.caret === b.caret &&
    a.source === b.source &&
    a.content === b.content
  );
}

/**
 * The directives the editor listed, each keeping the data object it had
 * before when it reads the same, so its view sees nothing new.
 */
export function keepSame(before: HeldDirectives, after: HeldDirectives): HeldDirectives {
  const old = new Map(before.directives.map((held) => [held.id, held]));
  let changed = before.width !== after.width || before.directives.length !== after.directives.length;
  const directives = after.directives.map((held, index) => {
    const was = old.get(held.id);
    if (was && sameData(was.data, held.data)) {
      if (before.directives[index] !== was) changed = true;
      return was;
    }
    changed = true;
    return held;
  });
  return changed ? { width: after.width, directives } : before;
}

const NativeDirective = requireNativeView("ExpoQuietmark", "QuietmarkDirectiveView") as ComponentType<
  ViewProps & { directiveId: number }
>;

interface ContentProps {
  id: number;
  data: DirectiveData;
  spec: DirectiveSpec;
  readonly: boolean;
  editSource: (id: number) => void;
}

/** The app's drawing. Its spec is read when it renders, so a new spec object alone doesn't draw it again. */
const DirectiveContent = memo(
  function DirectiveContent({ id, data, spec, readonly, editSource }: ContentProps) {
    const ctx = useMemo<DirectiveContext>(() => ({ editSource: () => editSource(id), readonly }), [id, readonly, editSource]);
    return <>{spec.render(data, ctx)}</>;
  },
  (before, after) => before.data === after.data && before.readonly === after.readonly && before.id === after.id,
);

interface DirectiveViewProps extends ContentProps {
  width: number;
}

/**
 * The editor's child for one directive. The editor moves it into the text;
 * its own layout only gives it a size, so it sits at the editor's top left.
 * A block's view is as wide as the text.
 */
export const DirectiveView = memo(
  function DirectiveView({ id, data, spec, readonly, editSource, width }: DirectiveViewProps) {
    const press = spec.press ?? "edit-source";
    return (
      <NativeDirective
        directiveId={id}
        collapsable={false}
        pointerEvents={press === "widget" ? "auto" : "none"}
        style={
          data.form === "text"
            ? { position: "absolute", left: 0, top: 0 }
            : { position: "absolute", left: 0, top: 0, width }
        }
      >
        <DirectiveContent id={id} data={data} spec={spec} readonly={readonly} editSource={editSource} />
      </NativeDirective>
    );
  },
  (before, after) =>
    before.id === after.id &&
    before.data === after.data &&
    before.readonly === after.readonly &&
    (before.spec.press ?? "edit-source") === (after.spec.press ?? "edit-source") &&
    (before.data.form === "text" || before.width === after.width),
);
