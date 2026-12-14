// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// The component on a server, as Next.js renders it: no window, no
// document and no core. It renders the box the editor will take, and
// touches nothing that isn't there.

import { renderToString } from "react-dom/server";
import { expect, test } from "vitest";
import { defineDirective, QuietmarkEditor } from "../src/index.js";

const tag = defineDirective({ name: "tag", forms: ["text"], render: (d) => <b>{d.label?.text}</b> });

test("the component renders on a server", () => {
  expect(typeof window).toBe("undefined");
  expect(typeof document).toBe("undefined");

  const html = renderToString(
    <QuietmarkEditor
      id="note"
      className="notes"
      style={{ minHeight: 120 }}
      defaultValue={"# Notes\n\n- milk :tag[food]"}
      directives={[tag]}
      options="message"
      autoFocus
    />,
  );
  expect(html).toContain('id="note"');
  expect(html).toContain('class="qm-editor notes"');
  expect(html).toContain("min-height:120px");
  expect(html).toContain('aria-busy="true"');
  expect(html).toContain(">- milk :tag[food]</p>");
  expect(html).not.toContain("contenteditable");

  const empty = renderToString(<QuietmarkEditor value="" placeholder="Write something" editable={false} />);
  expect(empty).toContain('data-placeholder="Write something"');
  expect(empty).toContain('aria-readonly="true"');
});
