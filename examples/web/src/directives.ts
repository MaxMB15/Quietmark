// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// The directives the page draws, one in each form:
//
//   :::panel[Title]{tone=info}   lines in a coloured panel
//   ::card[Caption]{src=…}       a picture with a caption, on its own line
//   :tag[text]{tone=warn}        a small tag in a sentence
//
// Each builds its drawing from text, never markup, and brings it up to
// date in place when the directive's text changes. The same drawings also
// go by the names the 100 KB note uses (see note.ts): box, figure and chip.

import { type DirectiveData, defineDirective } from "quietmark-prosemirror";
import { NOT_LOADED, pictureLoads } from "./pictures.js";

const element = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string) => {
  const dom = document.createElement(tag);
  dom.className = className;
  if (text !== undefined) dom.textContent = text;
  return dom;
};

// An attribute's value: the last one given, as a later key repeats over an
// earlier one.
const attribute = (d: DirectiveData, name: string): string => {
  let value = "";
  for (const [key, given] of d.attributes.pairs) if (key === name) value = given;
  return value;
};

// A tone the page has colours for, or the plain one.
const TONES = new Set(["info", "good", "warn"]);
const toneOf = (d: DirectiveData) => {
  const tone = attribute(d, "tone");
  return TONES.has(tone) ? tone : "plain";
};

/** Lines in a panel. A press on it puts the caret in its source. */
const panelNamed = (name: string) =>
  defineDirective({
    name,
    forms: ["container"],
    render(d) {
      const dom = element("aside", "panel");
      dom.append(element("div", "panel-title"), element("div", "panel-body"));
      fillPanel(dom, d);
      return dom;
    },
    update(dom, d) {
      fillPanel(dom, d);
      return true;
    },
  });

function fillPanel(dom: HTMLElement, d: DirectiveData): void {
  dom.dataset.tone = toneOf(d);
  const [title, body] = dom.children;
  if (title) title.textContent = d.label?.text || "Note";
  if (body) body.textContent = d.content ?? "";
}

/**
 * A picture with a caption. Presses stay with the card, so its picture can
 * be looked at; its button puts the caret in the source, while the editor
 * can be edited.
 */
const cardNamed = (name: string) =>
  defineDirective({
    name,
    forms: ["leaf"],
    press: "widget",
    render(d, ctx) {
      const dom = element("figure", "card");
      const image = element("img", "card-image");
      const held = element("p", "card-held", NOT_LOADED);
      const caption = element("figcaption", "card-caption");
      const edit = element("button", "card-edit", "Edit");
      edit.type = "button";
      edit.addEventListener("click", () => ctx.editSource());
      dom.append(image, held, caption, edit);
      fillCard(dom, d, ctx.readonly);
      return dom;
    },
    update(dom, d, ctx) {
      fillCard(dom, d, ctx.readonly);
      return true;
    },
  });

function fillCard(dom: HTMLElement, d: DirectiveData, readonly: boolean): void {
  const image = dom.querySelector("img");
  const caption = dom.querySelector("figcaption");
  const edit = dom.querySelector("button");
  const src = attribute(d, "src");
  // Only a picture the page loads (see pictures.ts); any other is said so.
  const loads = pictureLoads(src);
  dom.dataset.held = String(!loads && src.trim() !== "");
  if (image) {
    if (loads) image.src = src;
    else image.removeAttribute("src");
    image.alt = d.label?.text ?? "";
  }
  if (caption) caption.textContent = d.label?.text ?? "";
  if (edit) {
    edit.hidden = readonly;
    edit.setAttribute("aria-label", d.label?.text ? `Edit ${d.label.text}` : "Edit the card");
  }
}

/** A small tag in a sentence. */
const tagNamed = (name: string) =>
  defineDirective({
    name,
    forms: ["text"],
    render(d) {
      const dom = element("span", "tag");
      fillTag(dom, d);
      return dom;
    },
    update(dom, d) {
      fillTag(dom, d);
      return true;
    },
  });

function fillTag(dom: HTMLElement, d: DirectiveData): void {
  dom.dataset.tone = toneOf(d);
  dom.textContent = d.label?.text || d.name;
}

export const panel = panelNamed("panel");
export const card = cardNamed("card");
export const tag = tagNamed("tag");

/** The same drawings, by the names the 100 KB note uses. */
export const noteDirectives = [panelNamed("box"), cardNamed("figure"), tagNamed("chip")];
