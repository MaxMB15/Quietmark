// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// The core is a WebAssembly module, loaded once per page. An editor loads
// it if the app hasn't, and shows an empty box of the right size until it
// has. An app whose bundler moves the module passes its URL, here or in
// the `wasm` prop.

import { type InitInput, init, isReady } from "@quietmark/core";

/** Where the core loads from: a URL, a response, bytes or a compiled module, or a promise of one. */
export type WasmInput = InitInput | Promise<InitInput>;

const listeners = new Set<() => void>();

/**
 * Loads the core. Without `input` it fetches `quietmark_bg.wasm` from
 * beside the core's script. Every editor on the page waits for it, so an
 * app can call this before it renders one. A call while a load is under
 * way returns that load; a call after one failed tries again.
 */
export function load(input?: WasmInput): Promise<void> {
  return init(input).then(() => {
    for (const listener of listeners) listener();
  });
}

/** Calls `listener` when a load finishes, for `useSyncExternalStore`. */
export function subscribeLoaded(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export { isReady };

/** What a server renders: the core never loads there. */
export const notReady = (): boolean => false;

/** Says once per input why the core didn't load, and how to fix it. */
const told = new Set<unknown>();
export function reportLoadFailure(input: WasmInput | undefined, error: unknown): void {
  if (told.has(input)) return;
  told.add(input);
  console.error(
    input === undefined
      ? "quietmark: the core's WebAssembly didn't load from beside its script. " +
          "A bundler that moves files needs its URL: pass it in the `wasm` prop or to `load()`. " +
          "See https://github.com/MaxMB15/Quietmark/tree/main/packages/react#loading-the-core"
      : "quietmark: the core's WebAssembly didn't load from the input given.",
    error,
  );
}
