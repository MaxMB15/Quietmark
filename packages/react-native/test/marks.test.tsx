// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// What the editor's marks props, events and methods hand the native editor,
// and what its events call. The native editor decides when a prop changes
// the text; these check what reaches it and what comes back.

import { createRef, useState } from "react";
import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";

import { QuietmarkEditor } from "../src/QuietmarkEditor";
import type { Mark, QuietmarkEditorRef } from "../src/types";

const file: Mark = { id: "f", kind: "file", range: { from: 4, to: 12 } };
const person: Mark = { id: "p", kind: "person", range: { from: 0, to: 3 } };

let renderer: ReactTestRenderer | undefined;
let native: Record<string, ReturnType<typeof vi.fn>>;

afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
});

function mount(element: React.ReactElement): ReactTestRenderer {
  native = {
    insertMark: vi.fn(() => Promise.resolve()),
    setMarks: vi.fn(() => Promise.resolve()),
  };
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

/** Sends what the native editor sends after an edit: the change, then the selection. */
function edit(root: ReactTestRenderer, text: string, marks: Mark[], eventCount: number, caret: number) {
  act(() => editor(root).props.onNativeChange({ nativeEvent: { text, marks, eventCount } }));
  act(() => editor(root).props.onNativeSelection({ nativeEvent: { start: caret, end: caret } }));
}

describe("marks", () => {
  it("reports an edit to onChange with the text and marks, then to onChangeText, then the selection", () => {
    const heard: unknown[] = [];
    const root = mount(
      <QuietmarkEditor
        onChange={(change) => heard.push(["change", change])}
        onChangeText={(text) => heard.push(["text", text])}
        onSelectionChange={(selection) => heard.push(["selection", selection])}
      />,
    );
    edit(root, "Ask @main.rs", [file], 1, 12);
    expect(heard).toEqual([
      ["change", { text: "Ask @main.rs", marks: [file] }],
      ["text", "Ask @main.rs"],
      ["selection", { start: 12, end: 12 }],
    ]);
  });

  it("gives the editor marks from props with the latest change's count, and calls nothing", () => {
    const heard: string[] = [];
    let setMarks: (marks: Mark[]) => void = () => {};
    function App() {
      const [text, setText] = useState("Ask @main.rs");
      const [marks, set] = useState<Mark[]>([file]);
      setMarks = set;
      return (
        <QuietmarkEditor
          value={text}
          marks={marks}
          onChange={(change) => {
            heard.push("change");
            setText(change.text);
            set(change.marks);
          }}
          onChangeText={() => heard.push("text")}
          onSelectionChange={() => heard.push("selection")}
        />
      );
    }
    const root = mount(<App />);
    expect(editor(root).props.value).toEqual({ text: "Ask @main.rs", marks: [file], eventCount: 0 });

    edit(root, "Ask @main.rs!", [file], 3, 13);
    heard.length = 0;
    act(() => setMarks([]));
    expect(editor(root).props.value).toEqual({ text: "Ask @main.rs!", marks: [], eventCount: 3 });
    act(() => setMarks([person, file]));
    expect(editor(root).props.value).toEqual({ text: "Ask @main.rs!", marks: [person, file], eventCount: 3 });
    expect(heard).toEqual([]);
  });

  it("leaves the text to the editor when the app controls only the marks", () => {
    const root = mount(<QuietmarkEditor defaultValue="Ask @main.rs" marks={[file]} />);
    expect(editor(root).props.defaultValue).toBe("Ask @main.rs");
    expect(editor(root).props.value).toEqual({ marks: [file], eventCount: 0 });
    expect("text" in editor(root).props.value).toBe(false);
  });

  it("sends marks the app kept after an edit it turned down, with that edit's count", () => {
    const root = mount(<QuietmarkEditor defaultValue="Ask @main.rs" marks={[file]} onChange={() => {}} />);
    // The edit took the mark, and the app keeps it.
    edit(root, "Ask ", [], 1, 4);
    expect(editor(root).props.value).toEqual({ marks: [file], eventCount: 1 });
  });

  it("gives the editor its starting marks with its starting text", () => {
    const root = mount(<QuietmarkEditor defaultValue="Ask @main.rs" defaultMarks={[file]} />);
    expect(editor(root).props.defaultValue).toBe("Ask @main.rs");
    expect(editor(root).props.defaultMarks).toEqual([file]);
    expect(editor(root).props.value).toBeUndefined();
  });

  it("gives the editor the styles by kind", () => {
    const styles = { file: { background: "#e8f0fe", foreground: "#1a56db", radius: 4 } };
    const root = mount(<QuietmarkEditor markStyles={styles} />);
    expect(editor(root).props.markStyles).toEqual(styles);
  });

  it("inserts a mark and sets marks through the ref", async () => {
    const ref = createRef<QuietmarkEditorRef>();
    mount(<QuietmarkEditor ref={ref} />);
    await act(() => ref.current!.insertMark({ id: "f", kind: "file", text: "@main.rs" }));
    expect(native.insertMark).toHaveBeenCalledWith("f", "file", "@main.rs");
    await act(() => ref.current!.setMarks([file]));
    expect(native.setMarks).toHaveBeenCalledWith([file]);
  });
});
