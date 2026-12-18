// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// What draws in a hidden marker's place. Each widget's key names everything
// it shows and does, because the view keeps a widget whose key matches the
// one it had and never builds it again.

import type { DrawnBlock, Glyph } from "@quietmark/core";
import type { Command } from "prosemirror-state";
import { TextSelection } from "prosemirror-state";
import { Decoration, type EditorView } from "prosemirror-view";
import { offsetAt, posAt } from "./schema.js";

/** Ways an app draws parts of the look itself. */
export interface DrawHooks {
  /**
   * Draws a block, such as a formula or a fence the app registered, in
   * place of its lines. Returning nothing draws the default.
   */
  renderBlock?: ((block: DrawnBlock, view: EditorView) => HTMLElement | null | undefined) | undefined;
  /** Called when a block `renderBlock` drew leaves the page. */
  destroyBlock?: ((dom: HTMLElement) => void) | undefined;
  /** Draws a formula in a sentence. Returning nothing draws the default. */
  renderFormula?: ((source: string, view: EditorView) => HTMLElement | null | undefined) | undefined;
}

/** Ticks or clears the task on the line holding `pos`; set by the plugin. */
export type TaskToggle = (pos: number) => Command;

// A press on a drawing belongs to the widget, so the editor neither places
// a caret of its own nor holds the markers. The caret goes where the
// drawing's source can be edited.
export function placeCaret(view: EditorView, pos: number): void {
  const { doc } = view.state;
  const at = Math.max(1, Math.min(pos, doc.content.size - 1));
  view.dispatch(view.state.tr.setSelection(TextSelection.create(doc, at)).scrollIntoView());
  view.focus();
}

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const dom = document.createElement(tag);
  dom.className = className;
  if (text !== undefined) dom.textContent = text;
  return dom;
}

const quiet = { side: -1, ignoreSelection: true } as const;

/**
 * The widget a hidden marker's glyph draws at `at`, a position in its
 * block's own lines. A rule and a drawn block draw on their lines instead,
 * so they have none.
 */
export function glyphWidget(
  glyph: Glyph,
  at: number,
  hooks: DrawHooks,
  toggle: TaskToggle,
): Decoration | null {
  switch (glyph.kind) {
    case "bullet":
      return Decoration.widget(at, () => element("span", "qm-bullet", "•"), {
        ...quiet,
        key: "bullet",
      });
    case "taskBox":
      return Decoration.widget(at, (view, getPos) => taskBox(view, getPos, glyph.checked, toggle), {
        ...quiet,
        key: `task:${glyph.checked}`,
        stopEvent: () => true,
      });
    case "cellBorder":
      return Decoration.widget(at, () => element("span", "qm-cell-border"), {
        ...quiet,
        key: "cell",
      });
    case "lineBreak":
      // A step onto the line shows the tag again, so the caret never has
      // to cross the break.
      return Decoration.widget(at, () => element("br", "qm-break"), {
        ...quiet,
        key: "br",
      });
    case "footnote":
      return Decoration.widget(
        at,
        (view, getPos) => {
          const dom = element("sup", "qm-footnote", String(glyph.number));
          dom.contentEditable = "false";
          dom.addEventListener("mousedown", (event) => stepInside(view, getPos, event));
          return dom;
        },
        { ...quiet, key: `footnote:${glyph.number}`, stopEvent: () => true },
      );
    case "formula":
      return Decoration.widget(
        at,
        (view, getPos) => {
          const dom = hooks.renderFormula?.(glyph.source, view) ?? defaultFormula(glyph.source);
          dom.contentEditable = "false";
          dom.addEventListener("mousedown", (event) => stepInside(view, getPos, event));
          return dom;
        },
        { ...quiet, key: `formula:${glyph.source}`, stopEvent: () => true },
      );
    case "directive": {
      // A text directive no spec draws: its label, or its name.
      const { directive } = glyph;
      return Decoration.widget(
        at,
        (view, getPos) => {
          const dom = element("span", "qm-directive qm-directive-plain", directive.label?.text || directive.name);
          dom.dataset.kind = "directive";
          dom.dataset.name = directive.name;
          dom.dataset.form = directive.form;
          dom.contentEditable = "false";
          dom.addEventListener("mousedown", (event) => stepInside(view, getPos, event));
          return dom;
        },
        {
          ...quiet,
          key: `directive:${directive.name}:${directive.label?.text ?? ""}`,
          stopEvent: () => true,
        },
      );
    }
    case "rule":
    case "block":
      return null;
  }
}

function taskBox(
  view: EditorView,
  getPos: () => number | undefined,
  checked: boolean,
  toggle: TaskToggle,
): HTMLElement {
  const box = element("input", "qm-task");
  box.type = "checkbox";
  box.checked = checked;
  nameBox(box);
  setBoxEditable(box, view.editable);
  // The text says whether it's ticked, so a press changes the text and
  // leaves the caret where it was.
  const press = () => {
    const pos = getPos();
    if (!view.editable || pos === undefined) return;
    // A tick draws a new box, which takes the focus this one had.
    const at = (view.root as Document | ShadowRoot).activeElement === box ? taskBoxes(view).indexOf(box) : -1;
    toggle(pos)(view.state, view.dispatch);
    if (at !== -1) taskBoxes(view)[at]?.focus({ preventScroll: true });
  };
  let pressed = false;
  box.addEventListener("mousedown", (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    pressed = true;
    press();
  });
  // Space sends a click with no press before it.
  box.addEventListener("click", (event) => {
    event.preventDefault();
    if (!pressed) press();
    pressed = false;
  });
  return box;
}

/** The boxes an editor draws, in text order. */
export const taskBoxes = (view: EditorView): HTMLInputElement[] => [
  ...view.dom.querySelectorAll<HTMLInputElement>("input.qm-task"),
];

/** Says whether a press on a box does anything. It looks the same either way. */
export function setBoxEditable(box: HTMLInputElement, editable: boolean): void {
  if (editable) box.removeAttribute("aria-disabled");
  else box.setAttribute("aria-disabled", "true");
}

// A box takes its name from its line, so it reads as the task it ticks and
// keeps up as the words change. The line is there once the editor has put
// the box in it. A browser without element references gets a plain name.
function nameBox(box: HTMLInputElement): void {
  if (!("ariaLabelledByElements" in box)) {
    (box as HTMLInputElement).setAttribute("aria-label", "Task");
    return;
  }
  queueMicrotask(() => {
    const line = box.closest("p");
    if (line) box.ariaLabelledByElements = [line];
  });
}

function stepInside(
  view: EditorView,
  getPos: () => number | undefined,
  event: MouseEvent,
): void {
  event.preventDefault();
  const pos = getPos();
  if (view.editable && pos !== undefined) placeCaret(view, pos + 1);
}

function defaultFormula(source: string): HTMLElement {
  return element("span", "qm-formula", source);
}

/**
 * A drawn block, placed just past its last line. `back` is how far its
 * edit caret sits before the end of its lines, so a press finds the caret
 * from where the widget is now, wherever the text around it has moved.
 */
export function blockWidget(block: DrawnBlock, at: number, back: number, hooks: DrawHooks): Decoration {
  const drawnByApp = { current: false };
  return Decoration.widget(
    at,
    (view, getPos) => {
      const custom = hooks.renderBlock?.(block, view);
      drawnByApp.current = !!custom;
      const dom = custom ?? defaultBlock(block);
      dom.classList.add("qm-block");
      dom.dataset.kind = block.kind;
      if (block.kind === "directive") {
        dom.dataset.name = block.directive.name;
        dom.dataset.form = block.directive.form;
      }
      dom.contentEditable = "false";
      dom.addEventListener("mousedown", (event) => {
        // A press on a link or a summary inside a drawing the app made is
        // the drawing's own.
        if (event.target instanceof Element && event.target.closest("a, summary, button")) return;
        event.preventDefault();
        const pos = getPos();
        if (!view.editable || pos === undefined) return;
        const end = offsetAt(view.state.doc, pos - 1);
        placeCaret(view, posAt(view.state.doc, end - back));
      });
      return dom;
    },
    {
      ...quiet,
      key: `block:${back}:${JSON.stringify(block)}`,
      stopEvent: () => true,
      destroy: (dom) => {
        if (drawnByApp.current && dom instanceof HTMLElement) hooks.destroyBlock?.(dom);
      },
    },
  );
}

// An address that can't run script: a relative path, or one of the schemes
// a picture can safely load from.
const SAFE_IMAGE = /^(https?:|data:image\/|blob:)/i;
const HAS_SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/** Whether an image's address is one the default drawing will load. */
export function safeImage(url: string): boolean {
  const trimmed = url.trim();
  return SAFE_IMAGE.test(trimmed) || !HAS_SCHEME.test(trimmed);
}

const titleCase = (word: string): string => word.charAt(0).toUpperCase() + word.slice(1);

// A quote's lines without their `>`, the way the quote reads.
const unquote = (source: string): string[] =>
  source.split("\n").map((line) => line.replace(/^ {0,3}>[ ]?/, ""));

/**
 * The plain drawing of a block. It shows text, never markup: raw HTML is
 * shown as its source, so a note can't run script in the page.
 */
export function defaultBlock(block: DrawnBlock): HTMLElement {
  const dom = element("div", `qm-block-${block.kind}`);
  switch (block.kind) {
    case "image": {
      const image = element("img", "qm-image");
      image.alt = block.alt;
      if (safeImage(block.url)) image.src = block.url;
      dom.append(image);
      break;
    }
    case "math":
      dom.append(element("pre", "qm-block-source", block.source));
      break;
    case "callout": {
      const [first = "", ...body] = unquote(block.source);
      const title = first.replace(/^\[![^\]]*\][+-]?\s*/, "") || titleCase(block.callout);
      dom.dataset.callout = block.callout;
      dom.append(element("div", "qm-block-title", title));
      if (body.length > 0) dom.append(element("div", "qm-block-body", body.join("\n")));
      break;
    }
    case "fence":
      dom.dataset.info = block.info;
      dom.append(element("div", "qm-block-title", block.info), element("pre", "qm-block-source", block.source));
      break;
    case "directive":
      dom.dataset.name = block.directive.name;
      dom.dataset.form = block.directive.form;
      dom.append(element("div", "qm-block-title", block.directive.name), element("div", "qm-block-body", block.source));
      break;
    case "html":
      dom.append(element("pre", "qm-block-source", block.source));
      break;
  }
  return dom;
}

/** Room a table's cell takes to line up with its column, `width` characters wide. */
export function padWidget(at: number, width: number): Decoration {
  return Decoration.widget(
    at,
    () => {
      const pad = element("span", "qm-pad");
      pad.style.width = `${width}ch`;
      return pad;
    },
    // Before any glyph at the same place, so a cell's room sits inside the
    // cell and the border after it.
    { side: -2, ignoreSelection: true, key: `pad:${width}` },
  );
}

