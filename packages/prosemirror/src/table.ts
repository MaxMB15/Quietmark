// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// A table lines up as a grid without touching its text. Its lines draw in
// a fixed-width font, each cell counts the characters that show, and an
// empty gap of the missing width goes into every cell that's narrower than
// its column. What shows depends on the selection, so the gaps are worked
// out each time the block draws.

import type { Align, Glyph, Marker, Range, Table } from "@quietmark/core";

/** Room to leave in a cell: `width` characters at offset `at`. */
export interface Pad {
  at: number;
  width: number;
}

/** Characters that take two cells in a fixed-width font, or none. */
function charWidth(code: number): number {
  // Marks that join the character before, and zero-width joiners and
  // variation selectors.
  if (
    (code >= 0x300 && code <= 0x36f) ||
    (code >= 0x200b && code <= 0x200f) ||
    (code >= 0xfe00 && code <= 0xfe0f)
  ) {
    return 0;
  }
  if (
    (code >= 0x1100 && code <= 0x115f) ||
    (code >= 0x2e80 && code <= 0xa4cf) ||
    (code >= 0xac00 && code <= 0xd7a3) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xfe30 && code <= 0xfe4f) ||
    (code >= 0xff00 && code <= 0xff60) ||
    (code >= 0xffe0 && code <= 0xffe6) ||
    (code >= 0x1f300 && code <= 0x1faff) ||
    (code >= 0x20000 && code <= 0x3fffd)
  ) {
    return 2;
  }
  return 1;
}

/** How wide a glyph draws, in characters. */
function glyphWidth(glyph: Glyph): number {
  switch (glyph.kind) {
    case "footnote":
      return String(glyph.number).length;
    case "formula":
      return glyph.source.length;
    case "cellBorder":
    case "bullet":
      return 1;
    case "taskBox":
      return 2;
    default:
      return 0;
  }
}

/**
 * The width of `text` from `from` up to `to` as it shows: hidden markers
 * count as what they draw, and every other character as its own width.
 */
function shownWidth(text: string, from: number, to: number, hidden: readonly Marker[]): number {
  let width = 0;
  let at = from;
  let next = 0;
  while (next < hidden.length && (hidden[next]?.range.to ?? 0) <= from) next++;
  while (at < to) {
    const marker = hidden[next];
    if (marker && marker.range.from <= at) {
      // A marker inside one already passed draws nothing of its own.
      if (marker.glyph && marker.range.to > at && marker.range.from >= from) {
        width += glyphWidth(marker.glyph);
      }
      at = Math.max(at, marker.range.to);
      next++;
      continue;
    }
    const code = text.codePointAt(at) ?? 0;
    width += charWidth(code);
    at += code > 0xffff ? 2 : 1;
  }
  return width;
}

/** Each row's cells, as the ranges between its pipes. */
function segments(row: Range, pipes: readonly number[]): Range[] {
  const out: Range[] = [];
  let from = row.from;
  for (const pipe of pipes) {
    out.push({ from, to: pipe });
    from = pipe + 1;
  }
  out.push({ from, to: row.to });
  return out;
}

/**
 * The room each of a table's cells needs. `text` is its block's text,
 * `markers` its block's markers, and `shown` says which of them show; all
 * count from the block's start. `padDelimiter` is false while the
 * delimiter row is folded away.
 */
export function tablePads(
  text: string,
  table: Table,
  markers: readonly Marker[],
  shown: readonly boolean[],
  padDelimiter: boolean,
): Pad[] {
  const hidden: Marker[] = [];
  const borders: number[] = [];
  markers.forEach((marker, index) => {
    if (marker.range.to <= table.range.from || marker.range.from >= table.range.to) return;
    if (marker.glyph?.kind === "cellBorder") borders.push(marker.range.from);
    if (!shown[index]) hidden.push(marker);
  });
  hidden.sort((a, b) => a.range.from - b.range.from);
  borders.sort((a, b) => a - b);

  const rows = [table.rows[0], { range: table.delimiter, cells: [] }, ...table.rows.slice(1)].filter(
    (row) => row !== undefined,
  );
  const cut = rows.map((row) => {
    const { range } = row;
    let pipes: number[];
    if (range === table.delimiter) {
      // A delimiter row holds only dashes, colons and pipes.
      pipes = [];
      for (let at = range.from; at < range.to; at++) if (text[at] === "|") pipes.push(at);
    } else {
      pipes = borders.filter((at) => at >= range.from && at < range.to);
    }
    // A row with a pipe first has an empty piece before it, not a cell.
    const lead = /^\s*\|/.test(text.slice(range.from, range.to)) ? 1 : 0;
    const pieces = segments(range, pipes).map((piece) => ({
      ...piece,
      width: shownWidth(text, piece.from, piece.to, hidden),
    }));
    return { range, lead, pieces, delimiter: range === table.delimiter };
  });

  const columns: number[] = [];
  for (const row of cut) {
    row.pieces.forEach((piece, index) => {
      const column = index - row.lead;
      if (column < 0) return;
      columns[column] = Math.max(columns[column] ?? 0, piece.width);
    });
  }

  const pads: Pad[] = [];
  for (const row of cut) {
    if (row.delimiter && !padDelimiter) continue;
    row.pieces.forEach((piece, index) => {
      const column = index - row.lead;
      if (column < 0) return;
      // The piece after a closing pipe is the row's end, not a cell.
      const closing = index === row.pieces.length - 1 && index > 0 && column >= table.align.length;
      if (closing) return;
      const need = (columns[column] ?? 0) - piece.width;
      if (need <= 0) return;
      const align: Align = table.align[column] ?? "none";
      if (align === "right") pads.push({ at: piece.from, width: need });
      else if (align === "center") {
        const before = Math.floor(need / 2);
        if (before > 0) pads.push({ at: piece.from, width: before });
        pads.push({ at: piece.to, width: need - before });
      } else pads.push({ at: piece.to, width: need });
    });
  }
  return pads;
}
