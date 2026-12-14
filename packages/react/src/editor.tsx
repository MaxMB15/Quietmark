// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

"use client";

// The component. It renders one element, which becomes the ProseMirror
// editor once the core has loaded. Until then, and on a server, the
// element holds the text's lines, hidden, so it takes the room the editor
// will take. Nothing here touches the page while rendering; the editor is
// made in an effect.

import {
  type CSSProperties,
  forwardRef,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Controller } from "./controller.js";
import { Directives } from "./directives.js";
import { isReady, load, notReady, reportLoadFailure, subscribeLoaded, type WasmInput } from "./load.js";
import type { QuietmarkEditorProps, QuietmarkEditorRef } from "./types.js";

// A layout effect makes the editor before the page paints, so the box
// never shows empty. A server runs no effects, and React 18 warns about a
// layout effect there.
const useLayout = typeof document === "undefined" ? useEffect : useLayoutEffect;

/** Whether the core has loaded, loading it if the app hasn't. */
function useCore(wasm: WasmInput | undefined): boolean {
  const ready = useSyncExternalStore(subscribeLoaded, isReady, notReady);
  useEffect(() => {
    if (ready) return;
    let live = true;
    // A moment later, so an app that calls `load` with a URL from an
    // effect of its own, which runs after this one, goes first.
    queueMicrotask(() => {
      if (!live || isReady()) return;
      load(wasm).catch((error: unknown) => reportLoadFailure(wasm, error));
    });
    return () => {
      live = false;
    };
  }, [ready, wasm]);
  return ready;
}

const words = (names: string | undefined): string[] => names?.split(/\s+/).filter(Boolean) ?? [];

/**
 * A Markdown editor that shows the text as it will read while keeping it
 * exactly as typed: syntax hides while the caret is away from it and
 * shows as the caret reaches it.
 */
export const QuietmarkEditor = forwardRef<QuietmarkEditorRef, QuietmarkEditorProps>(function QuietmarkEditor(
  props,
  ref,
) {
  const [editor] = useState(() => new Controller());
  const [, rerender] = useReducer((count: number) => count + 1, 0);
  const ready = useCore(props.wasm);
  const element = useRef<HTMLDivElement>(null);
  const held = useSyncExternalStore(editor.directives.subscribe, editor.directives.list, editor.directives.list);
  // The edits the app had heard of when this render began.
  const heard = editor.heard;
  // React keeps the class it first rendered and never sets it again: that
  // would take away the classes ProseMirror puts on the element. A later
  // `className` goes on through classList.
  const [firstClass] = useState(() => ["qm-editor", ...words(props.className)].join(" "));
  const shownClass = useRef(props.className);

  useLayout(() => {
    editor.props = props;
    editor.rerender = rerender;
  });
  useLayout(() => {
    const dom = element.current;
    if (!ready || !dom) return;
    editor.mount(dom);
    return () => editor.unmount();
  }, [ready, editor]);
  useLayout(() => {
    const dom = element.current;
    if (dom && props.className !== shownClass.current) {
      const next = words(props.className);
      for (const name of words(shownClass.current)) if (!next.includes(name)) dom.classList.remove(name);
      for (const name of next) dom.classList.add(name);
      shownClass.current = props.className;
    }
    editor.sync(heard);
  });
  useImperativeHandle(ref, () => editor.handle, [editor]);

  const text = props.value ?? props.defaultValue ?? "";
  return (
    <>
      <div
        ref={element}
        id={props.id}
        className={firstClass}
        style={props.style}
        role="textbox"
        aria-multiline="true"
        aria-readonly={props.editable === false ? true : undefined}
        aria-placeholder={props.placeholder || undefined}
        aria-label={props["aria-label"]}
        aria-labelledby={props["aria-labelledby"]}
        aria-describedby={props["aria-describedby"]}
        aria-busy={ready ? undefined : true}
      >
        {ready ? null : <Lines text={text} placeholder={props.placeholder} />}
      </div>
      <Directives held={held} specs={props.directives} />
    </>
  );
});

const HIDDEN: CSSProperties = { visibility: "hidden" };

/**
 * What the element holds until the editor is made: the text's lines,
 * hidden, so it takes the editor's room, or the placeholder while the
 * text is empty.
 */
function Lines({ text, placeholder }: { text: string; placeholder: string | undefined }) {
  if (text === "") return placeholder ? <p className="qm-placeholder" data-placeholder={placeholder} /> : <p />;
  return (
    <>
      {text.split("\n").map((line, index) => (
        <p key={index} style={HIDDEN}>
          {line}
        </p>
      ))}
    </>
  );
}
