// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// The demo page: one editor, with the Markdown it stores shown beside it,
// byte for byte, and the caret's place marked in it. It holds three notes:
// a sample that tours what Quietmark draws, the visitor's own note, kept in
// this browser and nowhere else, and a 100 KB note to show how fast a
// keystroke stays. A Markdown file opens as the visitor's note, by its
// button or by a drop, and any note downloads or copies as Markdown. The
// page draws three directives and a `flow` fence of its own, and keeps
// pills over names. Its switches set the theme and read-only, show or hide
// the Markdown, and add a pill.

import "@quietmark/prosemirror/style.css";
import "./page.css";
import { init, type Mark, noteOptions } from "@quietmark/core";
import wasmUrl from "@quietmark/core/quietmark_bg.wasm?url";
import {
  docOf,
  followLink,
  insertMark,
  type LinkClick,
  posAt,
  quietmark,
  quietmarkKey,
  schema,
  selectionOf,
  textOf,
} from "@quietmark/prosemirror";
import { baseKeymap } from "prosemirror-commands";
import { history, redo, undo } from "prosemirror-history";
import { keymap } from "prosemirror-keymap";
import { EditorState, Plugin, TextSelection } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { card, noteDirectives, panel, tag } from "./directives.js";
import { drawFlow } from "./flow.js";
import { highlight } from "./highlight.js";
import { note } from "./note.js";
import { drawPicture, pictureLoads } from "./pictures.js";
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
const kept = byId<HTMLParagraphElement>("kept");

await init(wasmUrl);

// The note preset, with a `flow` fence the page draws itself.
const options = noteOptions();
options.blocks.push({ fence: "flow" });

let editable = true;

// The pills the sample starts with, found by their names.
const SAMPLE_PILLS = ["Ada Lovelace", "Grace Hopper"];
let pills = 0;
const pillsIn = (text: string, names: string[]): Mark[] =>
  names.flatMap((name) => {
    const from = text.indexOf(name, text.indexOf("## Pills"));
    return from === -1 ? [] : [{ id: `person-${++pills}`, kind: "person", range: { from, to: from + name.length } }];
  });

// The browser's storage, which can refuse: site data can be blocked, and
// a private window can turn it off. Every read and write is guarded, and
// the line by the editor says when the visitor's note isn't being kept.
const KEEPING = "Your note stays in this browser. Nothing is sent anywhere.";
const NOT_KEEPING = "This browser isn’t keeping your note, so download it to keep it. Nothing is sent anywhere.";
let keeping = true;
const tellKeeping = (now: boolean) => {
  keeping = now;
  kept.textContent = now ? KEEPING : NOT_KEEPING;
  kept.classList.toggle("not-keeping", !now);
};
function load(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    tellKeeping(false);
    return null;
  }
}
/** Stores `value` under `key`, or removes it for null. False if storage refused. */
function store(key: string, value: string | null): boolean {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
    if (!keeping) tellKeeping(true);
    return true;
  } catch {
    tellKeeping(false);
    return false;
  }
}

// What a plain click on a link does, remembered in this browser where it
// can be, as the theme is.
const LINK_CLICK_KEY = "quietmark-demo-link-click";
let linkClick: LinkClick = load(LINK_CLICK_KEY) === "edit" ? "edit" : "open";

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
    renderBlock: (block) => drawFlow(block) ?? drawPicture(block),
    directives: [panel, card, tag, ...noteDirectives],
    marks,
    linkClick,
    // Colors from the page's variables, so the pills follow its theme.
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
  keymap({ "Mod-z": undo, "Shift-Mod-z": redo, "Mod-y": redo, "Mod-Enter": followLink() }),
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
// Where to scroll the stored text once a note shown again has painted.
let sourceScroll: number | null = null;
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
  if (sourceScroll !== null) {
    markdown.scrollTop = sourceScroll;
    sourceScroll = null;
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

// The three notes. Each keeps its own state, undo history included, and
// where it was scrolled, so switching never loses an edit. A note is made
// the first time it's shown.
type Slot = "tour" | "mine" | "big";
interface Kept {
  state: EditorState | null;
  scroll: number;
  sourceScroll: number;
}
const notes: Record<Slot, Kept> = {
  tour: { state: null, scroll: 0, sourceScroll: 0 },
  mine: { state: null, scroll: 0, sourceScroll: 0 },
  big: { state: null, scroll: 0, sourceScroll: 0 },
};
const LABELS: Record<Slot, string> = { tour: "sample tour", mine: "my note", big: "100 KB note" };

// The visitor's note, kept in this browser: its text, its pills, and the
// name of the file it was opened from, if it was.
const NOTE_KEY = "quietmark-demo-note";
const SHOWN_KEY = "quietmark-demo-shown";
const STARTER = "# My note\n\n";
let mineName: string | null = null;

interface Saved {
  text: string;
  marks: Mark[];
  name: string | null;
}

const isMark = (value: unknown, length: number): value is Mark => {
  if (typeof value !== "object" || value === null) return false;
  const { id, kind, range } = value as Partial<Mark>;
  return (
    typeof id === "string" &&
    typeof kind === "string" &&
    typeof range === "object" &&
    range !== null &&
    Number.isInteger(range.from) &&
    Number.isInteger(range.to) &&
    range.from >= 0 &&
    range.from <= range.to &&
    range.to <= length
  );
};

function savedNote(): Saved {
  const raw = load(NOTE_KEY);
  if (raw !== null) {
    try {
      const value: unknown = JSON.parse(raw);
      if (typeof value === "object" && value !== null && typeof (value as Saved).text === "string") {
        const { text, marks, name } = value as Saved;
        return {
          text,
          marks: Array.isArray(marks) ? marks.filter((mark) => isMark(mark, text.length)) : [],
          name: typeof name === "string" ? name : null,
        };
      }
    } catch {
      // A note the page can't read starts over.
    }
  }
  return { text: STARTER, marks: [], name: null };
}

const stateOf = (text: string, marks: readonly Mark[]) =>
  EditorState.create({ schema, doc: docOf(text), plugins: plugins(marks) });

/** A note as it starts: the tour and the long note as written, the visitor's as kept. */
function fresh(slot: Slot): EditorState {
  if (slot === "tour") {
    pills = 0;
    return stateOf(sample, pillsIn(sample, SAMPLE_PILLS));
  }
  // A 100 KB note with 200 directives, its figures pointing at the page's
  // own picture.
  if (slot === "big") return stateOf(note(() => "./mark.svg"), []);
  const saved = savedNote();
  mineName = saved.name;
  return stateOf(saved.text, saved.marks);
}

let shown: Slot = load(SHOWN_KEY) === "mine" ? "mine" : "tour";
const first = fresh(shown);
notes[shown].state = first;

const view = new EditorView(place, {
  state: first,
  editable: () => editable,
  attributes: () => ({
    role: "textbox",
    "aria-multiline": "true",
    "aria-label": `Markdown editor: ${LABELS[shown]}`,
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
    if (tr.docChanged && shown === "mine") saveSoon();
  },
});

// The visitor's note is saved a moment after the typing rests, and at once
// when it's left or the page goes away. What's stored is compared first,
// so an unchanged note isn't written again.
const mineState = () => (shown === "mine" ? view.state : notes.mine.state);
let lastSaved: string | null = null;
let saveTimer: ReturnType<typeof setTimeout> | undefined;
function saveNow() {
  clearTimeout(saveTimer);
  const state = mineState();
  if (!state) return;
  const value = JSON.stringify({ text: textOf(state.doc), marks: quietmarkKey.getState(state)?.marks ?? [], name: mineName });
  if (value !== lastSaved && store(NOTE_KEY, value)) lastSaved = value;
}
const saveSoon = () => {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 300);
};
addEventListener("pagehide", saveNow);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") saveNow();
});

const noteButtons = [...document.querySelectorAll<HTMLButtonElement>("[data-note]")];
const resetButton = byId<HTMLButtonElement>("reset");
const clearButton = byId<HTMLButtonElement>("clear");

/** Says which note is shown, in the buttons and to the editor. */
function markShown() {
  for (const button of noteButtons) button.setAttribute("aria-pressed", String(button.dataset.note === shown));
  resetButton.hidden = shown !== "tour";
  clearButton.hidden = shown !== "mine";
}

/** Shows the text and pills of the note on screen beside it. */
function showNote() {
  const text = textOf(view.state.doc);
  selection = selectionOf(view.state);
  showSource(text);
  showMarks(text, quietmarkKey.getState(view.state)?.marks ?? []);
  return text;
}

/**
 * Shows `slot`, as it was left unless `make` gives it a new start, and
 * says how long that took. The note being left is kept as it is.
 */
function show(slot: Slot, make?: () => EditorState) {
  const leaving = notes[shown];
  leaving.state = view.state;
  leaving.scroll = place.scrollTop;
  leaving.sourceScroll = markdown.scrollTop;
  if (shown === "mine") saveNow();
  shown = slot;
  const target = notes[slot];
  const start = performance.now();
  if (make) {
    target.state = make();
    target.scroll = 0;
    target.sourceScroll = 0;
  }
  target.state ??= fresh(slot);
  view.updateState(target.state);
  // A note kept from before the choice changed takes it now.
  if (quietmarkKey.getState(view.state)?.linkClick !== linkClick) {
    view.dispatch(view.state.tr.setMeta(quietmarkKey, { linkClick }));
  }
  void place.offsetHeight;
  const took = performance.now() - start;
  place.scrollTop = target.scroll;
  sourceScroll = target.sourceScroll;
  follow = false;
  const text = showNote();
  const what =
    slot === "tour" ? "the tour" : slot === "mine" ? "your note" : `${Math.round(encoder.encode(text).length / 1024)} KB`;
  timing.textContent = `Opened ${what} in ${ms(took)}`;
  markShown();
  if (slot !== "big") store(SHOWN_KEY, slot);
}

showNote();
markShown();
view.dom.addEventListener("focus", () => sourcePane.classList.add("editing"));
view.dom.addEventListener("blur", () => sourcePane.classList.remove("editing"));

for (const button of noteButtons) {
  button.addEventListener("click", () => {
    const slot = button.dataset.note as Slot;
    if (slot === shown) return;
    show(slot);
    status.textContent =
      slot === "tour"
        ? "Showing the sample tour."
        : slot === "big"
          ? "Showing a 100 KB note with 200 directives. Type in it to time a keystroke."
          : keeping
            ? "Showing My note. It’s saved in this browser as you type."
            : "Showing My note. This browser isn’t keeping it, so download it to keep it.";
  });
}

// A pill over the selection, named by what it held, or a new name. Its id
// is one the note doesn't hold yet.
const NAMES = ["Alan Turing", "Katherine Johnson", "Edsger Dijkstra"];
byId<HTMLButtonElement>("pill").addEventListener("click", () => {
  const { from, to } = selectionOf(view.state);
  const chosen = textOf(view.state.doc).slice(from, to).trim();
  const text = chosen && !chosen.includes("\n") ? chosen : (NAMES[pills % NAMES.length] ?? "Someone");
  if (!editable) {
    status.textContent = "The note is read-only. Turn Read-only off to add a pill.";
    return;
  }
  const taken = new Set((quietmarkKey.getState(view.state)?.marks ?? []).map((mark) => mark.id));
  do pills++;
  while (taken.has(`person-${pills}`));
  insertMark({ id: `person-${pills}`, kind: "person", text })(view.state, view.dispatch);
  status.textContent = `Added a pill over “${text}”.`;
  view.focus();
});

resetButton.addEventListener("click", () => {
  show("tour", () => fresh("tour"));
  status.textContent = "The tour is back as it started.";
});

// A question before the visitor's note is lost, with keeping it the
// answer that's ready.
const askDialog = byId<HTMLDialogElement>("ask");
const askText = byId<HTMLParagraphElement>("ask-text");
const askGo = byId<HTMLButtonElement>("ask-go");
function ask(question: string, go: string): Promise<boolean> {
  if (typeof askDialog.showModal !== "function") return Promise.resolve(confirm(question));
  askText.textContent = question;
  askGo.textContent = go;
  askDialog.returnValue = "";
  askDialog.showModal();
  return new Promise((done) => {
    askDialog.addEventListener("close", () => done(askDialog.returnValue === "go"), { once: true });
  });
}

/** Whether the visitor's note holds nothing they wrote. */
function mineIsEmpty() {
  const state = mineState();
  const { text, marks } = state
    ? { text: textOf(state.doc), marks: quietmarkKey.getState(state)?.marks ?? [] }
    : savedNote();
  return marks.length === 0 && (text.trim() === "" || text.trim() === STARTER.trim());
}

clearButton.addEventListener("click", async () => {
  if (!mineIsEmpty() && !(await ask("Clear My note? Its text and pills will be gone from this browser.", "Clear my note"))) {
    status.textContent = "Kept your note.";
    return;
  }
  show("mine", () => stateOf(STARTER, []));
  mineName = null;
  store(NOTE_KEY, null);
  lastSaved = null;
  status.textContent = "Cleared My note.";
});

// A Markdown file, opened as the visitor's note. It's read here, in the
// browser; nothing is uploaded.
const MAX_FILE = 1024 * 1024;
const PICTURE = /!\[[^\]]*\]\(\s*<?([^)\s>]*)/g;
const sizeOf = (count: number) =>
  count < 1024 * 1024 ? `${Math.ceil(count / 1024)} KB` : `${(count / 1024 / 1024).toFixed(1)} MB`;

async function openFile(file: File) {
  if (file.size > MAX_FILE) {
    status.textContent = `${file.name} is ${sizeOf(file.size)}. The page opens files up to 1 MB.`;
    return;
  }
  let text: string;
  try {
    text = await file.text();
  } catch {
    status.textContent = `${file.name} couldn’t be read.`;
    return;
  }
  if (text.includes("\0")) {
    status.textContent = `${file.name} isn’t a text file, so it didn’t open.`;
    return;
  }
  const crlf = text.includes("\r");
  text = text.replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  if (!mineIsEmpty() && !(await ask(`Open ${file.name} in place of My note? Its text and pills will be gone from this browser.`, "Replace my note"))) {
    status.textContent = `Kept your note. ${file.name} didn’t open.`;
    return;
  }
  mineName = file.name;
  show("mine", () => stateOf(text, []));
  saveNow();
  const said = [`Opened ${file.name} as My note.`];
  if (crlf) said.push("Its Windows line endings are plain line breaks now.");
  if ([...text.matchAll(PICTURE)].some((match) => !pictureLoads(match[1] ?? ""))) {
    said.push("Its pictures show as placeholders, since the page doesn’t fetch what a note points to.");
  }
  status.textContent = said.join(" ");
}

const fileInput = byId<HTMLInputElement>("file");
byId<HTMLButtonElement>("open-file").addEventListener("click", () => fileInput.click());
fileInput.addEventListener("change", () => {
  const file = fileInput.files?.[0];
  fileInput.value = "";
  if (file) void openFile(file);
});

// A file dropped on the editor or the Markdown opens the same way. Only a
// drag that carries files is caught, so text still drags within the note,
// and a file dropped beside the editor does nothing rather than leave the
// page.
const carriesFiles = (event: DragEvent) => event.dataTransfer?.types.includes("Files") ?? false;
let dragDepth = 0;
const endDrag = () => {
  dragDepth = 0;
  bench.classList.remove("dropping");
};
bench.addEventListener(
  "dragenter",
  (event) => {
    if (!carriesFiles(event)) return;
    event.preventDefault();
    dragDepth++;
    bench.classList.add("dropping");
  },
  true,
);
bench.addEventListener(
  "dragleave",
  (event) => {
    if (!carriesFiles(event)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) bench.classList.remove("dropping");
  },
  true,
);
bench.addEventListener(
  "dragover",
  (event) => {
    if (!carriesFiles(event) || !event.dataTransfer) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  },
  true,
);
bench.addEventListener(
  "drop",
  (event) => {
    if (!carriesFiles(event)) return;
    event.preventDefault();
    event.stopPropagation();
    endDrag();
    const file = event.dataTransfer?.files[0];
    if (file) void openFile(file);
  },
  true,
);
for (const type of ["dragover", "drop"] as const) {
  document.addEventListener(type, (event) => {
    if (carriesFiles(event)) event.preventDefault();
  });
}
addEventListener("dragend", endDrag);

// The note shown, as Markdown: downloaded as a file, or copied.
const slug = (text: string) =>
  (/^ {0,3}#{1,6}[ \t]+(.+?)[ \t#]*$/m.exec(text)?.[1] ?? "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 60)
    .replace(/^-+|-+$/g, "");
const downloadName = (text: string) => {
  if (shown === "tour") return "quietmark-tour.md";
  if (shown === "big") return "quietmark-100kb.md";
  if (mineName) return `${mineName.replace(/\.[^.]*$/, "")}.md`;
  return `${slug(text) || "my-note"}.md`;
};

byId<HTMLButtonElement>("download").addEventListener("click", () => {
  const text = textOf(view.state.doc);
  const name = downloadName(text);
  const url = URL.createObjectURL(new Blob([text], { type: "text/markdown;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  status.textContent = `Downloading ${name}.`;
});

byId<HTMLButtonElement>("copy-markdown").addEventListener("click", async () => {
  const text = textOf(view.state.doc);
  try {
    await navigator.clipboard.writeText(text);
    status.textContent = `Copied ${encoder.encode(text).length.toLocaleString("en")} bytes of Markdown.`;
  } catch {
    showSourcePane(true);
    getSelection()?.selectAllChildren(markdown);
    status.textContent = "Selected the Markdown. Copy it with Command-C or Ctrl-C.";
  }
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
setTheme(load(THEME_KEY) ?? "system");
for (const button of themeButtons) {
  button.addEventListener("click", () => {
    const choice = button.dataset.themeChoice ?? "system";
    setTheme(choice);
    store(THEME_KEY, choice);
  });
}

const readonly = byId<HTMLButtonElement>("readonly");
readonly.addEventListener("click", () => {
  editable = !editable;
  readonly.setAttribute("aria-pressed", String(!editable));
  view.setProps({});
});

// A plain click opens a link, or puts the caret in it as in text. The note
// on screen takes the choice at once, and any other when it's shown.
const linksOpen = byId<HTMLButtonElement>("links-open");
linksOpen.setAttribute("aria-pressed", String(linkClick === "open"));
linksOpen.addEventListener("click", () => {
  linkClick = linkClick === "open" ? "edit" : "open";
  linksOpen.setAttribute("aria-pressed", String(linkClick === "open"));
  store(LINK_CLICK_KEY, linkClick);
  view.dispatch(view.state.tr.setMeta(quietmarkKey, { linkClick }));
});

const source = byId<HTMLButtonElement>("source");
function showSourcePane(on: boolean) {
  bench.classList.toggle("no-source", !on);
  source.setAttribute("aria-pressed", String(on));
  if (on) paintSoon();
}
source.addEventListener("click", () => showSourcePane(bench.classList.contains("no-source")));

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

// The code on the page, colored by the same highlighter as the editor's.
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
