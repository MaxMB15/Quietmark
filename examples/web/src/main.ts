// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// The demo page: one editor over a sample note that tours what Quietmark
// draws, with the Markdown it stores shown beside it, byte for byte, and
// the caret's place marked in it. The page draws three directives and a
// `flow` fence of its own, and keeps pills over names. Its switches set the
// theme and read-only, show or hide the Markdown, add a pill, and open a
// 100 KB note to show how fast a keystroke stays.

import "quietmark-prosemirror/style.css";
import "./page.css";
import { init, type Mark, noteOptions } from "quietmark";
import wasmUrl from "quietmark/quietmark_bg.wasm?url";
import {
  docOf,
  insertMark,
  posAt,
  quietmark,
  quietmarkKey,
  schema,
  selectionOf,
  textOf,
} from "quietmark-prosemirror";
import { baseKeymap } from "prosemirror-commands";
import { history, redo, undo } from "prosemirror-history";
import { keymap } from "prosemirror-keymap";
import { EditorState, Plugin, TextSelection } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { card, noteDirectives, panel, tag } from "./directives.js";
import { drawFlow } from "./flow.js";
import { highlight } from "./highlight.js";
import { note } from "./note.js";
import sample from "./sample.md?raw";

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const bench = byId<HTMLElement>("try");
const place = byId<HTMLElement>("editor");
const sourcePane = byId<HTMLElement>("source-pane");
const markdown = byId<HTMLPreElement>("markdown");
const bytes = byId<HTMLSpanElement>("bytes");
const marksPane = byId<HTMLPreElement>("marks");
const timing = byId<HTMLParagraphElement>("timing");
const status = byId<HTMLParagraphElement>("status");

await init(wasmUrl);

// The note preset, with a `flow` fence the page draws itself.
const options = noteOptions();
options.blocks.push({ fence: "flow" });

let editable = true;

// The pills the sample starts with, found by their names.
let pills = 0;
const pillsIn = (text: string, names: string[]): Mark[] =>
  names.flatMap((name) => {
    const from = text.indexOf(name, text.indexOf("## Pills"));
    return from === -1 ? [] : [{ id: `person-${++pills}`, kind: "person", range: { from, to: from + name.length } }];
  });

// Tab stays in the editor to indent, so Esc and then Tab moves on, as in
// other editors that keep Tab.
const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';
const MODIFIERS = new Set(["Shift", "Control", "Alt", "Meta"]);
let escaped = false;
const leaveWithTab = new Plugin({
  props: {
    handleKeyDown(view, event) {
      if (MODIFIERS.has(event.key)) return false;
      if (event.key === "Tab" && escaped && !event.altKey && !event.ctrlKey && !event.metaKey) {
        escaped = false;
        const editor = view.dom as HTMLElement;
        const order = [...document.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
          (element) => (element === editor || !editor.contains(element)) && element.getClientRects().length > 0,
        );
        order[order.indexOf(editor) + (event.shiftKey ? -1 : 1)]?.focus();
        return true;
      }
      escaped = event.key === "Escape";
      return false;
    },
  },
});

const plugins = (marks: readonly Mark[]) => [
  leaveWithTab,
  // Next, so Enter, Tab and Backspace reach the core before any keymap.
  quietmark({
    options,
    highlight,
    renderBlock: (block) => drawFlow(block),
    directives: [panel, card, tag, ...noteDirectives],
    marks,
    // Colours from the page's variables, so the pills follow its theme.
    markStyles: { person: { background: "var(--pill-bg)", foreground: "var(--pill-text)", radius: 999 } },
    onChange: ({ text, marks }) => {
      showSource(text);
      showMarks(text, marks);
    },
    onSelectionChange: (range) => {
      selection = range;
      follow = true;
      paintSoon();
    },
  }),
  history(),
  keymap({ "Mod-z": undo, "Shift-Mod-z": redo, "Mod-y": redo }),
  keymap(baseKeymap),
];

// The stored Markdown, kept in one text node and brought up to date once a
// frame, so a keystroke in a long note doesn't wait for the pane.
const encoder = new TextEncoder();
const stored = document.createTextNode("");
const band = document.createElement("span");
band.className = "caret-band";
band.setAttribute("aria-hidden", "true");
markdown.append(stored, band);
let pending: string | null = null;
let selection = { from: 0, to: 0 };
let follow = false;
let frame = 0;

const showSource = (text: string) => {
  pending = text;
  paintSoon();
};

const paintSoon = () => {
  if (frame === 0) frame = requestAnimationFrame(paint);
};

// The selection, painted over the stored text without touching it where
// the browser can.
const highlights = typeof CSS !== "undefined" && "highlights" in CSS ? CSS.highlights : null;
const picked = typeof Highlight === "function" ? new Highlight() : null;
if (highlights && picked) highlights.set("qm-picked", picked);

function paint() {
  frame = 0;
  if (pending !== null) {
    if (stored.data !== pending) stored.data = pending;
    bytes.textContent = `${encoder.encode(pending).length.toLocaleString("en")} bytes`;
    pending = null;
  }
  if (bench.classList.contains("no-source")) return;
  const length = stored.data.length;
  const from = Math.min(selection.from, length);
  const to = Math.min(selection.to, length);
  picked?.clear();
  if (from !== to && picked) {
    const range = new Range();
    range.setStart(stored, from);
    range.setEnd(stored, to);
    picked.add(range);
  }
  // A band across the line that holds the selection's head.
  const caret = new Range();
  caret.setStart(stored, to);
  caret.collapse(true);
  const rects = caret.getClientRects();
  const at = rects[0] ?? caret.getBoundingClientRect();
  const box = markdown.getBoundingClientRect();
  const top = at.top - box.top - markdown.clientTop + markdown.scrollTop;
  const lineHeight = parseFloat(getComputedStyle(markdown).lineHeight) || 20;
  band.style.top = `${top + (at.height - lineHeight) / 2}px`;
  band.style.height = `${lineHeight}px`;
  band.style.setProperty("--caret-left", `${at.left - box.left - markdown.clientLeft + markdown.scrollLeft}px`);
  band.dataset.range = String(from !== to);
  if (follow) {
    follow = false;
    const view = markdown.clientHeight;
    if (top < markdown.scrollTop || top + lineHeight > markdown.scrollTop + view) {
      markdown.scrollTop = Math.max(0, top - view / 3);
    }
  }
}

const showMarks = (text: string, marks: readonly Mark[]) => {
  marksPane.textContent =
    marks.length === 0
      ? "None in this note."
      : marks
          .map((mark) => `${mark.id}  ${mark.range.from}..${mark.range.to}  ${JSON.stringify(text.slice(mark.range.from, mark.range.to))}`)
          .join("\n");
};

// The last keystroke's time: from the transaction to the end of the layout
// it causes, as the bench times it. A keystroke is a transaction that
// changes the text while a key or input event is being handled.
let keyed = false;
const keyed_ = () => {
  if (keyed) return;
  keyed = true;
  setTimeout(() => {
    keyed = false;
  });
};
for (const type of ["keydown", "beforeinput", "compositionend"]) document.addEventListener(type, keyed_, true);

const ms = (took: number) => (took < 0.1 ? "under 0.1 ms" : `${took.toFixed(1)} ms`);

const view = new EditorView(place, {
  state: EditorState.create({ schema, doc: docOf(sample), plugins: plugins(pillsIn(sample, ["Ada Lovelace", "Grace Hopper"])) }),
  editable: () => editable,
  attributes: () => ({
    role: "textbox",
    "aria-multiline": "true",
    "aria-label": "Markdown editor",
    "aria-describedby": "keys-hint",
    "aria-readonly": String(!editable),
  }),
  dispatchTransaction(tr) {
    const start = performance.now();
    view.updateState(view.state.apply(tr));
    if (tr.docChanged && keyed) {
      void place.offsetHeight;
      timing.textContent = `Last keystroke: ${ms(performance.now() - start)}`;
    }
  },
});

/** Opens `text` as a new note, with no undo history, and says how long it took. */
function open(text: string, marks: readonly Mark[], what: string) {
  const start = performance.now();
  view.updateState(EditorState.create({ schema, doc: docOf(text), plugins: plugins(marks) }));
  void place.offsetHeight;
  const took = performance.now() - start;
  place.scrollTop = 0;
  markdown.scrollTop = 0;
  selection = selectionOf(view.state);
  showSource(text);
  showMarks(text, marks);
  timing.textContent = `Opened ${what} in ${ms(took)}`;
}

showSource(sample);
showMarks(sample, quietmarkKey.getState(view.state)?.marks ?? []);
view.dom.addEventListener("focus", () => sourcePane.classList.add("editing"));
view.dom.addEventListener("blur", () => sourcePane.classList.remove("editing"));

// A pill over the selection, named by what it held, or a new name.
const NAMES = ["Alan Turing", "Katherine Johnson", "Edsger Dijkstra"];
byId<HTMLButtonElement>("pill").addEventListener("click", () => {
  const { from, to } = selectionOf(view.state);
  const chosen = textOf(view.state.doc).slice(from, to).trim();
  const text = chosen && !chosen.includes("\n") ? chosen : (NAMES[pills % NAMES.length] ?? "Someone");
  if (!editable) {
    status.textContent = "The note is read-only. Turn Read-only off to add a pill.";
    return;
  }
  insertMark({ id: `person-${++pills}`, kind: "person", text })(view.state, view.dispatch);
  status.textContent = `Added a pill over “${text}”.`;
  view.focus();
});

// A 100 KB note with 200 directives, its figures pointing at the page's
// own picture.
byId<HTMLButtonElement>("big").addEventListener("click", () => {
  const text = note(() => "./mark.svg");
  open(text, [], `${Math.round(encoder.encode(text).length / 1024)} KB`);
  status.textContent = "Opened a 100 KB note with 200 directives.";
});

byId<HTMLButtonElement>("reset").addEventListener("click", () => {
  pills = 0;
  open(sample, pillsIn(sample, ["Ada Lovelace", "Grace Hopper"]), "the sample");
  status.textContent = "Back to the sample note.";
});

// The theme: the system's unless a button says otherwise, remembered in
// this browser where it can be.
const THEME_KEY = "quietmark-demo-theme";
const themeButtons = [...document.querySelectorAll<HTMLButtonElement>("[data-theme-choice]")];
const setTheme = (choice: string) => {
  if (choice === "light" || choice === "dark") document.documentElement.dataset.theme = choice;
  else delete document.documentElement.dataset.theme;
  for (const button of themeButtons) button.setAttribute("aria-pressed", String(button.dataset.themeChoice === choice));
};
try {
  setTheme(localStorage.getItem(THEME_KEY) ?? "system");
} catch {
  setTheme("system");
}
for (const button of themeButtons) {
  button.addEventListener("click", () => {
    const choice = button.dataset.themeChoice ?? "system";
    setTheme(choice);
    try {
      localStorage.setItem(THEME_KEY, choice);
    } catch {
      // Remembering is a convenience.
    }
  });
}

const readonly = byId<HTMLButtonElement>("readonly");
readonly.addEventListener("click", () => {
  editable = !editable;
  readonly.setAttribute("aria-pressed", String(!editable));
  view.setProps({});
});

const source = byId<HTMLButtonElement>("source");
source.addEventListener("click", () => {
  const hidden = bench.classList.toggle("no-source");
  source.setAttribute("aria-pressed", String(!hidden));
  if (!hidden) paintSoon();
});

// The install command, copied.
const install = byId<HTMLElement>("install-command");
const copyStatus = byId<HTMLSpanElement>("copy-status");
let copyTimer: ReturnType<typeof setTimeout> | undefined;
byId<HTMLButtonElement>("copy-install").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(install.textContent ?? "");
    copyStatus.textContent = "Copied";
  } catch {
    getSelection()?.selectAllChildren(install);
    copyStatus.textContent = "Selected. Copy it with Command-C or Ctrl-C.";
  }
  clearTimeout(copyTimer);
  copyTimer = setTimeout(() => {
    copyStatus.textContent = "";
  }, 2500);
});

// The code on the page, coloured by the same highlighter as the editor's.
for (const block of document.querySelectorAll<HTMLElement>("pre.code[data-lang] > code")) {
  const code = block.textContent ?? "";
  const tokens = highlight(code, block.parentElement?.dataset.lang ?? "");
  if (tokens.length === 0) continue;
  const parts: (string | HTMLElement)[] = [];
  let at = 0;
  for (const token of tokens) {
    parts.push(code.slice(at, token.from));
    const span = document.createElement("span");
    span.className = token.class;
    span.textContent = code.slice(token.from, token.to);
    parts.push(span);
    at = token.to;
  }
  parts.push(code.slice(at));
  block.replaceChildren(...parts);
}

// For the screenshot and check scripts: put the caret by text, and find a
// line's box.
const demo = {
  view,
  /** Puts the caret `into` characters past the first `needle`, and focuses. */
  caret(needle: string, into = 0) {
    const text = textOf(view.state.doc);
    const at = text.indexOf(needle);
    if (at === -1) throw new Error(`not in the note: ${needle}`);
    const { doc } = view.state;
    view.focus();
    view.dispatch(view.state.tr.setSelection(TextSelection.create(doc, posAt(doc, at + into))).scrollIntoView());
    view.dispatch(view.state.tr.setMeta(quietmarkKey, { focused: true, held: false }));
  },
  /** Leaves the editor, so every marker hides. */
  blur() {
    (view.dom as HTMLElement).blur();
    view.dispatch(view.state.tr.setMeta(quietmarkKey, { focused: false, held: false }));
  },
  /**
   * The box, in page coordinates, around the lines from the one holding
   * `first` to the one holding `last`, and any block drawn for them.
   */
  box(first: string, last = first) {
    const text = textOf(view.state.doc);
    const { doc } = view.state;
    const from = text.indexOf(first);
    const to = text.indexOf(last, from) + last.length;
    const firstLine = doc.resolve(posAt(doc, from)).index(0);
    const lastLine = doc.resolve(posAt(doc, to)).index(0);
    let start = 0;
    for (let index = 0; index < firstLine; index++) start += doc.child(index).nodeSize;
    const parts: Element[] = [];
    for (let line = firstLine; line <= lastLine; line++) {
      const dom = view.nodeDOM(start) as HTMLElement | null;
      start += doc.child(line).nodeSize;
      if (dom) parts.push(dom);
    }
    // A drawn block sits just past its last line, and the lines it stands
    // for are hidden, so the box reaches past them to the drawing.
    let next = parts.at(-1)?.nextElementSibling;
    while (next?.classList.contains("qm-preview-source")) next = next.nextElementSibling;
    if (next?.classList.contains("qm-block")) parts.push(next);
    const box = { top: Infinity, bottom: -Infinity, left: Infinity, right: -Infinity };
    for (const part of parts) {
      const rect = part.getBoundingClientRect();
      if (rect.height === 0) continue;
      box.top = Math.min(box.top, rect.top + scrollY);
      box.bottom = Math.max(box.bottom, rect.bottom + scrollY);
      box.left = Math.min(box.left, rect.left + scrollX);
      box.right = Math.max(box.right, rect.right + scrollX);
    }
    return box;
  },
};
Object.assign(window, { demo });
