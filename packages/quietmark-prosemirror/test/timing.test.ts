// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// Times keystrokes in a note of about 100 KB under jsdom: a letter typed in
// a paragraph, and a fence opened and closed near the top, which changes
// how everything below it reads. Each keystroke is split into the core's
// part, the plugin's drawing and the view's update of the DOM. jsdom lays
// nothing out, so this isn't a browser's frame time; it compares one build
// with another on the same machine.
//
// It runs only when asked:
//
//     QUIETMARK_TIMING=1 pnpm vitest run test/timing.test.ts

import type { Document } from "quietmark";
import { EditorState, TextSelection, type Transaction } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { expect, test } from "vitest";
import { quietmark, quietmarkKey } from "../src/index.js";
import { docOf, posAt, schema, textOf } from "../src/schema.js";

/** One section of a note, as the core's bench repeats it. */
const SECTION = `## Week notes

Planning went well. We agreed on the **next steps** and wrote them down in
the [tracker][t], with a few open questions for later.[^q]

- [ ] Write the summary
- [x] Send the invites
- [ ] Book a room for *Thursday*
  - with a screen

1. Read the draft
2. Leave comments

> A quote someone said in the meeting,
> over two lines.

\`\`\`rust
fn main() {
    println!("hello");
}
\`\`\`

| Name | Role |
| --- | --- |
| Ana | Lead |
| Ben | Design |

Some \`inline code\`, a link to <https://example.com>, and ~~old~~ text.

[t]: https://example.com/tracker
[^q]: Open questions go here.

`;

const ROUNDS = 20;
const WARMUP = 3;

interface Times {
  core: number[];
  draw: number[];
  view: number[];
}

const asked = !!process.env.QUIETMARK_TIMING;

test.runIf(asked)("keystrokes in a 100 KB note", () => {
  let text = "";
  while (text.length < 100 * 1024) text += SECTION;
  const doc = docOf(text);
  const caret = text.indexOf("Planning");
  const state = EditorState.create({
    schema,
    doc,
    selection: TextSelection.create(doc, posAt(doc, caret)),
    plugins: [quietmark()],
  });
  const place = document.createElement("div");
  document.body.append(place);
  const view = new EditorView(place, { state });
  view.dispatch(view.state.tr.setMeta(quietmarkKey, { focused: true }));

  // The core's share, timed around each call into it.
  const core = quietmarkKey.getState(view.state)!.core as Document;
  let inCore = 0;
  const replace = core.replace.bind(core);
  core.replace = (range, insert) => {
    const start = performance.now();
    const changed = replace(range, insert);
    inCore += performance.now() - start;
    return changed;
  };

  /** Dispatches `tr` in two steps, the plugin's and the view's, and times each. */
  const run = (tr: Transaction, into: Times | null) => {
    inCore = 0;
    const start = performance.now();
    const next = view.state.apply(tr);
    const drawn = performance.now();
    view.updateState(next);
    const done = performance.now();
    if (into) {
      into.core.push(inCore);
      into.draw.push(drawn - start - inCore);
      into.view.push(done - drawn);
    }
  };
  const fresh = (): Times => ({ core: [], draw: [], view: [] });
  const at = (offset: number) => posAt(view.state.doc, offset);

  // A letter typed in a paragraph halfway down, and taken off again.
  const paragraph = text.indexOf("Planning went well", text.length / 2) + "Planning".length;
  const typed = fresh();
  for (let round = -WARMUP; round < ROUNDS; round++) {
    run(view.state.tr.insertText("x", at(paragraph)), round >= 0 ? typed : null);
    run(view.state.tr.delete(at(paragraph), at(paragraph + 1)), null);
  }

  // A tilde fence typed near the top takes in all the rest, and its last
  // mark taken off gives it back.
  const line = text.indexOf("Planning") - 1;
  run(view.state.tr.insertText("\n\n~~", at(line)), null);
  const opened = fresh();
  const closed = fresh();
  for (let round = -WARMUP; round < ROUNDS; round++) {
    run(view.state.tr.insertText("~", at(line + 4)), round >= 0 ? opened : null);
    run(view.state.tr.delete(at(line + 4), at(line + 5)), round >= 0 ? closed : null);
  }
  run(view.state.tr.delete(at(line), at(line + 4)), null);
  expect(textOf(view.state.doc)).toBe(text);

  const lines = [
    `${text.length} characters, ${quietmarkKey.getState(view.state)!.blocks.length} blocks`,
    report("type in a paragraph", typed),
    report("type a fence near the top", opened),
    report("take that fence off again", closed),
  ];
  console.log(lines.join("\n"));
  view.destroy();
  place.remove();
}, 600_000);

function median(times: number[]): number {
  const sorted = [...times].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

function report(what: string, times: Times): string {
  const total = times.core.map((core, index) => core + (times.draw[index] ?? 0) + (times.view[index] ?? 0));
  const ms = (value: number) => `${value.toFixed(2)} ms`.padStart(10);
  return (
    `${what.padEnd(28)} total ${ms(median(total))}  core ${ms(median(times.core))}` +
    `  draw ${ms(median(times.draw))}  view ${ms(median(times.view))}`
  );
}
