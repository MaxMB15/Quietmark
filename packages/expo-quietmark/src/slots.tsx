// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// Experimental: the app's React views laid inside the editor's text. The
// shapes here are private and will change.

import { requireNativeView } from "expo";
import { type ComponentType, memo, type ReactNode } from "react";
import type { ViewProps } from "react-native";

/** An item in the text that the app draws with its own view. */
export interface Unstable_Slot {
  /** Stays the same while the item stays in the text, as it's edited or moved. */
  id: string;
  /** `block` for a `:::name` directive, `inline` for a `$formula$`. */
  kind: "block" | "inline";
  /** The directive's name, or `formula`. */
  name: string;
  /** The directive's attributes as written. */
  attributes: string;
  /** What it draws from: a directive's body, a formula without its `$`. */
  source: string;
}

export interface Unstable_Slots {
  /** Directives whose blocks the app draws. Each must also be in `options.blocks`. */
  names?: string[];
  /** Whether the app draws each `$formula$`. */
  inline?: boolean;
  /**
   * The view for an item. A block's view is as wide as the text; an inline
   * view keeps its own width, and is cut to its line's height.
   */
  render: (slot: Unstable_Slot) => ReactNode;
  /**
   * Whether the view takes taps. By default a tap goes to the text, which
   * puts the caret in the item and shows its source.
   */
  interactive?: (slot: Unstable_Slot) => boolean;
}

export interface NativeSlotsEvent {
  /** The text's width, which a block's view takes. */
  width: number;
  slots: Unstable_Slot[];
}

/** One run of `unstable_benchmark`, in milliseconds. */
export interface Unstable_BenchmarkReport {
  kind: "scroll" | "type";
  typed: number;
  /** Time between frames, against the display's frame time. */
  frames: Stats & { targetMs: number; long: number };
  /** Main-thread time each step took: one scroll position or one key. */
  work: Stats;
}

interface Stats {
  count: number;
  mean?: number;
  p50?: number;
  p95?: number;
  p99?: number;
  max?: number;
}

const NativeSlot = requireNativeView("ExpoQuietmark", "QuietmarkSlotView") as ComponentType<
  ViewProps & { slotId: string }
>;

function same(a: Unstable_Slot, b: Unstable_Slot): boolean {
  return (
    a.id === b.id &&
    a.kind === b.kind &&
    a.name === b.name &&
    a.attributes === b.attributes &&
    a.source === b.source
  );
}

interface SlotProps {
  slot: Unstable_Slot;
  width: number;
  slots: Unstable_Slots;
}

/**
 * The editor's child for one item. The editor moves it into the text; its
 * own layout only gives it a size, so it sits at the editor's top left.
 */
export const SlotView = memo(
  function SlotView({ slot, width, slots }: SlotProps) {
    const interactive = slots.interactive?.(slot) ?? false;
    return (
      <NativeSlot
        slotId={slot.id}
        collapsable={false}
        pointerEvents={interactive ? "auto" : "none"}
        style={
          slot.kind === "block"
            ? { position: "absolute", left: 0, top: 0, width }
            : { position: "absolute", left: 0, top: 0 }
        }
      >
        {slots.render(slot)}
      </NativeSlot>
    );
  },
  (before, after) =>
    before.width === after.width &&
    before.slots.render === after.slots.render &&
    before.slots.interactive === after.slots.interactive &&
    same(before.slot, after.slot),
);
