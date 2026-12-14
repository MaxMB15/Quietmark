// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// The component in a jsdom page, with the core loaded: what the app hears
// as the user types, a value and marks the app controls, read-only, the
// presets, directives drawn with React, the ref, and strict mode's second
// mount.

import type { Mark } from "@quietmark/core";
import { quietmarkKey } from "@quietmark/prosemirror";
import type { EditorView } from "prosemirror-view";
import { act, Activity, createContext, createRef, StrictMode, useContext, useState } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
import { defineDirective, QuietmarkEditor, type QuietmarkEditorRef, type Selection } from "../src/index.js";
import { focus, press, render, select, type, unmount } from "./render.js";

/** The editor's view, once the component made it. */
function viewOf(ref: { current: QuietmarkEditorRef | null }): EditorView {
  const view = ref.current?.view;
  if (!view) throw new Error("no editor");
  return view;
}

const textOf = (view: EditorView) => view.state.doc.textBetween(0, view.state.doc.content.size, "\n");
const marksOf = (view: EditorView) => quietmarkKey.getState(view.state)?.marks;
const lastArg = (mock: { mock: { calls: unknown[][] } }) => mock.mock.calls.at(-1)?.[0];

describe("typing", () => {
  test("the app hears the Markdown as typed, and markers hide away from the caret", async () => {
    const ref = createRef<QuietmarkEditorRef>();
    const onChange = vi.fn();
    const onChangeText = vi.fn();
    const onSelectionChange = vi.fn();
    const page = await render(
      <QuietmarkEditor
        ref={ref}
        defaultValue="Buy "
        onChange={onChange}
        onChangeText={onChangeText}
        onSelectionChange={onSelectionChange}
      />,
    );
    const view = viewOf(ref);
    // The element React rendered is the editor.
    expect(page.querySelectorAll(".qm-editor")).toHaveLength(1);
    expect(view.dom).toBe(page.querySelector(".qm-editor"));
    expect(view.dom.classList.contains("ProseMirror")).toBe(true);

    await select(view, 4);
    onSelectionChange.mockClear();
    await type(view, "**milk**");
    expect(onChangeText.mock.calls.map(([text]) => text)).toEqual([
      "Buy *",
      "Buy **",
      "Buy **m",
      "Buy **mi",
      "Buy **mil",
      "Buy **milk",
      "Buy **milk*",
      "Buy **milk**",
    ]);
    expect(lastArg(onChange)).toEqual({ text: "Buy **milk**", marks: [] });
    expect(lastArg(onSelectionChange)).toEqual({ start: 12, end: 12 } satisfies Selection);
    expect(await ref.current?.getText()).toBe("Buy **milk**");

    // At the caret the markers show; away from it they hide.
    await focus(view);
    expect([...view.dom.querySelectorAll(".qm-marker")].map((node) => node.textContent)).toEqual(["**", "**"]);
    await select(view, 0);
    expect([...view.dom.querySelectorAll(".qm-hidden")].map((node) => node.textContent)).toEqual(["**", "**"]);
    expect(view.dom.querySelector(".qm-strong")?.textContent).toBe("milk");
  });

  test("Enter goes to the core, and Mod-z undoes", async () => {
    const ref = createRef<QuietmarkEditorRef>();
    await render(<QuietmarkEditor ref={ref} defaultValue="- milk" />);
    const view = viewOf(ref);
    await focus(view);
    await select(view, 6);
    expect(await press(view, "Enter")).toBe(true);
    expect(textOf(view)).toBe("- milk\n- ");
    // jsdom isn't a Mac, so Mod is Control.
    expect(await press(view, "z", { ctrlKey: true })).toBe(true);
    expect(textOf(view)).toBe("- milk");
    expect(await press(view, "y", { ctrlKey: true })).toBe(true);
    expect(textOf(view)).toBe("- milk\n- ");
  });

  test("the placeholder shows while the text is empty", async () => {
    const ref = createRef<QuietmarkEditorRef>();
    const page = await render(<QuietmarkEditor ref={ref} placeholder="Write something" />);
    const view = viewOf(ref);
    const hint = () => page.querySelector("p.qm-placeholder")?.getAttribute("data-placeholder");
    expect(hint()).toBe("Write something");
    expect(view.dom.getAttribute("aria-placeholder")).toBe("Write something");
    await type(view, "a");
    expect(hint()).toBeUndefined();
    await act(async () => ref.current?.setText(""));
    expect(hint()).toBe("Write something");
    await render(<QuietmarkEditor ref={ref} placeholder="Say hello" />);
    expect(hint()).toBe("Say hello");
  });
});

describe("a controlled editor", () => {
  let setOutside: (text: string) => void = () => {};

  function Controlled({ onSelectionChange }: { onSelectionChange?: (selection: Selection) => void }) {
    const [text, setText] = useState("Hello");
    setOutside = setText;
    return (
      <QuietmarkEditor
        ref={controlledRef}
        value={text}
        onChangeText={(next) => {
          changes.push(next);
          setText(next);
        }}
        onSelectionChange={onSelectionChange}
      />
    );
  }
  const controlledRef = createRef<QuietmarkEditorRef>();
  let changes: string[] = [];

  test("follows the app's value and keeps the caret in its place in the text", async () => {
    changes = [];
    const onSelectionChange = vi.fn();
    await render(<Controlled onSelectionChange={onSelectionChange} />);
    const view = viewOf(controlledRef);
    await select(view, 5);
    await type(view, "!");
    expect(textOf(view)).toBe("Hello!");
    expect(changes).toEqual(["Hello!"]);

    // Text put in before the caret moves it along, and only the selection is reported.
    onSelectionChange.mockClear();
    await act(async () => setOutside("Well, Hello!"));
    expect(textOf(view)).toBe("Well, Hello!");
    expect(changes).toEqual(["Hello!"]);
    expect(onSelectionChange.mock.calls).toEqual([[{ start: 12, end: 12 }]]);

    // Text changed after the caret leaves it where it was, and says nothing.
    await select(view, 2);
    onSelectionChange.mockClear();
    await act(async () => setOutside("Well, Hello there!"));
    expect(textOf(view)).toBe("Well, Hello there!");
    expect(onSelectionChange).not.toHaveBeenCalled();
    expect(view.state.selection.head).toBe(3);

    // The app's values aren't edits: undo takes back the typing instead.
    expect(await press(view, "z", { ctrlKey: true })).toBe(true);
    expect(textOf(view)).toBe("Well, Hello there");
    expect(changes.at(-1)).toBe("Well, Hello there");
  });

  test("goes back to the app's value when the app keeps it", async () => {
    const ref = createRef<QuietmarkEditorRef>();
    const onChangeText = vi.fn();
    await render(<QuietmarkEditor ref={ref} value="abc" onChangeText={onChangeText} />);
    const view = viewOf(ref);
    await select(view, 3);
    await type(view, "x");
    expect(onChangeText).toHaveBeenCalledWith("abcx");
    expect(textOf(view)).toBe("abc");
  });

  test("a value that differs only inside a surrogate pair replaces the pair whole", async () => {
    const ref = createRef<QuietmarkEditorRef>();
    await render(<QuietmarkEditor ref={ref} value="a😀b" />);
    await render(<QuietmarkEditor ref={ref} value="a😁b" />);
    const view = viewOf(ref);
    expect(textOf(view)).toBe("a😁b");
    expect(quietmarkKey.getState(view.state)?.core.text).toBe("a😁b");
  });
});

describe("read-only", () => {
  test("editable={false} keeps the caret out, and editable turns it back", async () => {
    const ref = createRef<QuietmarkEditorRef>();
    const page = await render(<QuietmarkEditor ref={ref} defaultValue="**bold**" editable={false} />);
    const view = viewOf(ref);
    expect(view.editable).toBe(false);
    expect(view.dom.getAttribute("contenteditable")).toBe("false");
    expect(page.querySelector(".qm-editor")?.getAttribute("aria-readonly")).toBe("true");
    expect(quietmarkKey.getState(view.state)?.reading).toBe(true);

    await render(<QuietmarkEditor ref={ref} defaultValue="**bold**" editable />);
    expect(ref.current?.view).toBe(view);
    expect(view.editable).toBe(true);
    expect(view.dom.getAttribute("contenteditable")).toBe("true");
    expect(quietmarkKey.getState(view.state)?.reading).toBe(false);
  });
});

describe("options", () => {
  const text = "- milk\n- [ ] eggs\n\n```\ncode\n```";
  const count = (view: EditorView, selector: string) => view.dom.querySelectorAll(selector).length;

  test("note draws bullets, boxes and folds fences; message only hides markers", async () => {
    const ref = createRef<QuietmarkEditorRef>();
    await render(<QuietmarkEditor ref={ref} defaultValue={text} />);
    const view = viewOf(ref);
    expect(count(view, ".qm-bullet")).toBe(1);
    expect(count(view, "input.qm-task")).toBe(1);
    expect(count(view, ".qm-folded")).toBe(2);

    await render(<QuietmarkEditor ref={ref} defaultValue={text} options="message" />);
    expect(ref.current?.view).toBe(view);
    expect(count(view, ".qm-bullet")).toBe(0);
    expect(count(view, "input.qm-task")).toBe(0);
    expect(count(view, ".qm-folded")).toBe(0);

    // Without boxes, the task's `-` is a bullet too.
    await render(<QuietmarkEditor ref={ref} defaultValue={text} options={{ preset: "message", bullets: true }} />);
    expect(count(view, ".qm-bullet")).toBe(2);
    expect(count(view, "input.qm-task")).toBe(0);
    expect(count(view, ".qm-folded")).toBe(0);

    // An object starts from the note preset.
    await render(<QuietmarkEditor ref={ref} defaultValue={text} options={{ tasks: false }} />);
    expect(count(view, ".qm-bullet")).toBe(2);
    expect(count(view, "input.qm-task")).toBe(0);
    expect(count(view, ".qm-folded")).toBe(2);
  });

  test('options="message" from the start', async () => {
    const ref = createRef<QuietmarkEditorRef>();
    await render(<QuietmarkEditor ref={ref} defaultValue={text} options="message" />);
    expect(count(viewOf(ref), ".qm-bullet")).toBe(0);
  });

  test("linkClick and className change on a running editor", async () => {
    const ref = createRef<QuietmarkEditorRef>();
    await render(<QuietmarkEditor ref={ref} className="notes" defaultValue="[a](https://example.com)" />);
    const view = viewOf(ref);
    expect([...view.dom.classList]).toEqual(expect.arrayContaining(["qm-editor", "notes", "ProseMirror", "qm-links-open"]));
    await render(
      <QuietmarkEditor
        ref={ref}
        className="notes wide"
        linkClick="edit"
        style={{ minHeight: 120, ["--qm-primary" as string]: "#8250df" }}
        defaultValue="[a](https://example.com)"
      />,
    );
    expect(ref.current?.view).toBe(view);
    expect([...view.dom.classList]).toEqual(expect.arrayContaining(["qm-editor", "notes", "wide", "ProseMirror"]));
    expect(view.dom.classList.contains("qm-links-open")).toBe(false);
    expect(view.dom.style.minHeight).toBe("120px");
    expect(view.dom.style.getPropertyValue("--qm-primary")).toBe("#8250df");
    await render(<QuietmarkEditor ref={ref} className="wide" defaultValue="[a](https://example.com)" />);
    expect(view.dom.classList.contains("notes")).toBe(false);
    expect(view.dom.classList.contains("qm-links-open")).toBe(true);
    expect(view.dom.classList.contains("ProseMirror")).toBe(true);
  });
});

describe("marks", () => {
  const ada: Mark = { id: "ada", kind: "person", range: { from: 6, to: 9 } };

  test("marks go in, move with the text, and come back out", async () => {
    const ref = createRef<QuietmarkEditorRef>();
    const onChange = vi.fn();
    await render(
      <QuietmarkEditor
        ref={ref}
        defaultValue="Hello Ada"
        defaultMarks={[ada]}
        markStyles={{ person: { background: "rgb(1, 2, 3)" } }}
        onChange={onChange}
      />,
    );
    const view = viewOf(ref);
    const pill = view.dom.querySelector<HTMLElement>('[data-mark="ada"]');
    expect(pill?.textContent).toBe("Ada");
    expect(pill?.style.backgroundColor).toBe("rgb(1, 2, 3)");

    await select(view, 0);
    await type(view, "Oh ");
    expect(lastArg(onChange)).toEqual({ text: "Oh Hello Ada", marks: [{ ...ada, range: { from: 9, to: 12 } }] });

    await select(view, 12);
    await act(async () => ref.current?.insertText(" and "));
    await act(async () => ref.current?.insertMark({ id: "bo", kind: "person", text: "Bo" }));
    expect(lastArg(onChange)).toEqual({
      text: "Oh Hello Ada and Bo",
      marks: [
        { ...ada, range: { from: 9, to: 12 } },
        { id: "bo", kind: "person", range: { from: 17, to: 19 } },
      ],
    });

    // setMarks calls nothing.
    onChange.mockClear();
    await act(async () => ref.current?.setMarks([]));
    expect(marksOf(view)).toEqual([]);
    expect(onChange).not.toHaveBeenCalled();
  });

  test("an app that controls the marks and the text holds the same marks as the editor", async () => {
    const ref = createRef<QuietmarkEditorRef>();
    let marksOutside: (marks: Mark[]) => void = () => {};
    let held: Mark[] = [];
    function Composer() {
      const [text, setText] = useState("Hi ");
      const [marks, setMarks] = useState<Mark[]>([]);
      marksOutside = setMarks;
      held = marks;
      return (
        <QuietmarkEditor
          ref={ref}
          value={text}
          marks={marks}
          onChange={(change) => {
            setText(change.text);
            setMarks(change.marks);
          }}
        />
      );
    }
    await render(<Composer />);
    const view = viewOf(ref);
    await select(view, 3);
    await act(async () => ref.current?.insertMark({ id: "ada", kind: "person", text: "Ada" }));
    const mark: Mark = { id: "ada", kind: "person", range: { from: 3, to: 6 } };
    expect(held).toEqual([mark]);
    expect(marksOf(view)).toEqual([mark]);

    // The app's marks replace the editor's, and the text stays.
    await act(async () => marksOutside([]));
    expect(marksOf(view)).toEqual([]);
    expect(textOf(view)).toBe("Hi Ada");
    expect(view.dom.querySelector("[data-mark]")).toBeNull();
  });
});

describe("directives", () => {
  const Theme = createContext("plain");
  const tag = defineDirective({
    name: "tag",
    forms: ["text"],
    render: (d, ctx) => <Tag label={d.label?.text ?? ""} readonly={ctx.readonly} />,
  });
  function Tag({ label, readonly }: { label: string; readonly: boolean }) {
    const theme = useContext(Theme);
    return (
      <b className="tag" data-theme={theme} data-readonly={String(readonly)}>
        {label}
      </b>
    );
  }

  test("a directive draws with React, inside the app's tree", async () => {
    const ref = createRef<QuietmarkEditorRef>();
    const editor = (editable: boolean) => (
      <Theme.Provider value="warm">
        <QuietmarkEditor ref={ref} directives={[tag]} editable={editable} defaultValue="Filed under :tag[travel]." />
      </Theme.Provider>
    );
    const page = await render(editor(true));
    const drawn = () => page.querySelector<HTMLElement>(".qm-directive b.tag");
    expect(drawn()?.textContent).toBe("travel");
    expect(drawn()?.dataset.theme).toBe("warm");
    expect(drawn()?.dataset.readonly).toBe("false");

    await render(editor(false));
    expect(drawn()?.dataset.readonly).toBe("true");

    // The directive leaves the text, and its drawing unmounts.
    await act(async () => ref.current?.setText("Nothing filed."));
    expect(drawn()).toBeNull();
  });

  test("strict mode draws each directive once", async () => {
    const page = await render(
      <StrictMode>
        <QuietmarkEditor directives={[tag]} defaultValue=":tag[one] and :tag[two]" />
      </StrictMode>,
    );
    expect([...page.querySelectorAll(".qm-directive b.tag")].map((node) => node.textContent)).toEqual(["one", "two"]);
  });
});

describe("links", () => {
  /** A plain click on the link, as a mouse gives it. */
  async function click(page: HTMLElement): Promise<void> {
    const link = page.querySelector(".qm-link");
    if (!link) throw new Error("no link");
    await act(async () => {
      link.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, detail: 1 }));
      window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0, detail: 1 }));
    });
  }

  test("onLinkPress hears a link clicked open, in place of a new window", async () => {
    const opened = vi.spyOn(window, "open").mockImplementation(() => null);
    const onLinkPress = vi.fn();
    const page = await render(<QuietmarkEditor defaultValue="See [docs](https://example.com/docs)." onLinkPress={onLinkPress} />);
    await click(page);
    expect(onLinkPress).toHaveBeenCalledTimes(1);
    expect(onLinkPress.mock.calls[0]?.[0]).toEqual({ url: "https://example.com/docs" });
    expect(opened).not.toHaveBeenCalled();

    // Without it, a web link opens in a new window.
    await render(<QuietmarkEditor defaultValue="See [docs](https://example.com/docs)." />);
    await click(page);
    expect(opened).toHaveBeenCalledWith("https://example.com/docs", "_blank", "noopener,noreferrer");
    opened.mockRestore();
  });
});

describe("the ref", () => {
  test("setText replaces the text, clears undo and reports it", async () => {
    const ref = createRef<QuietmarkEditorRef>();
    const onChange = vi.fn();
    const onChangeText = vi.fn();
    const onSelectionChange = vi.fn();
    await render(
      <QuietmarkEditor
        ref={ref}
        defaultValue="one"
        onChange={onChange}
        onChangeText={onChangeText}
        onSelectionChange={onSelectionChange}
      />,
    );
    const view = viewOf(ref);
    await select(view, 3);
    await type(view, "!");
    await act(async () => ref.current?.setText("two"));
    expect(textOf(view)).toBe("two");
    expect(lastArg(onChange)).toEqual({ text: "two", marks: [] });
    expect(lastArg(onChangeText)).toBe("two");
    expect(await press(view, "z", { ctrlKey: true })).toBe(false);
    expect(textOf(view)).toBe("two");

    onSelectionChange.mockClear();
    await act(async () => ref.current?.setSelection(1, 2));
    expect(onSelectionChange.mock.calls).toEqual([[{ start: 1, end: 2 }]]);
    // Offsets past the text stay inside it.
    await act(async () => ref.current?.setSelection(99));
    expect(lastArg(onSelectionChange)).toEqual({ start: 3, end: 3 });

    await act(async () => ref.current?.focus());
    expect(document.activeElement).toBe(view.dom);
    await act(async () => ref.current?.blur());
    expect(document.activeElement).not.toBe(view.dom);
  });

  test("onFocus and onBlur", async () => {
    const ref = createRef<QuietmarkEditorRef>();
    const onFocus = vi.fn();
    const onBlur = vi.fn();
    await render(<QuietmarkEditor ref={ref} autoFocus onFocus={onFocus} onBlur={onBlur} />);
    expect(document.activeElement).toBe(viewOf(ref).dom);
    expect(onFocus).toHaveBeenCalledTimes(1);
    await act(async () => ref.current?.blur());
    expect(onBlur).toHaveBeenCalledTimes(1);
  });
});

describe("mounting", () => {
  test("strict mode's second mount leaves one editor, and unmounting leaves nothing behind", async () => {
    const added = vi.spyOn(window, "addEventListener");
    const removed = vi.spyOn(window, "removeEventListener");
    const ref = createRef<QuietmarkEditorRef>();
    const onChangeText = vi.fn();
    const page = await render(
      <StrictMode>
        <QuietmarkEditor ref={ref} defaultValue="one" onChangeText={onChangeText} />
      </StrictMode>,
    );
    const view = viewOf(ref);
    expect(view.isDestroyed).toBe(false);
    expect(page.querySelectorAll(".ProseMirror")).toHaveLength(1);
    expect(view.dom.querySelectorAll("p")).toHaveLength(1);
    expect(view.dom.textContent).toBe("one");

    await select(view, 3);
    await type(view, "!");
    expect(onChangeText.mock.calls).toEqual([["one!"]]);

    await unmount();
    expect(view.isDestroyed).toBe(true);
    expect(ref.current).toBeNull();
    const count = (spy: typeof added, type: string) => spy.mock.calls.filter(([name]) => name === type).length;
    for (const type of ["mouseup", "scroll", "keydown"]) expect(count(removed, type)).toBe(count(added, type));
    added.mockRestore();
    removed.mockRestore();
  });

  test("a hidden tree shown again keeps the text and undo", async () => {
    const ref = createRef<QuietmarkEditorRef>();
    const editor = (mode: "visible" | "hidden") => (
      <Activity mode={mode}>
        <QuietmarkEditor ref={ref} defaultValue="one" />
      </Activity>
    );
    await render(editor("visible"));
    const first = viewOf(ref);
    await select(first, 3);
    await type(first, " two");
    await render(editor("hidden"));
    expect(first.isDestroyed).toBe(true);
    await render(editor("visible"));
    const again = viewOf(ref);
    expect(again).not.toBe(first);
    expect(textOf(again)).toBe("one two");
    expect(await press(again, "z", { ctrlKey: true })).toBe(true);
    expect(textOf(again)).toBe("one");
  });

  test("server HTML hydrates without a mismatch, then becomes the editor", async () => {
    const element = <QuietmarkEditor className="notes" defaultValue={"# Notes\n\n- milk"} placeholder="Write" />;
    const html = renderToString(element);
    const page = document.body.appendChild(document.createElement("div"));
    page.innerHTML = html;
    expect(page.querySelectorAll("p")).toHaveLength(3);
    const errors = vi.spyOn(console, "error");
    let hydrated: ReturnType<typeof hydrateRoot> | undefined;
    await act(async () => {
      hydrated = hydrateRoot(page, element);
    });
    expect(errors).not.toHaveBeenCalled();
    const dom = page.querySelector(".qm-editor");
    expect(dom?.classList.contains("ProseMirror")).toBe(true);
    expect(dom?.getAttribute("contenteditable")).toBe("true");
    expect(dom?.hasAttribute("aria-busy")).toBe(false);
    expect(dom?.querySelector(".qm-bullet")).not.toBeNull();
    await act(async () => hydrated?.unmount());
    page.remove();
    errors.mockRestore();
  });
});
