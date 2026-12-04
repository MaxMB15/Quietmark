// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// Times a keystroke in a real browser, in a 100 KB note that holds 200
// directives in all three forms, each drawn by the page. scripts/bench.mjs
// opens this page and prints what it finds.
//
// A keystroke is what typing a character costs: the editor takes the
// transaction, the plugin draws again what changed, and the page lays
// itself out. Each is timed from the dispatch to the end of that layout.
// The same note is timed with no directive registered, where every
// directive stays text, and again with 200 marks besides.

import "quietmark-prosemirror/style.css";
import { init, type Mark, noteOptions } from "quietmark";
import wasmUrl from "quietmark/quietmark_bg.wasm?url";
import {
  type DirectiveSpec,
  defineDirective,
  docOf,
  insertMark,
  posAt,
  quietmark,
  schema,
  setMarks,
} from "quietmark-prosemirror";
import { history } from "prosemirror-history";
import { EditorState, TextSelection } from "prosemirror-state";
import { EditorView } from "prosemirror-view";

await init(wasmUrl);

const SIZE = 100 * 1024;
const DIRECTIVES = 200;
const MARKS = 200;
const ROUNDS = 200;
const WARM = 30;

// One section of a note, as the core's own bench writes it.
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

// The directives, a form each in turn.
const directive = (index: number): string => {
  switch (index % 3) {
    case 0:
      return `:::box[Box ${index}]{tone=info}\nA line inside the box.\nAnother line inside it.\n:::\n\n`;
    case 1:
      return `::figure[Figure ${index}]{src=picture-${index}.png}\n\n`;
    default:
      return `A sentence holds :chip[chip ${index}]{tone=warn} in its middle.\n\n`;
  }
};

/** The note: sections, with the directives spread evenly between them. */
function note(): string {
  const directives = Array.from({ length: DIRECTIVES }, (_, index) => directive(index));
  const rest = SIZE - directives.join("").length;
  const sections = Math.max(1, Math.round(rest / SECTION.length));
  let text = "";
  for (let section = 0; section < sections; section++) {
    text += SECTION;
    const from = Math.floor((section * DIRECTIVES) / sections);
    const to = Math.floor(((section + 1) * DIRECTIVES) / sections);
    text += directives.slice(from, to).join("");
  }
  return text;
}

/** Marks over the first names in the note's tables and its first words. */
function marksIn(text: string): Mark[] {
  const marks: Mark[] = [];
  const pattern = /\| (Ana|Ben) \||^Planning/gm;
  for (const found of text.matchAll(pattern)) {
    if (marks.length === MARKS) break;
    const word = found[1] ?? found[0];
    const from = found.index + found[0].indexOf(word);
    marks.push({ id: `m${marks.length}`, kind: "person", range: { from, to: from + word.length } });
  }
  return marks;
}

// How often the page's directives drew, brought up to date or went.
const heard = { render: 0, update: 0, destroy: 0 };

const spec = (name: string, form: "container" | "leaf" | "text"): DirectiveSpec =>
  defineDirective({
    name,
    forms: [form],
    render(d) {
      heard.render++;
      const dom = document.createElement(form === "text" ? "span" : "div");
      dom.className = `bench-${name}`;
      dom.textContent = d.label?.text ?? name;
      return dom;
    },
    update(dom, d) {
      heard.update++;
      dom.textContent = d.label?.text ?? name;
      return true;
    },
    destroy() {
      heard.destroy++;
    },
  });

const SPECS = [spec("box", "container"), spec("figure", "leaf"), spec("chip", "text")];

interface Setup {
  name: string;
  specs: boolean;
  marks: boolean;
}

const SETUPS: Setup[] = [
  { name: "no directive registered", specs: false, marks: false },
  { name: "200 directives drawn", specs: true, marks: false },
  { name: "200 directives and 200 marks", specs: true, marks: true },
];

export interface Row {
  setup: string;
  what: string;
  rounds: number;
  median: number;
  p95: number;
  max: number;
  render: number;
  update: number;
  destroy: number;
}

const place = document.getElementById("editor") as HTMLElement;

function mount(text: string, setup: Setup): EditorView {
  const options = noteOptions();
  const plugin = quietmark({
    options,
    ...(setup.specs ? { directives: SPECS } : {}),
    ...(setup.marks ? { marks: marksIn(text), markStyles: { person: { background: "#ddf4ff", radius: 6 } } } : {}),
  });
  const doc = docOf(text);
  const state = EditorState.create({ schema, doc, plugins: [plugin, history()] });
  return new EditorView(place, { state });
}

const caretAt = (view: EditorView, at: number) => {
  const { doc } = view.state;
  view.dispatch(view.state.tr.setSelection(TextSelection.create(doc, posAt(doc, at))));
  view.focus();
};

// The offset just past `needle`, found in the middle of the note.
const middle = (text: string, needle: string): number => {
  const at = text.indexOf(needle, Math.floor(text.length / 2));
  if (at === -1) throw new Error(`the note has no ${needle} past its middle`);
  return at + needle.length;
};

const layout = () => document.body.offsetHeight;

const TYPED = "the quick brown fox jumps over a lazy dog ";

/** Times `rounds` of `step` after `warm` untimed ones, with what the directives heard. */
function time(setup: Setup, what: string, warm: number, rounds: number, step: (round: number) => void): Row {
  for (let round = 0; round < warm; round++) {
    step(round);
    layout();
  }
  heard.render = heard.update = heard.destroy = 0;
  const took: number[] = [];
  for (let round = 0; round < rounds; round++) {
    const start = performance.now();
    step(warm + round);
    layout();
    took.push(performance.now() - start);
  }
  took.sort((a, b) => a - b);
  const at = (share: number) => took[Math.min(took.length - 1, Math.floor(took.length * share))] ?? 0;
  return { setup: setup.name, what, rounds, median: at(0.5), p95: at(0.95), max: at(1), ...heard };
}

const typeOne = (view: EditorView) => (round: number) => {
  const char = TYPED[round % TYPED.length] ?? " ";
  view.dispatch(view.state.tr.insertText(char).scrollIntoView());
};

function run(): { bytes: number; directives: number; marks: number; rows: Row[] } {
  const text = note();
  const rows: Row[] = [];
  for (const setup of SETUPS) {
    let view: EditorView | undefined;
    // Opening the note, laid out once.
    rows.push(
      time(setup, "open the note", 1, 5, () => {
        view?.destroy();
        view = mount(text, setup);
      }),
    );
    view?.destroy();

    const typing = (what: string, needle: string) => {
      const opened = mount(text, setup);
      caretAt(opened, middle(text, needle));
      rows.push(time(setup, what, WARM, ROUNDS, typeOne(opened)));
      opened.destroy();
    };
    typing("type in a paragraph", "We agreed on");
    typing("type in a container's lines", "A line inside the box.");
    typing("type beside a text directive", "in its middle");
    if (setup.marks) typing("type after a mark", "| Ana");

    if (setup.specs) {
      // Marks set at once, over a note with none, and then all taken away.
      const opened = mount(text, { ...setup, marks: false });
      const marks = marksIn(text);
      rows.push(
        time(setup, "set 200 marks, then none", 2, 20, (round) => {
          setMarks(round % 2 === 0 ? marks : [])(opened.state, opened.dispatch);
        }),
      );
      // A mark inserted in the middle, a new one each time.
      caretAt(opened, middle(text, "We agreed on"));
      rows.push(
        time(setup, "insert a mark", 5, 50, (round) => {
          insertMark({ id: `new-${round}`, kind: "person", text: "Someone" })(opened.state, opened.dispatch);
        }),
      );
      opened.destroy();
    }
  }
  return { bytes: new TextEncoder().encode(text).length, directives: DIRECTIVES, marks: MARKS, rows };
}

declare global {
  interface Window {
    bench: { run: typeof run };
  }
}

window.bench = { run };
