// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// The document is the Markdown itself: one paragraph per line, holding the
// line's text and nothing else. Nothing is parsed into nodes, so the text
// that comes out is the text that went in, byte for byte, and every look
// is drawn over it with decorations.
//
// With only text in each paragraph, a position and a text offset are one
// sum apart: line i's opening token sits at its text offset plus i, so its
// first character is at that plus one.

import { Fragment, type Node, Schema, Slice } from "prosemirror-model";

/** A document of lines: `doc` holds one or more `paragraph`s of plain text. */
export const schema = new Schema({
  nodes: {
    doc: { content: "paragraph+" },
    paragraph: {
      content: "text*",
      marks: "",
      // The look draws its own headings, quotes and code, so every line
      // is the same element and a pasted page reads as lines.
      parseDOM: [{ tag: "p" }, { tag: "div" }],
      toDOM: () => ["p", 0],
    },
    text: {},
  },
  marks: {},
});

/** The paragraph a line becomes in `target`'s schema. */
function lineNode(target: Schema, line: string): Node {
  const type = target.nodes.paragraph;
  if (!type) throw new Error("quietmark: the schema needs a paragraph node");
  return type.create(null, line ? target.text(line) : null);
}

/** The document for `text`, one paragraph per line. */
export function docOf(text: string, target: Schema = schema): Node {
  const type = target.topNodeType;
  return type.create(
    null,
    text.split("\n").map((line) => lineNode(target, line)),
  );
}

/**
 * What an inline node with no text of its own, such as an app's mention
 * chip, reads as: U+FFFC, one character for its one position, so offsets
 * and positions stay one sum apart and the look reads it as a word.
 */
export const OBJECT = "\uFFFC";

/** The text between two positions, with each line break as `\n`. */
export function textBetween(node: Node, from: number, to: number): string {
  return node.textBetween(from, to, "\n", OBJECT);
}

/** The text a document holds: its lines joined with `\n`. */
export function textOf(doc: Node): string {
  const lines: string[] = [];
  doc.forEach((line) => lines.push(textBetween(line, 0, line.content.size)));
  return lines.join("\n");
}

/** How long the text is, counted without building it. */
export function textLength(doc: Node): number {
  return doc.content.size - doc.childCount - 1;
}

/**
 * Text as a slice to put in a document. Each `\n` splits a line, and the
 * slice is open at both ends so its first and last lines join the lines
 * on either side of where it goes.
 */
export function sliceOf(text: string, target: Schema = schema): Slice {
  if (!text.includes("\n")) {
    return text ? new Slice(Fragment.from(target.text(text)), 0, 0) : Slice.empty;
  }
  const lines = text.split("\n").map((line) => lineNode(target, line));
  return new Slice(Fragment.fromArray(lines), 1, 1);
}

/**
 * The text offset of a position. Between lines there's no character to
 * count from, so `round` picks a side: `down` gives the end of the line
 * before and `up` the start of the line after.
 */
export function offsetAt(doc: Node, pos: number, round: "down" | "up" = "down"): number {
  const $pos = doc.resolve(pos);
  const index = $pos.index(0);
  if ($pos.depth > 0) return pos - index - 1;
  if (round === "up") return index >= doc.childCount ? pos - index - 1 : pos - index;
  return index === 0 ? 0 : pos - index - 1;
}

/**
 * The position of a text offset. An offset past the end gives the end of
 * the last line.
 */
export function posAt(doc: Node, offset: number): number {
  offset = Math.max(0, offset);
  let start = 0;
  const last = doc.childCount - 1;
  for (let index = 0; index <= last; index++) {
    const size = doc.child(index).content.size;
    if (offset <= start + size || index === last) {
      return Math.min(offset, start + size) + index + 1;
    }
    start += size + 1;
  }
  return 1;
}
