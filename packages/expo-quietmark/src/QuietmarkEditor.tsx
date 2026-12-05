// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

import { requireNativeView } from "expo";
import {
  type ComponentType,
  type Ref,
  useCallback,
  useImperativeHandle,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import type { NativeSyntheticEvent, ViewProps } from "react-native";

import type { Unstable_BenchmarkReport, Unstable_EditorMethods } from "./benchmark";
import {
  DirectiveView,
  type HeldDirectives,
  keepSame,
  type NativeDirectiveSpec,
  nativeSpecs,
  specFor,
} from "./directives";
import type {
  BlockRule,
  ContentInset,
  ContentSize,
  Mark,
  MarkStyle,
  PressedBlock,
  QuietmarkEditorProps,
  QuietmarkEditorRef,
  QuietmarkOptions,
  QuietmarkTheme,
  Selection,
} from "./types";

interface NativeOptions {
  preset?: "note" | "message";
  foldLines?: boolean;
  bullets?: boolean;
  tasks?: boolean;
  math?: boolean;
  images?: boolean;
  html?: boolean;
  blocks?: BlockRule[];
}

/**
 * What the app controls, with the number of the latest change it had
 * heard of. `text` is left out when the editor keeps its own text.
 */
interface NativeValue {
  text?: string;
  marks?: Mark[];
  eventCount: number;
}

interface NativeChange {
  text: string;
  marks: Mark[];
  eventCount: number;
}

interface NativeProps extends ViewProps {
  defaultValue?: string;
  defaultMarks?: Mark[];
  value?: NativeValue;
  markStyles?: Record<string, MarkStyle>;
  options?: NativeOptions;
  editable?: boolean;
  placeholder?: string;
  autoFocus?: boolean;
  scrollEnabled?: boolean;
  contentInset?: ContentInset;
  theme?: QuietmarkTheme;
  openLinks: boolean;
  editBlockOnPress?: boolean;
  imageBaseUrl?: string;
  allowedImageDirectories?: string[];
  onNativeChange: (event: NativeSyntheticEvent<NativeChange>) => void;
  onNativeSelection: (event: NativeSyntheticEvent<Selection>) => void;
  onNativeBlockPress: (event: NativeSyntheticEvent<PressedBlock>) => void;
  onNativeLinkPress: (event: NativeSyntheticEvent<{ url: string }>) => void;
  onNativeFocus: () => void;
  onNativeBlur: () => void;
  onNativeContentSize: (event: NativeSyntheticEvent<ContentSize>) => void;
  directives?: NativeDirectiveSpec[];
  onNativeDirectives: (event: NativeSyntheticEvent<HeldDirectives>) => void;
}

interface NativeMethods {
  focus(): Promise<void>;
  blur(): Promise<void>;
  getText(): Promise<string>;
  setText(text: string): Promise<void>;
  insertText(text: string): Promise<void>;
  setSelection(start: number, end: number): Promise<void>;
  insertMark(id: string, kind: string, text: string): Promise<void>;
  setMarks(marks: Mark[]): Promise<void>;
  editDirectiveSource(id: number): Promise<void>;
  unstable_benchmark(kind: "scroll" | "type", seconds: number): Promise<Unstable_BenchmarkReport>;
}

const NativeEditor = requireNativeView("ExpoQuietmark") as ComponentType<
  NativeProps & { ref?: Ref<NativeMethods> }
>;

function nativeValue(text: string | undefined, marks: Mark[] | undefined, eventCount: number): NativeValue {
  const value: NativeValue = { eventCount };
  if (text !== undefined) value.text = text;
  if (marks !== undefined) value.marks = marks;
  return value;
}

function nativeOptions(options: QuietmarkOptions | undefined): NativeOptions | undefined {
  return typeof options === "string" ? { preset: options } : options;
}

/**
 * A Markdown editor that shows the text as it will read while keeping it
 * exactly as typed: syntax hides while the caret is away from it and
 * shows as the caret reaches it. iOS and Android.
 */
export function QuietmarkEditor({
  ref,
  value,
  marks,
  options,
  onChange,
  onChangeText,
  onSelectionChange,
  onBlockPress,
  onLinkPress,
  onFocus,
  onBlur,
  onContentSizeChange,
  directives,
  ...rest
}: QuietmarkEditorProps & {
  ref?: Ref<QuietmarkEditorRef> | Ref<QuietmarkEditorRef & Unstable_EditorMethods>;
}) {
  const native = useRef<NativeMethods>(null);
  // The number of the latest change the editor reported. A controlled
  // value goes back with it, so the editor can tell a value that answers
  // that change from one that is older than the typing since.
  const eventCount = useRef(0);
  // A controlled editor renders again after every change, even when the
  // app keeps its value or marks, so a change the app turned down is
  // undone.
  const [, rerender] = useReducer((count: number) => count + 1, 0);
  const controlled = value !== undefined || marks !== undefined;
  // The directives the app draws, as the editor last listed them.
  const [held, setHeld] = useState<HeldDirectives>(none);
  // The same specs give the editor the same prop, however often the app
  // writes them out again.
  const specsKey = JSON.stringify(nativeSpecs(directives ?? []));
  const specs = useMemo(() => (directives?.length ? (JSON.parse(specsKey) as NativeDirectiveSpec[]) : undefined), [specsKey]);
  const editSource = useCallback((id: number) => {
    void native.current?.editDirectiveSource(id);
  }, []);
  const readonly = rest.editable === false;

  useImperativeHandle(
    ref as Ref<QuietmarkEditorRef & Unstable_EditorMethods> | undefined,
    () => ({
      focus: () => native.current?.focus() ?? Promise.resolve(),
      blur: () => native.current?.blur() ?? Promise.resolve(),
      getText: () => native.current?.getText() ?? Promise.resolve(""),
      setText: (text) => native.current?.setText(text) ?? Promise.resolve(),
      insertText: (text) => native.current?.insertText(text) ?? Promise.resolve(),
      setSelection: (start, end = start) => native.current?.setSelection(start, end) ?? Promise.resolve(),
      insertMark: ({ id, kind, text }) => native.current?.insertMark(id, kind, text) ?? Promise.resolve(),
      setMarks: (next) => native.current?.setMarks(next) ?? Promise.resolve(),
      unstable_benchmark: (kind, seconds) =>
        native.current?.unstable_benchmark(kind, seconds) ?? Promise.reject(new Error("The editor isn't mounted")),
    }),
    [],
  );

  return (
    <NativeEditor
      {...rest}
      ref={native}
      value={controlled ? nativeValue(value, marks, eventCount.current) : undefined}
      options={nativeOptions(options)}
      openLinks={!onLinkPress}
      onNativeChange={(event) => {
        const { text, marks: held, eventCount: count } = event.nativeEvent;
        eventCount.current = count;
        onChange?.({ text, marks: held });
        onChangeText?.(text);
        if (controlled) rerender();
      }}
      onNativeSelection={(event) => {
        const { start, end } = event.nativeEvent;
        onSelectionChange?.({ start, end });
      }}
      onNativeBlockPress={(event) => onBlockPress?.(event.nativeEvent)}
      onNativeLinkPress={(event) => onLinkPress?.({ url: event.nativeEvent.url })}
      onNativeFocus={() => onFocus?.()}
      onNativeBlur={() => onBlur?.()}
      onNativeContentSize={(event) => {
        const { width, height } = event.nativeEvent;
        onContentSizeChange?.({ width, height });
      }}
      directives={specs}
      onNativeDirectives={(event) => setHeld((before) => keepSame(before, event.nativeEvent))}
    >
      {directives?.length
        ? held.directives.map(({ id, data }) => {
            const spec = specFor(directives, data);
            return spec ? (
              <DirectiveView
                key={id}
                id={id}
                data={data}
                spec={spec}
                readonly={readonly}
                editSource={editSource}
                width={held.width}
              />
            ) : null;
          })
        : null}
    </NativeEditor>
  );
}

const none: HeldDirectives = { width: 0, directives: [] };
