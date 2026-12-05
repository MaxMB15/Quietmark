// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// How the editor's directive views mount, render and unmount as the native
// editor reports the directives its text holds.

import { useEffect, useState } from "react";
import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { DirectiveContext, DirectiveData, Form } from "../src/data";
import { defineDirective, type DirectiveSpec, type HeldDirectives } from "../src/directives";
import { QuietmarkEditor } from "../src/QuietmarkEditor";

/** A directive as the editor reads it, with its offsets from its first character. */
function data(name: string, form: Form, more: Partial<DirectiveData> = {}): DirectiveData {
  const source = form === "text" ? `:${name}` : form === "leaf" ? `::${name}` : `:::${name}\nbody\n:::`;
  return {
    name,
    form,
    range: { from: 0, to: source.length },
    label: null,
    attributes: { id: null, classes: [], pairs: [] },
    rawAttributes: "",
    body: null,
    caret: name.length + 1,
    source,
    content: null,
    ...more,
  };
}

/** A fresh copy that reads the same, as each report from the editor is. */
function copy(d: DirectiveData): DirectiveData {
  return JSON.parse(JSON.stringify(d)) as DirectiveData;
}

interface Native {
  editDirectiveSource: ReturnType<typeof vi.fn>;
}

let renderer: ReactTestRenderer | undefined;
let native: Native;

afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
});

function mount(element: React.ReactElement): ReactTestRenderer {
  native = { editDirectiveSource: vi.fn(() => Promise.resolve()) };
  act(() => {
    renderer = create(element, {
      createNodeMock: (node) => (node.type === "ExpoQuietmark" ? native : null),
    });
  });
  return renderer!;
}

function editor(root: ReactTestRenderer): ReactTestInstance {
  return root.root.find((node) => node.type === "ExpoQuietmark");
}

/** Reports the directives the text holds now, as the native editor does after an edit. */
function report(root: ReactTestRenderer, directives: { id: number; data: DirectiveData }[], width = 320) {
  const event: HeldDirectives = { width, directives };
  act(() => editor(root).props.onNativeDirectives({ nativeEvent: event }));
}

function views(root: ReactTestRenderer): ReactTestInstance[] {
  return root.root.findAll((node) => node.type === "QuietmarkDirectiveView");
}

/** A directive that counts its renders, mounts and unmounts, and keeps a count of its own. */
function counted(name: string, forms: Form[], more: Partial<DirectiveSpec> = {}) {
  const tally = { renders: 0, mounts: 0, unmounts: 0, seen: [] as DirectiveData[], contexts: [] as DirectiveContext[] };
  function View({ d, ctx }: { d: DirectiveData; ctx: DirectiveContext }) {
    const [count, setCount] = useState(0);
    useEffect(() => {
      tally.mounts += 1;
      return () => {
        tally.unmounts += 1;
      };
    }, []);
    return <Box testID={`${d.name}-${count}`} onPress={() => setCount((value) => value + 1)} readonly={ctx.readonly} />;
  }
  const spec = defineDirective({
    name,
    forms,
    render: (d, ctx) => {
      tally.renders += 1;
      tally.seen.push(d);
      tally.contexts.push(ctx);
      return <View d={d} ctx={ctx} />;
    },
    ...more,
  });
  return { spec, tally };
}

/** A host component the app's view draws into. */
function Box(props: { testID: string; onPress?: () => void; readonly?: boolean }) {
  return <box {...props} />;
}

declare module "react" {
  // biome-ignore lint/style/noNamespace: JSX's own shape
  namespace JSX {
    interface IntrinsicElements {
      box: { testID: string; onPress?: () => void; readonly?: boolean };
    }
  }
}

function box(root: ReactTestRenderer, prefix: string): ReactTestInstance {
  return root.root.find((node) => node.type === "box" && String(node.props.testID).startsWith(prefix));
}

describe("directive views", () => {
  it("mounts a view for each registered directive the editor reports", () => {
    const note = counted("note", ["container"]);
    const tag = counted("tag", ["text"]);
    const root = mount(<QuietmarkEditor directives={[note.spec, tag.spec]} />);
    expect(views(root)).toHaveLength(0);

    report(root, [
      { id: 1, data: data("note", "container") },
      { id: 2, data: data("tag", "text") },
    ]);
    expect(views(root).map((view) => view.props.directiveId)).toEqual([1, 2]);
    expect(note.tally.mounts).toBe(1);
    expect(tag.tally.mounts).toBe(1);
  });

  it("keeps a view and its state while its directive keeps its id", () => {
    const counter = counted("counter", ["container"], { press: "widget" });
    const root = mount(<QuietmarkEditor directives={[counter.spec]} />);
    const d = data("counter", "container");
    report(root, [{ id: 7, data: d }]);
    act(() => box(root, "counter").props.onPress());
    act(() => box(root, "counter").props.onPress());
    expect(box(root, "counter").props.testID).toBe("counter-2");

    // A directive added before it, and the text before it moved: the
    // editor reports it under the same id.
    report(root, [
      { id: 9, data: data("counter", "container") },
      { id: 7, data: copy(d) },
    ]);
    expect(counter.tally.mounts).toBe(2);
    expect(counter.tally.unmounts).toBe(0);
    const kept = root.root.find((node) => node.type === "QuietmarkDirectiveView" && node.props.directiveId === 7);
    expect(kept.findByType("box").props.testID).toBe("counter-2");
  });

  it("doesn't render a view again when typing elsewhere", () => {
    const note = counted("note", ["container"]);
    const root = mount(<QuietmarkEditor directives={[note.spec]} />);
    const d = data("note", "container");
    report(root, [{ id: 1, data: d }]);
    expect(note.tally.renders).toBe(1);

    // Each keystroke elsewhere reports the directive again, reading the same.
    for (let index = 0; index < 5; index++) report(root, [{ id: 1, data: copy(d) }]);
    expect(note.tally.renders).toBe(1);

    // Nor when the app renders the editor again with new spec objects.
    act(() => root.update(<QuietmarkEditor directives={[{ ...note.spec }]} placeholder="Write" />));
    expect(note.tally.renders).toBe(1);
  });

  it("renders a view again when its label or attributes change", () => {
    const tag = counted("tag", ["text"]);
    const root = mount(<QuietmarkEditor directives={[tag.spec]} />);
    report(root, [{ id: 3, data: data("tag", "text", { label: { text: "New", range: { from: 5, to: 8 } } }) }]);
    expect(tag.tally.renders).toBe(1);

    report(root, [{ id: 3, data: data("tag", "text", { label: { text: "Newer", range: { from: 5, to: 10 } } }) }]);
    expect(tag.tally.renders).toBe(2);
    expect(tag.tally.seen[1]?.label?.text).toBe("Newer");

    report(root, [
      {
        id: 3,
        data: data("tag", "text", {
          label: { text: "Newer", range: { from: 5, to: 10 } },
          attributes: { id: null, classes: [], pairs: [["tone", "green"]] },
          rawAttributes: "{tone=green}",
        }),
      },
    ]);
    expect(tag.tally.renders).toBe(3);
    expect(tag.tally.seen[2]?.attributes.pairs).toEqual([["tone", "green"]]);
    expect(tag.tally.mounts).toBe(1);
  });

  it("unmounts a view when its directive leaves the text", () => {
    const note = counted("note", ["container"]);
    const root = mount(<QuietmarkEditor directives={[note.spec]} />);
    report(root, [
      { id: 1, data: data("note", "container") },
      { id: 2, data: data("note", "container") },
    ]);
    report(root, [{ id: 2, data: data("note", "container") }]);
    expect(views(root).map((view) => view.props.directiveId)).toEqual([2]);
    expect(note.tally.unmounts).toBe(1);
  });

  it("leaves presses to a widget, and takes them for an edit-source view", () => {
    const counter = counted("counter", ["container"], { press: "widget" });
    const note = counted("note", ["container"]);
    const root = mount(<QuietmarkEditor directives={[counter.spec, note.spec]} />);
    report(root, [
      { id: 1, data: data("counter", "container") },
      { id: 2, data: data("note", "container") },
    ]);
    const [widget, source] = views(root);
    expect(widget?.props.pointerEvents).toBe("auto");
    expect(source?.props.pointerEvents).toBe("none");
    expect(editor(root).props.directives).toEqual([
      { name: "counter", forms: ["container"], press: "widget" },
      { name: "note", forms: ["container"], press: "edit-source" },
    ]);
  });

  it("puts the caret in a directive's source when its view asks", () => {
    const counter = counted("counter", ["container"], { press: "widget" });
    const root = mount(<QuietmarkEditor directives={[counter.spec]} />);
    report(root, [{ id: 4, data: data("counter", "container") }]);
    act(() => counter.tally.contexts[0]?.editSource());
    expect(native.editDirectiveSource).toHaveBeenCalledWith(4);
  });

  it("tells a view when the editor turns read-only", () => {
    const note = counted("note", ["container"]);
    const root = mount(<QuietmarkEditor directives={[note.spec]} />);
    report(root, [{ id: 1, data: data("note", "container") }]);
    expect(note.tally.contexts[0]?.readonly).toBe(false);
    act(() => root.update(<QuietmarkEditor directives={[note.spec]} editable={false} />));
    expect(note.tally.renders).toBe(2);
    expect(note.tally.contexts[1]?.readonly).toBe(true);
    expect(box(root, "note").props.readonly).toBe(true);
  });

  it("leaves an unregistered name or form as source", () => {
    const note = counted("note", ["container"]);
    const root = mount(<QuietmarkEditor directives={[note.spec]} />);
    report(root, [
      { id: 1, data: data("aside", "container") },
      { id: 2, data: data("note", "leaf") },
      { id: 3, data: data("note", "container") },
    ]);
    expect(views(root).map((view) => view.props.directiveId)).toEqual([3]);
    // The editor hosts only what's registered, so the rest draw as text.
    expect(editor(root).props.directives).toEqual([{ name: "note", forms: ["container"], press: "edit-source" }]);
  });

  it("lets a later spec with the same name win", () => {
    const first = counted("note", ["container"]);
    const second = counted("note", ["leaf"], { press: "widget", estimatedHeight: 80 });
    const root = mount(<QuietmarkEditor directives={[first.spec, second.spec]} />);
    report(root, [
      { id: 1, data: data("note", "container") },
      { id: 2, data: data("note", "leaf") },
    ]);
    expect(views(root).map((view) => view.props.directiveId)).toEqual([2]);
    expect(second.tally.mounts).toBe(1);
    expect(first.tally.mounts).toBe(0);
  });

  it("gives a block's view the text's width, and an inline view its own", () => {
    const note = counted("note", ["container"]);
    const tag = counted("tag", ["text"]);
    const root = mount(<QuietmarkEditor directives={[note.spec, tag.spec]} />);
    report(
      root,
      [
        { id: 1, data: data("note", "container") },
        { id: 2, data: data("tag", "text") },
      ],
      300,
    );
    const [block, inline] = views(root);
    expect(block?.props.style.width).toBe(300);
    expect(inline?.props.style.width).toBeUndefined();

    // A narrower text redraws the block's view at its width, without
    // rendering what the app draws again.
    report(
      root,
      [
        { id: 1, data: data("note", "container") },
        { id: 2, data: data("tag", "text") },
      ],
      280,
    );
    expect(views(root)[0]?.props.style.width).toBe(280);
    expect(note.tally.renders).toBe(1);
    expect(tag.tally.renders).toBe(1);
  });

  it("hosts nothing without directives", () => {
    const root = mount(<QuietmarkEditor />);
    expect(editor(root).props.directives).toBeUndefined();
    report(root, [{ id: 1, data: data("note", "container") }]);
    expect(views(root)).toHaveLength(0);
  });
});
