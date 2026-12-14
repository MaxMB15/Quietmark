// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// Marks in the undo history. The history keeps steps, and marks live beside
// the text, so a change to them rides along as a step of its own that leaves
// the text alone. Undo inverts it like any other step: a mark an edit took
// comes back with its text, with the same id and kind, and redo takes it
// again.
//
// The plugin follows each edit with that step, so it lands after the edit in
// the history and before it in an undo, while the edit's text is still gone.
// A step can't say where a mark goes in text that isn't there yet, so it
// names the stretch of text the edit left in its place, and where in that
// stretch the mark sits once the stretch reads as it did. Undo brings the
// stretch back around it, and the mark is found there at the end.

import type { Mark, Range } from "@quietmark/core";
import type { Node, Schema } from "prosemirror-model";
import { type Mappable, Step, StepMap, StepResult, type Transform } from "prosemirror-transform";
import { offsetAt, posAt, textBetween } from "./schema.js";

/** A mark a step takes away or brings back, by the stretch of text around it. */
export interface PlacedMark {
  id: string;
  kind: string;
  /** The stretch, as positions in the document at the step. */
  around: Range;
  /** How many characters the stretch holds when it reads as it did. */
  span: number;
  /** Where the mark is in the stretch then, in characters from its start. */
  at: Range;
  /** The mark's text. */
  text: string;
}

const STEP_ID = "quietmark.marks";

/**
 * Takes marks away and brings others back, and changes no text. The plugin
 * adds one after an edit that changed the marks, in the same undo step.
 */
export class MarksStep extends Step {
  constructor(
    readonly removed: readonly PlacedMark[],
    readonly added: readonly PlacedMark[],
  ) {
    super();
  }

  apply(doc: Node): StepResult {
    return StepResult.ok(doc);
  }

  getMap(): StepMap {
    return StepMap.empty;
  }

  invert(): MarksStep {
    return new MarksStep(this.added, this.removed);
  }

  map(mapping: Mappable): MarksStep {
    const move = (placed: PlacedMark): PlacedMark => ({
      ...placed,
      around: { from: mapping.map(placed.around.from, -1), to: mapping.map(placed.around.to, 1) },
    });
    return new MarksStep(this.removed.map(move), this.added.map(move));
  }

  toJSON(): { stepType: string; removed: readonly PlacedMark[]; added: readonly PlacedMark[] } {
    return { stepType: STEP_ID, removed: this.removed, added: this.added };
  }

  static fromJSON(_schema: Schema, json: { removed?: unknown; added?: unknown }): MarksStep {
    if (!Array.isArray(json.removed) || !Array.isArray(json.added)) {
      throw new RangeError("Invalid input for MarksStep.fromJSON");
    }
    return new MarksStep(json.removed as PlacedMark[], json.added as PlacedMark[]);
  }
}

try {
  Step.jsonID(STEP_ID, MarksStep);
} catch {
  // Another copy of this module named it first, which serves as well.
}

/** What an edit did to the marks, waiting to go into the history. */
export interface MarksRecord {
  removed: readonly PlacedMark[];
  added: readonly PlacedMark[];
}

/** A mark placed by its own text, which is all there in `doc`. */
export function placedAt(doc: Node, mark: Mark): PlacedMark {
  const { from, to } = mark.range;
  const text = textBetween(doc, posAt(doc, from), posAt(doc, to));
  return {
    id: mark.id,
    kind: mark.kind,
    around: { from: posAt(doc, from), to: posAt(doc, to) },
    span: to - from,
    at: { from: 0, to: to - from },
    text,
  };
}

/** A record moved through a transaction that came after it. */
export function mapRecord(record: MarksRecord, tr: Transform): MarksRecord {
  const step = new MarksStep(record.removed, record.added).map(tr.mapping);
  return { removed: step.removed, added: step.added };
}

const sameMark = (a: Mark, b: Mark): boolean =>
  a.id === b.id && a.kind === b.kind && a.range.from === b.range.from && a.range.to === b.range.to;

/**
 * Where a placed mark is at the end of a transaction, from the step at
 * `index`, or null if its text isn't there. The stretch's ends are moved
 * both ways where text lands on them, so it may have grown by what came
 * back on either side; the tightest one that holds `span` characters, with
 * the mark's text where it should be, is the one.
 */
function resolve(placed: PlacedMark, tr: Transform, index: number): Range | null {
  const rest = tr.mapping.slice(index + 1);
  const { doc } = tr;
  const end = (pos: number, assoc: number, round: "down" | "up") => offsetAt(doc, rest.map(pos, assoc), round);
  const fromLow = end(placed.around.from, -1, "down");
  const fromHigh = end(placed.around.from, 1, "up");
  const toLow = end(placed.around.to, -1, "down");
  const toHigh = end(placed.around.to, 1, "up");
  const reads = (range: Range) => textBetween(doc, posAt(doc, range.from), posAt(doc, range.to)) === placed.text;
  for (const [from, to] of [
    [fromHigh, toLow],
    [fromLow, toLow],
    [fromHigh, toHigh],
    [fromLow, toHigh],
  ] as const) {
    if (to - from !== placed.span) continue;
    const range = { from: from + placed.at.from, to: from + placed.at.to };
    if (reads(range)) return range;
  }
  // Text came back on both sides, or the stretch moved: the mark's text
  // inside the widest stretch, nearest where it should start.
  if (placed.text.length === 0 || toHigh <= fromLow) return null;
  const stretch = textBetween(doc, posAt(doc, fromLow), posAt(doc, toHigh));
  const want = placed.at.from;
  let best: number | null = null;
  for (let at = stretch.indexOf(placed.text); at !== -1; at = stretch.indexOf(placed.text, at + 1)) {
    if (best === null || Math.abs(at - want) < Math.abs(best - want)) best = at;
  }
  return best === null ? null : { from: fromLow + best, to: fromLow + best + placed.text.length };
}

/** What a transaction's mark steps take away and bring back, where it ends. */
export interface SteppedMarks {
  removed: Mark[];
  added: Mark[];
}

/**
 * The marks a transaction's steps take away and bring back, in the
 * document it ends with, or null if it holds no mark step. Steps run in
 * order, so a mark brought back and then taken away is neither.
 */
export function steppedMarks(tr: Transform): SteppedMarks | null {
  let found = false;
  const removed: Mark[] = [];
  const added: Mark[] = [];
  for (let index = 0; index < tr.steps.length; index++) {
    const step = tr.steps[index];
    if (!(step instanceof MarksStep)) continue;
    found = true;
    for (const placed of step.removed) {
      const range = resolve(placed, tr, index);
      if (!range) continue;
      const mark = { id: placed.id, kind: placed.kind, range };
      const earlier = added.findIndex((each) => sameMark(each, mark));
      if (earlier === -1) removed.push(mark);
      else added.splice(earlier, 1);
    }
    for (const placed of step.added) {
      const range = resolve(placed, tr, index);
      if (!range) continue;
      const mark = { id: placed.id, kind: placed.kind, range };
      const earlier = removed.findIndex((each) => sameMark(each, mark));
      if (earlier !== -1) removed.splice(earlier, 1);
      added.push(mark);
    }
  }
  return found ? { removed, added } : null;
}

/**
 * `marks` with what `stepped` takes away gone and what it brings back
 * added, in text order, or `marks` itself if that changes nothing.
 */
export function applyStepped(marks: readonly Mark[], stepped: SteppedMarks): readonly Mark[] {
  const kept = marks.filter((mark) => !stepped.removed.some((each) => sameMark(each, mark)));
  const added = stepped.added.filter((mark) => !kept.some((each) => sameMark(each, mark)));
  if (kept.length === marks.length && added.length === 0) return marks;
  return [...kept, ...added].sort((a, b) => a.range.from - b.range.from || a.range.to - b.range.to);
}

/**
 * What changed between the marks an edit left and the marks after it, the
 * ones it added placed by their own text in `doc`.
 */
export function markChanges(doc: Node, left: readonly Mark[], after: readonly Mark[]): MarksRecord {
  const keyOf = (mark: Mark) => `${mark.range.from}:${mark.range.to}:${mark.kind}:${mark.id}`;
  const was = new Set(left.map(keyOf));
  const now = new Set(after.map(keyOf));
  return {
    removed: left.filter((mark) => !now.has(keyOf(mark))).map((mark) => placedAt(doc, mark)),
    added: after.filter((mark) => !was.has(keyOf(mark))).map((mark) => placedAt(doc, mark)),
  };
}
