// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

import { requireNativeView } from "expo";
import { type ComponentType, type Ref, useImperativeHandle, useReducer, useRef, useState } from "react";
import type { NativeSyntheticEvent, ViewProps } from "react-native";

import {
  type NativeSlotsEvent,
  SlotView,
  type Unstable_BenchmarkReport,
  type Unstable_Slots,
} from "./slots";
import type {
  BlockRule,
  ContentInset,
  ContentSize,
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

interface NativeProps extends ViewProps {
  defaultValue?: string;
  value?: { text: string; eventCount: number };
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
  onNativeChange: (event: NativeSyntheticEvent<{ text: string; eventCount: number }>) => void;
  onNativeSelection: (event: NativeSyntheticEvent<Selection>) => void;
  onNativeBlockPress: (event: NativeSyntheticEvent<PressedBlock>) => void;
  onNativeLinkPress: (event: NativeSyntheticEvent<{ url: string }>) => void;
  onNativeFocus: () => void;
  onNativeBlur: () => void;
  onNativeContentSize: (event: NativeSyntheticEvent<ContentSize>) => void;
  unstable_slots?: { names: string[]; inline: boolean };
  onNativeSlots: (event: NativeSyntheticEvent<NativeSlotsEvent>) => void;
}

interface NativeMethods {
  focus(): Promise<void>;
  blur(): Promise<void>;
  getText(): Promise<string>;
  setText(text: string): Promise<void>;
  insertText(text: string): Promise<void>;
  setSelection(start: number, end: number): Promise<void>;
  unstable_benchmark(kind: "scroll" | "type", seconds: number): Promise<Unstable_BenchmarkReport>;
}

const NativeEditor = requireNativeView("ExpoQuietmark") as ComponentType<
  NativeProps & { ref?: Ref<NativeMethods> }
>;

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
  options,
  onChangeText,
  onSelectionChange,
  onBlockPress,
  onLinkPress,
  onFocus,
  onBlur,
  onContentSizeChange,
  unstable_slots: slots,
  ...rest
}: QuietmarkEditorProps & {
  ref?: Ref<QuietmarkEditorRef> | Ref<QuietmarkEditorRef & Unstable_EditorMethods>;
  /** Experimental: the app's views for items in the text. */
  unstable_slots?: Unstable_Slots;
}) {
  const native = useRef<NativeMethods>(null);
  // The number of the latest change the editor reported. A controlled
  // value goes back with it, so the editor can tell a value that answers
  // that change from one that is older than the typing since.
  const eventCount = useRef(0);
  // A controlled editor renders again after every change, even when the
  // app keeps its value, so a change the app turned down is undone.
  const [, rerender] = useReducer((count: number) => count + 1, 0);
  const controlled = value !== undefined;
  // The items the app draws, as the editor last listed them.
  const [hosted, setHosted] = useState<NativeSlotsEvent>({ width: 0, slots: [] });

  useImperativeHandle(
    ref as Ref<QuietmarkEditorRef & Unstable_EditorMethods> | undefined,
    () => ({
      focus: () => native.current?.focus() ?? Promise.resolve(),
      blur: () => native.current?.blur() ?? Promise.resolve(),
      getText: () => native.current?.getText() ?? Promise.resolve(""),
      setText: (text) => native.current?.setText(text) ?? Promise.resolve(),
      insertText: (text) => native.current?.insertText(text) ?? Promise.resolve(),
      setSelection: (start, end = start) => native.current?.setSelection(start, end) ?? Promise.resolve(),
      unstable_benchmark: (kind, seconds) =>
        native.current?.unstable_benchmark(kind, seconds) ?? Promise.reject(new Error("The editor isn't mounted")),
    }),
    [],
  );

  return (
    <NativeEditor
      {...rest}
      ref={native}
      value={controlled ? { text: value, eventCount: eventCount.current } : undefined}
      options={nativeOptions(options)}
      openLinks={!onLinkPress}
      onNativeChange={(event) => {
        eventCount.current = event.nativeEvent.eventCount;
        onChangeText?.(event.nativeEvent.text);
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
      unstable_slots={slots ? { names: slots.names ?? [], inline: slots.inline ?? false } : undefined}
      onNativeSlots={(event) => setHosted(event.nativeEvent)}
    >
      {slots
        ? hosted.slots.map((slot) => <SlotView key={slot.id} slot={slot} width={hosted.width} slots={slots} />)
        : null}
    </NativeEditor>
  );
}

/** Experimental methods, for measuring. */
export interface Unstable_EditorMethods {
  /** Scrolls the text top to bottom and back, or types into it, and reports frame times. */
  unstable_benchmark(kind: "scroll" | "type", seconds: number): Promise<Unstable_BenchmarkReport>;
}
