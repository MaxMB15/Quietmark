// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// Experimental: React views laid inside the editor's text. A counter takes
// its own taps; a note, a tall card and an inline formula let a tap through
// to the text, which shows their source. A picture loads from a file once
// "Load picture" writes it. "Long note" swaps in a note long enough that an
// edit near its top restyles the rest a piece at a time.

import {
  QuietmarkEditor,
  type QuietmarkEditorRef,
  type QuietmarkTheme,
  type Unstable_BenchmarkReport,
  type Unstable_EditorMethods,
  type Unstable_Slot,
  type Unstable_Slots,
} from "expo-quietmark";
import { File, Paths } from "expo-file-system";
import { useEffect, useMemo, useRef, useState } from "react";
import { type ColorValue, Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { HILLS_PNG } from "./picture";

interface Colors {
  secondaryBackground: ColorValue;
  label: ColorValue;
  secondaryLabel: ColorValue;
  separator: ColorValue;
  link: ColorValue;
}

function section(index: number): string {
  return `## Part ${index}

A line with $x^${index}$ in it, and words after it so it wraps onto a second line on a phone.

:::counter{start=${index}}
:::

Text between the two blocks.

:::note
Tap this note to edit its source.
:::
`;
}

/**
 * A card taller than the screen. A container with neither a body nor
 * attributes stays text, so the rows go in an attribute.
 */
const TALL = `## A tall card

:::tall{rows=10}
:::
`;

/** A picture with an address relative to the app's cache, so it loads only once there's a base. */
const PICTURE = `## A picture

![Two hills under a sun](hills.png)

The picture loads when you press Load picture.
`;

/** Long enough to scroll for a while. */
export const SLOTS_NOTE = Array.from({ length: 24 }, (_, index) => {
  const part = section(index + 1);
  if (index === 2) return `${part}\n${TALL}`;
  if (index === 4) return `${part}\n${PICTURE}`;
  return part;
}).join("\n");

/**
 * Long enough that an edit near the top restyles the rest a piece at a
 * time. A third tilde on its second paragraph opens a fence over all of it.
 */
export const LONG_NOTE = `Add a third tilde to the line below to turn the rest into code, then take it away.

~~

${Array.from({ length: 72 }, (_, index) => section(index + 1)).join("\n")}`;

/** How many slot views mounted, unmounted and rendered. */
const counts = { mounts: 0, unmounts: 0, renders: 0 };

function useCounted() {
  counts.renders += 1;
  useEffect(() => {
    counts.mounts += 1;
    return () => {
      counts.unmounts += 1;
    };
  }, []);
}

function Counter({ slot, colors }: { slot: Unstable_Slot; colors: Colors }) {
  useCounted();
  const start = Number(/start=(\d+)/.exec(slot.attributes)?.[1] ?? 0);
  const [count, setCount] = useState(start);
  const [taps, setTaps] = useState<string[]>([]);
  return (
    <View style={[styles.counter, { backgroundColor: colors.secondaryBackground, borderColor: colors.separator }]}>
      <Text style={[styles.counterTitle, { color: colors.secondaryLabel }]}>
        counter {slot.id} · {slot.attributes || "no attributes"}
      </Text>
      <View style={styles.row}>
        <Pressable
          testID={`plus-${slot.id}`}
          accessibilityLabel={`Add one to counter ${slot.id}`}
          onPress={() => {
            setCount((value) => value + 1);
            setTaps((lines) => [...lines, `tap at ${new Date().toLocaleTimeString()}`].slice(-3));
          }}
          style={({ pressed }) => [styles.chip, pressed && styles.pressed]}
        >
          <Text style={styles.chipText}>+1</Text>
        </Pressable>
        <Text style={[styles.count, { color: colors.label }]}>{count}</Text>
        <Pressable
          accessibilityLabel={`Clear counter ${slot.id}`}
          onPress={() => setTaps([])}
          style={({ pressed }) => [styles.chip, styles.quiet, pressed && styles.pressed]}
        >
          <Text style={[styles.chipText, { color: colors.link }]}>Clear</Text>
        </Pressable>
      </View>
      {taps.map((line, index) => (
        <Text key={index} style={[styles.tap, { color: colors.secondaryLabel }]}>
          {line}
        </Text>
      ))}
    </View>
  );
}

function Note({ slot }: { slot: Unstable_Slot }) {
  useCounted();
  return (
    <View style={styles.note}>
      <Text style={styles.noteTitle}>Note</Text>
      <Text style={styles.noteText}>{slot.source.trim() || "(empty)"}</Text>
    </View>
  );
}

function Tall({ slot }: { slot: Unstable_Slot }) {
  useCounted();
  const { height } = useWindowDimensions();
  const rows = Number(/rows=(\d+)/.exec(slot.attributes)?.[1] ?? 10);
  return (
    <View style={[styles.tall, { height: Math.round(height * 1.5) }]}>
      {Array.from({ length: rows }, (_, index) => (
        <Text key={index} style={styles.tallText}>
          Tall card, row {index + 1} of {rows}
        </Text>
      ))}
    </View>
  );
}

function Formula({ slot }: { slot: Unstable_Slot }) {
  useCounted();
  return (
    <View style={styles.pill}>
      <Text style={styles.pillText}>{slot.source}</Text>
    </View>
  );
}

function summary(report: Unstable_BenchmarkReport): string {
  const f = report.frames;
  const w = report.work;
  const ms = (value: number | undefined) => (value ?? 0).toFixed(1);
  return (
    `${report.kind}: frames p50 ${ms(f.p50)} p95 ${ms(f.p95)} max ${ms(f.max)} ms, ` +
    `${f.long}/${f.count} long; work p50 ${ms(w.p50)} p95 ${ms(w.p95)} max ${ms(w.max)} ms`
  );
}

export function SlotsDemo({
  colors,
  theme,
  record,
}: {
  colors: Colors;
  theme: QuietmarkTheme;
  record: (line: string) => void;
}) {
  const editor = useRef<QuietmarkEditorRef & Unstable_EditorMethods>(null);
  const [hosting, setHosting] = useState(true);
  const [pictures, setPictures] = useState<string | undefined>(undefined);
  const [, refresh] = useState(0);

  useEffect(() => {
    const timer = setInterval(() => refresh((value) => value + 1), 1000);
    return () => clearInterval(timer);
  }, []);

  const slots = useMemo<Unstable_Slots>(
    () => ({
      names: ["counter", "note", "tall"],
      inline: true,
      render: (slot) => {
        if (slot.kind === "inline") return <Formula slot={slot} />;
        if (slot.name === "counter") return <Counter slot={slot} colors={colors} />;
        if (slot.name === "tall") return <Tall slot={slot} />;
        return <Note slot={slot} />;
      },
      interactive: (slot) => slot.name === "counter",
    }),
    [colors],
  );

  const bench = async (kind: "scroll" | "type") => {
    try {
      const report = await editor.current?.unstable_benchmark(kind, 4);
      if (!report) return;
      const line = `${hosting ? "hosted" : "plain"} ${summary(report)}`;
      console.log(`[bench] ${line} ${JSON.stringify(report)}`);
      record(line);
    } catch (error) {
      record(`bench failed: ${String(error)}`);
    }
  };

  // The editor reads a picture only from a folder the app allows, and the
  // picture's relative address resolves once there's a base.
  const loadPicture = async () => {
    try {
      const file = new File(Paths.cache, "hills.png");
      file.create({ overwrite: true });
      await file.write(HILLS_PNG, { encoding: "base64" });
      setPictures(Paths.cache.uri);
      record("picture written");
    } catch (error) {
      record(`picture failed: ${String(error)}`);
    }
  };

  return (
    <>
      <QuietmarkEditor
        ref={editor}
        style={styles.fill}
        defaultValue={SLOTS_NOTE}
        options={{
          preset: "note",
          blocks: [{ directive: "counter" }, { directive: "note" }, { directive: "tall" }],
        }}
        theme={theme}
        contentInset={{ top: 8, left: 16, bottom: 24, right: 16 }}
        imageBaseUrl={pictures}
        allowedImageDirectories={[Paths.cache.uri]}
        unstable_slots={hosting ? slots : undefined}
        onBlockPress={(block) => record(`block: ${block.kind === "directive" ? `:::${block.name}` : block.kind}`)}
      />
      <View style={[styles.toolbar, { borderColor: colors.separator }]}>
        <Text style={[styles.counts, { color: colors.secondaryLabel }]}>
          mounts {counts.mounts} · unmounts {counts.unmounts} · renders {counts.renders}
        </Text>
        <Chip colors={colors} title={hosting ? "Hosting on" : "Hosting off"} onPress={() => setHosting((on) => !on)} />
        <Chip colors={colors} title="Bench scroll" onPress={() => bench("scroll")} />
        <Chip colors={colors} title="Bench type" onPress={() => bench("type")} />
        <Chip colors={colors} title="Reset" onPress={() => editor.current?.setText(SLOTS_NOTE)} />
        <Chip colors={colors} title="Load picture" onPress={loadPicture} />
        <Chip colors={colors} title="Long note" onPress={() => editor.current?.setText(LONG_NOTE)} />
      </View>
    </>
  );
}

function Chip({ colors, title, onPress }: { colors: Colors; title: string; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.button, { backgroundColor: colors.secondaryBackground }, pressed && styles.pressed]}
    >
      <Text style={[styles.buttonText, { color: colors.link }]}>{title}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  toolbar: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  counts: { width: "100%", fontSize: 12, fontVariant: ["tabular-nums"] },
  button: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8 },
  buttonText: { fontSize: 14 },
  pressed: { opacity: 0.5 },
  counter: { borderRadius: 10, borderWidth: StyleSheet.hairlineWidth, padding: 10, gap: 6 },
  counterTitle: { fontSize: 12 },
  row: { flexDirection: "row", alignItems: "center", gap: 10 },
  chip: { backgroundColor: "#5b3fd9", paddingHorizontal: 14, paddingVertical: 6, borderRadius: 14 },
  quiet: { backgroundColor: "transparent" },
  chipText: { color: "#ffffff", fontSize: 15, fontWeight: "600" },
  count: { fontSize: 20, fontWeight: "700", fontVariant: ["tabular-nums"], minWidth: 32 },
  tap: { fontSize: 12 },
  note: { backgroundColor: "#fff4d6", borderRadius: 10, padding: 10, gap: 2 },
  noteTitle: { fontSize: 12, fontWeight: "700", color: "#8a5a00" },
  noteText: { fontSize: 15, color: "#3d2a00" },
  tall: { backgroundColor: "#dff1ff", borderRadius: 10, padding: 12, justifyContent: "space-between" },
  tallText: { fontSize: 15, color: "#0b3d66", fontWeight: "600" },
  pill: { backgroundColor: "#e9e4ff", borderRadius: 9, paddingHorizontal: 6, height: 18, justifyContent: "center" },
  pillText: { fontSize: 12, color: "#3b2a99", fontWeight: "600" },
});
