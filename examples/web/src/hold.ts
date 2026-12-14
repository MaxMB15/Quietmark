// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// Checks, in a real browser, that the text on screen holds still while
// lines restyle above it. scripts/hold.mjs opens this page in Chromium and
// WebKit and prints what it finds.
//
// A fence opened or closed near the top of a long note leaves every line
// after it to restyle: those on screen right away, and the rest a piece at
// a time once the typing rests. A piece above the screen changes how tall
// the text above it is, and the first line on screen should stay where it
// is, the way it does after an edit. Two checks, each with the window
// scrolling and with a box that scrolls, and each of those again acting like
// a browser without scroll anchoring:
//
// - pieces: a fence opens far above the caret, which sits mid-screen, and
//   the screen holds still while the pieces draw;
// - scrolling: right after a fence closes far above, the screen scrolls up
//   a step each frame into the stale lines, and each line on screen moves
//   by the step and no more.

import "@quietmark/prosemirror/style.css";
import { init, noteOptions } from "@quietmark/core";
import wasmUrl from "@quietmark/core/quietmark_bg.wasm?url";
import { docOf, posAt, quietmark, quietmarkKey, schema, sliceOf } from "@quietmark/prosemirror";
import { EditorState, TextSelection } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { note } from "./note.js";

await init(wasmUrl);

/** What opens the fence, typed at the end of the note's first line. */
const FENCE = "\n\n~~~";
/**
 * How far a line may move, in CSS pixels, before it counts as moved. Lines
 * sit at fractions of a pixel and pages scroll in whole ones, so a held line
 * can land up to half a pixel off.
 */
const SLACK = 1;
/** Frames to wait for the pieces before giving up. */
const PATIENCE = 900;

/** Where the editor scrolls: the window, or a box of its own. */
interface Stage {
  name: string;
  place: HTMLElement;
  /**
   * False to act like a browser without scroll anchoring (Safari, and the
   * system web views built on its engine). There ProseMirror keeps its
   * place itself after each update.
   */
  anchoring: boolean;
  /** The part of the window the editor shows through. */
  clip(): { top: number; bottom: number };
  /** How far it's scrolled. */
  at(): number;
  scrollBy(dy: number): void;
  scrollToEnd(): void;
  remove(): void;
}

function pageStage(anchoring: boolean): Stage {
  const place = document.createElement("div");
  place.className = "editor";
  document.body.append(place);
  document.documentElement.style.overflowAnchor = anchoring ? "" : "none";
  return {
    name: anchoring ? "the page scrolls" : "the page scrolls, no anchoring",
    place,
    anchoring,
    clip: () => ({ top: 0, bottom: document.documentElement.clientHeight }),
    at: () => window.scrollY,
    scrollBy: (dy) => window.scrollTo(0, window.scrollY + dy),
    scrollToEnd: () => window.scrollTo(0, document.documentElement.scrollHeight),
    remove: () => {
      place.remove();
      document.documentElement.style.overflowAnchor = "";
      window.scrollTo(0, 0);
    },
  };
}

function boxStage(anchoring: boolean): Stage {
  const box = document.createElement("div");
  box.className = "box";
  if (!anchoring) box.style.overflowAnchor = "none";
  const place = document.createElement("div");
  place.className = "editor";
  box.append(place);
  document.body.append(box);
  return {
    name: anchoring ? "a box scrolls" : "a box scrolls, no anchoring",
    place,
    anchoring,
    clip: () => {
      const rect = box.getBoundingClientRect();
      return { top: rect.top + box.clientTop, bottom: rect.top + box.clientTop + box.clientHeight };
    },
    at: () => box.scrollTop,
    scrollBy: (dy) => {
      box.scrollTop += dy;
    },
    scrollToEnd: () => {
      box.scrollTop = box.scrollHeight;
    },
    remove: () => box.remove(),
  };
}

interface Editor {
  view: EditorView;
  /** Transactions that restyled lines without changing the text, since last cleared. */
  restyles: number;
}

const staleOf = (view: EditorView) => quietmarkKey.getState(view.state)?.decorations.stale;

function mount(stage: Stage, text: string): Editor {
  const state = EditorState.create({ schema, doc: docOf(text), plugins: [quietmark({ options: noteOptions() })] });
  const editor: Editor = { view: undefined as unknown as EditorView, restyles: 0 };
  editor.view = new EditorView(stage.place, {
    state,
    dispatchTransaction(tr) {
      const { view } = editor;
      const stale = staleOf(view);
      view.updateState(view.state.apply(tr));
      if (!tr.docChanged && staleOf(view) !== stale) editor.restyles++;
    },
  });
  // ProseMirror keeps its place itself where the editor's style has no
  // overflowAnchor, the way it is in a browser without scroll anchoring.
  if (!stage.anchoring) Object.defineProperty(editor.view.dom.style, "overflowAnchor", { value: undefined });
  return editor;
}

/** Resolves once a frame has drawn, after whatever it ran. */
const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));

/** Waits until no line is left stale, and a few frames more. */
async function settle(view: EditorView): Promise<void> {
  let quiet = 0;
  for (let frame = 0; quiet < 5; frame++) {
    if (frame === PATIENCE) throw new Error("the stale lines never finished drawing");
    await nextFrame();
    quiet = (staleOf(view)?.spans.length ?? 0) === 0 ? quiet + 1 : 0;
  }
}

/** Where a line's paragraph starts on screen, or null when it isn't drawn. */
function topOf(view: EditorView, start: number): number | null {
  const dom = view.nodeDOM(start);
  return dom instanceof HTMLElement ? dom.getBoundingClientRect().top : null;
}

/** The line at the top of the clip: where its paragraph is in the document, and its top on screen. */
function lineAtTop(view: EditorView, stage: Stage): { start: number; top: number } {
  const clip = stage.clip();
  const box = view.dom.getBoundingClientRect();
  const left = box.left + box.width / 2;
  for (let y = Math.max(clip.top, box.top) + 1; y < clip.bottom; y += 2) {
    const found = view.posAtCoords({ left, top: y });
    if (!found) continue;
    const at = view.state.doc.resolve(found.pos);
    const start = at.depth > 0 ? at.before(1) : found.pos;
    const top = topOf(view, start);
    if (top !== null) return { start, top };
  }
  throw new Error("no line is on screen");
}

/** How far down the document a point on screen is. */
const inDocument = (stage: Stage, top: number) => top - stage.clip().top + stage.at();

/** Scrolls until the caret is mid-clip. */
function centerCaret(view: EditorView, stage: Stage): void {
  for (let round = 0; round < 8; round++) {
    const clip = stage.clip();
    const off = view.coordsAtPos(view.state.selection.head).top - (clip.top + clip.bottom) / 2;
    if (Math.abs(off) < 1) return;
    stage.scrollBy(off);
  }
}

/** The text offset at the end of the note's first line, where the fence goes. */
const fenceAt = (text: string) => text.indexOf("\n");

export interface Moved {
  /** Frames since the edit: 0 for the edit itself, before anything else draws. */
  frame: number;
  /** How far the line moved that it shouldn't have, in CSS pixels. */
  by: number;
  /** What drew in that frame. */
  what: "the edit" | "pieces" | "nothing";
}

export interface Check {
  stage: string;
  check: string;
  /** Frames watched. */
  frames: number;
  /** Frames in which lines restyled. */
  restyled: number;
  /** Frames in which the text above the screen changed height. */
  heightAbove: number;
  moves: Moved[];
  /** How far the caret's line moved on screen from before the edit to the end, for the pieces check. */
  caretMoved?: number;
}

/** A fence opens far above the caret, mid-screen, and the screen should hold still while pieces draw. */
async function pieces(stage: Stage, text: string): Promise<Check> {
  const editor = mount(stage, text);
  const { view } = editor;
  try {
    await settle(view);
    const caret = text.indexOf("\nPlanning", Math.floor(text.length / 2)) + 1;
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, posAt(view.state.doc, caret))));
    centerCaret(view, stage);
    await nextFrame();
    await nextFrame();
    if (stage.at() < stage.clip().bottom - stage.clip().top) throw new Error("the caret isn't far enough down");

    const caretLine = view.state.doc.resolve(view.state.selection.head).before(1);
    const caretTop = topOf(view, caretLine) ?? Number.NaN;
    let line = lineAtTop(view, stage);
    let below = inDocument(stage, line.top);
    const at = posAt(view.state.doc, fenceAt(text));
    editor.restyles = 0;
    const edit = view.state.tr.replace(at, at, sliceOf(FENCE, schema));
    view.dispatch(edit);
    line = { ...line, start: edit.mapping.map(line.start) };

    const check: Check = { stage: stage.name, check: "pieces", frames: 0, restyled: 0, heightAbove: 0, moves: [] };
    const moved = (topOf(view, line.start) ?? Number.NaN) - line.top;
    if (!(Math.abs(moved) <= SLACK)) check.moves.push({ frame: 0, by: moved, what: "the edit" });
    let quiet = 0;
    while (quiet < 10) {
      if (check.frames === PATIENCE) throw new Error("the stale lines never finished drawing");
      await nextFrame();
      check.frames++;
      const what = check.frames === 1 ? "the edit" : editor.restyles > 0 ? "pieces" : "nothing";
      if (editor.restyles > 0) check.restyled++;
      editor.restyles = 0;
      const top = topOf(view, line.start);
      if (top === null) throw new Error("the line on screen went");
      if (Math.abs(top - line.top) > SLACK) check.moves.push({ frame: check.frames, by: top - line.top, what });
      if (Math.abs(inDocument(stage, top) - below) > SLACK) check.heightAbove++;
      line = lineAtTop(view, stage);
      below = inDocument(stage, line.top);
      quiet = (staleOf(view)?.spans.length ?? 0) === 0 ? quiet + 1 : 0;
    }
    check.caretMoved = (topOf(view, edit.mapping.map(caretLine)) ?? Number.NaN) - caretTop;
    return check;
  } finally {
    view.destroy();
  }
}

/**
 * Right after a fence closes far above, the screen scrolls up `step` a
 * frame into the stale lines, and the line at the top after each step
 * stays where it is while lines draw.
 */
async function scrolling(stage: Stage, text: string, step: number): Promise<Check> {
  const editor = mount(stage, text);
  const { view } = editor;
  try {
    await settle(view);
    const at = posAt(view.state.doc, fenceAt(text));
    view.dispatch(view.state.tr.replace(at, at, sliceOf(FENCE, schema)));
    await settle(view);
    view.dispatch(view.state.tr.setSelection(TextSelection.atEnd(view.state.doc)));
    // A screen up from the end, so the end of the note doesn't stop the
    // scrolling that holds the screen.
    stage.scrollToEnd();
    stage.scrollBy(-(stage.clip().bottom - stage.clip().top));
    await nextFrame();
    await nextFrame();

    const before = lineAtTop(view, stage);
    const edit = view.state.tr.delete(at, posAt(view.state.doc, fenceAt(text) + FENCE.length));
    editor.restyles = 0;
    view.dispatch(edit);
    const check: Check = {
      stage: stage.name,
      check: `scrolling up ${step} px a frame`,
      frames: 0,
      restyled: 0,
      heightAbove: 0,
      moves: [],
    };
    const moved = (topOf(view, edit.mapping.map(before.start)) ?? Number.NaN) - before.top;
    if (!(Math.abs(moved) <= SLACK)) check.moves.push({ frame: 0, by: moved, what: "the edit" });
    let quiet = 0;
    while (quiet < 10 && stage.at() > 0) {
      if (check.frames === PATIENCE) throw new Error("the stale lines never finished drawing");
      stage.scrollBy(-step);
      const line = lineAtTop(view, stage);
      const below = inDocument(stage, line.top);
      await nextFrame();
      check.frames++;
      const what = check.frames === 1 ? "the edit" : editor.restyles > 0 ? "pieces" : "nothing";
      if (editor.restyles > 0) check.restyled++;
      editor.restyles = 0;
      const top = topOf(view, line.start);
      if (top === null) throw new Error("the line on screen went");
      if (Math.abs(top - line.top) > SLACK) check.moves.push({ frame: check.frames, by: top - line.top, what });
      if (Math.abs(inDocument(stage, top) - below) > SLACK) check.heightAbove++;
      quiet = (staleOf(view)?.spans.length ?? 0) === 0 ? quiet + 1 : 0;
    }
    return check;
  } finally {
    view.destroy();
  }
}

/**
 * Whether this page can act like a browser without scroll anchoring: it
 * hides overflowAnchor from ProseMirror by defining it on the editor's
 * style, and Chromium doesn't let a page do that.
 */
function canHideAnchoring(): boolean {
  const style = document.createElement("div").style;
  Object.defineProperty(style, "overflowAnchor", { value: undefined });
  return style.overflowAnchor == null;
}

async function run(): Promise<{ browser: string; anchoring: boolean; withoutAnchoring: boolean; checks: Check[] }> {
  const text = note();
  const checks: Check[] = [];
  const withoutAnchoring = canHideAnchoring();
  const stages = [() => pageStage(true), () => boxStage(true)];
  if (withoutAnchoring) stages.push(() => pageStage(false), () => boxStage(false));
  for (const make of stages) {
    for (const each of [
      (stage: Stage) => pieces(stage, text),
      (stage: Stage) => scrolling(stage, text, 30),
      (stage: Stage) => scrolling(stage, text, 120),
    ]) {
      const stage = make();
      try {
        checks.push(await each(stage));
      } finally {
        stage.remove();
      }
    }
  }
  return { browser: navigator.userAgent, anchoring: CSS.supports("overflow-anchor", "auto"), withoutAnchoring, checks };
}

declare global {
  interface Window {
    hold: { run: typeof run };
  }
}

window.hold = { run };
