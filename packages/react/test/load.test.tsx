// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// Loading the core. The setup loads the real one at once, so here the
// component sees a core that says it isn't ready until the test lets it
// finish, as a page sees while the module downloads.

import { act, createRef } from "react";
import { beforeEach, expect, test, vi } from "vitest";
import { load, QuietmarkEditor, type QuietmarkEditorRef } from "../src/index.js";
import { render } from "./render.js";

const core = vi.hoisted(() => {
  const state = { ready: false, finish: () => {}, loading: Promise.resolve() };
  return {
    state,
    reset() {
      state.ready = false;
      state.loading = new Promise<void>((resolve) => {
        state.finish = () => {
          state.ready = true;
          resolve();
        };
      });
    },
  };
});

vi.mock("@quietmark/core", async (real) => ({
  ...(await real<typeof import("@quietmark/core")>()),
  isReady: () => core.state.ready,
  init: vi.fn(() => core.state.loading),
}));

const { init } = await import("@quietmark/core");

beforeEach(() => {
  core.reset();
  vi.mocked(init).mockClear();
});

test("the editor loads the core, and holds the text's room until it has", async () => {
  const ref = createRef<QuietmarkEditorRef>();
  const onChangeText = vi.fn();
  const page = await render(
    <QuietmarkEditor ref={ref} className="notes" defaultValue={"# Title\n\nSome **text**"} onChangeText={onChangeText} />,
  );
  const box = page.querySelector<HTMLElement>(".qm-editor");
  expect(box?.getAttribute("aria-busy")).toBe("true");
  expect(box?.hasAttribute("contenteditable")).toBe(false);
  // The lines, hidden, so the box is about the editor's height.
  expect([...(box?.querySelectorAll("p") ?? [])].map((line) => [line.textContent, line.style.visibility])).toEqual([
    ["# Title", "hidden"],
    ["", "hidden"],
    ["Some **text**", "hidden"],
  ]);
  expect(ref.current?.view).toBeNull();
  // Without a URL it loads from beside the core's script.
  expect(init).toHaveBeenCalledWith(undefined);

  // A ref call waits for the editor.
  const text = ref.current?.getText();
  const typed = ref.current?.insertText("!");

  await act(async () => {
    core.state.finish();
    await core.state.loading;
  });
  const view = ref.current?.view;
  expect(view?.dom).toBe(box);
  expect(box?.hasAttribute("aria-busy")).toBe(false);
  expect(box?.getAttribute("contenteditable")).toBe("true");
  expect(box?.classList.contains("notes")).toBe(true);
  expect(await text).toBe("# Title\n\nSome **text**");
  await act(async () => typed);
  expect(onChangeText).toHaveBeenCalledWith("!# Title\n\nSome **text**");
});

test("the wasm prop says where the core loads from", async () => {
  await render(<QuietmarkEditor wasm="/assets/quietmark_bg.wasm" placeholder="Write" />);
  expect(init).toHaveBeenCalledWith("/assets/quietmark_bg.wasm");
  await act(async () => {
    core.state.finish();
    await core.state.loading;
  });
});

test("an app that calls load first decides where the core comes from", async () => {
  const loaded = load("/static/core.wasm");
  const page = await render(<QuietmarkEditor placeholder="Write" />);
  expect(page.querySelector(".qm-placeholder")?.getAttribute("data-placeholder")).toBe("Write");
  expect(vi.mocked(init).mock.calls[0]).toEqual(["/static/core.wasm"]);
  await act(async () => {
    core.state.finish();
    await loaded;
  });
  expect(page.querySelector(".ProseMirror")).not.toBeNull();
});

test("a load that fails says how to fix it", async () => {
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.mocked(init).mockImplementationOnce(() => Promise.reject(new Error("404")));
  const page = await render(<QuietmarkEditor defaultValue="text" />);
  await act(async () => {});
  expect(errors).toHaveBeenCalledTimes(1);
  expect(String(errors.mock.calls[0]?.[0])).toContain("`wasm` prop");
  expect(page.querySelector(".qm-editor")?.getAttribute("aria-busy")).toBe("true");
  errors.mockRestore();
});
