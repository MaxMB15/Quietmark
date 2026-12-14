// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// Times keystrokes in a note of about 100 KB under jsdom: a letter typed in
// a paragraph, and a fence opened and closed near the top, which changes
// how everything below it reads, and that fence taken off a note that was
// opened with it. Each keystroke is split into the core's part, reading the
// blocks' looks out of it, the plugin's drawing and the view's update of the
// DOM. What such a keystroke leaves to draw later is drawn a piece at a time
// before the next one, and each piece is timed too.
// jsdom lays nothing out, so this isn't a browser's frame time; it compares
// one build with another on the same machine.
//
// It runs only when asked:
//
//     QUIETMARK_TIMING=1 pnpm vitest run test/timing.test.ts

import type { Document } from "@quietmark/core";
import { EditorState, TextSelection, type Transaction } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { expect, test } from "vitest";
import { quietmark, quietmarkKey } from "../src/index.js";
import { docOf, posAt, schema, textOf } from "../src/schema.js";
import { freshenKey, nextPiece } from "../src/stale.js";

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
  looks: number[];
  draw: number[];
  view: number[];
  /** The time the process ran, which a busy machine doesn't stretch. */
  cpu: number[];
}

const asked = !!process.env.QUIETMARK_TIMING;

const fresh = (): Times => ({ core: [], looks: [], draw: [], view: [], cpu: [] });

/**
 * A view of `text` with the caret at `caret`, being edited, and the means to
 * time what goes through it.
 */
function opened(text: string, caret: number) {
  const doc = docOf(text);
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
  let inLooks = 0;
  const replace = core.replace.bind(core);
  core.replace = (range, insert) => {
    const start = performance.now();
    const changed = replace(range, insert);
    inCore += performance.now() - start;
    return changed;
  };
  // Reading blocks' looks out of the core, which `block` does through `blocks`.
  const blocks = core.blocks.bind(core);
  core.blocks = (from, to) => {
    const start = performance.now();
    const looks = blocks(from, to);
    inLooks += performance.now() - start;
    return looks;
  };

  /** Dispatches `tr` in two steps, the plugin's and the view's, and times each. */
  const run = (tr: Transaction, into: Times | null) => {
    inCore = 0;
    inLooks = 0;
    const ran = process.cpuUsage();
    const start = performance.now();
    const next = view.state.apply(tr);
    const drawn = performance.now();
    view.updateState(next);
    const done = performance.now();
    const cpu = process.cpuUsage(ran);
    if (into) {
      into.cpu.push((cpu.user + cpu.system) / 1000);
      into.core.push(inCore);
      into.looks.push(inLooks);
      into.draw.push(drawn - start - inCore - inLooks);
      into.view.push(done - drawn);
    }
  };

  // What a long change leaves stale, drawn a piece at a time as the plugin
  // draws it once the typing rests. Each piece is timed on its own. Returns
  // how many pieces it drew.
  const drain = (into: Times | null) => {
    let pieces = 0;
    for (;;) {
      const drawn = quietmarkKey.getState(view.state)!;
      const { stale } = drawn.decorations;
      if (stale.spans.length === 0) return pieces;
      const piece = nextPiece(view.state.doc, drawn.blocks, stale, view.state.selection.head);
      run(view.state.tr.setMeta(freshenKey, piece), into);
      pieces++;
    }
  };

  const at = (offset: number) => posAt(view.state.doc, offset);
  const close = () => {
    view.destroy();
    place.remove();
  };
  return { view, run, drain, at, close };
}

test.runIf(asked)("keystrokes in a 100 KB note", () => {
  let text = "";
  while (text.length < 100 * 1024) text += SECTION;
  const caret = text.indexOf("Planning");
  const { view, run, drain, at, close } = opened(text, caret);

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
  const opening = fresh();
  const closed = fresh();
  const pieces = fresh();
  let mostPieces = 0;
  for (let round = -WARMUP; round < ROUNDS; round++) {
    run(view.state.tr.insertText("~", at(line + 4)), round >= 0 ? opening : null);
    mostPieces = Math.max(mostPieces, drain(round >= 0 ? pieces : null));
    run(view.state.tr.delete(at(line + 4), at(line + 5)), round >= 0 ? closed : null);
    mostPieces = Math.max(mostPieces, drain(round >= 0 ? pieces : null));
  }
  run(view.state.tr.delete(at(line), at(line + 4)), null);
  expect(textOf(view.state.doc)).toBe(text);
  const blockCount = quietmarkKey.getState(view.state)!.blocks.length;
  close();

  // The same fence taken off a note that was opened with it, so nothing
  // read the text it holds before. Each round opens the note again.
  const held = `${text.slice(0, line)}\n\n~~~${text.slice(line)}`;
  const cold = fresh();
  for (let round = -WARMUP; round < ROUNDS / 2; round++) {
    const note = opened(held, line + 5);
    note.run(note.view.state.tr.delete(note.at(line + 4), note.at(line + 5)), round >= 0 ? cold : null);
    note.drain(null);
    expect(textOf(note.view.state.doc)).toBe(`${text.slice(0, line)}\n\n~~${text.slice(line)}`);
    note.close();
  }

  const lines = [
    `${text.length} characters, ${blockCount} blocks`,
    report("type in a paragraph", typed),
    report("type a fence near the top", opening),
    report("take that fence off again", closed),
    report("take off one it opened with", cold),
    report("draw a stale piece later", pieces),
    `${mostPieces} pieces at most after one change, the slowest ${Math.max(...totals(pieces)).toFixed(2)} ms`,
  ];
  console.log(lines.join("\n"));
}, 600_000);

function median(times: number[]): number {
  const sorted = [...times].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

function totals(times: Times): number[] {
  return times.core.map(
    (core, index) => core + (times.looks[index] ?? 0) + (times.draw[index] ?? 0) + (times.view[index] ?? 0),
  );
}

function report(what: string, times: Times): string {
  const total = totals(times);
  const ms = (value: number) => `${value.toFixed(2)} ms`.padStart(10);
  return (
    `${what.padEnd(28)} total ${ms(median(total))}  core ${ms(median(times.core))}` +
    `  looks ${ms(median(times.looks))}  draw ${ms(median(times.draw))}  view ${ms(median(times.view))}` +
    `  cpu ${ms(median(times.cpu))}`
  );
}
