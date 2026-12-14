// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// Directives drawn with React views, in all three forms. A counter and a
// check take their own presses; a note, a tall card, a tag and an avatar
// show their source when pressed. `:::aside` isn't registered, so it stays
// source. "Grow notes" makes every note taller at once, including the ones
// above the screen, which mustn't move the text in sight. "In a scroll
// view" puts the editor in a scroll view that holds its place, with the
// editor's own scrolling off.

import {
  defineDirective,
  type DirectiveData,
  type DirectiveSpec,
  QuietmarkEditor,
  type QuietmarkEditorRef,
  type QuietmarkTheme,
  type Unstable_BenchmarkReport,
  type Unstable_EditorMethods,
} from "@quietmark/react-native";
import { File, Paths } from "expo-file-system";
import { type ComponentRef, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { type ColorValue, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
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

A line with :tag[x${index}]{tone=violet} in it, and words after it so it wraps onto a second line on a phone.

:::counter{start=${index}}
:::

Text between the two blocks, with :check[a box] to tick.

:::note
Tap this note to edit its source.
:::
`;
}

/** Every form once, the unregistered one, and a card taller than the screen. */
const TOUR = `## Every form

:::note
A container holds lines between its fences.
:::

::counter{start=7}

Inline, :avatar[MB] is taller than the line, which grows around it.

:::aside
Nothing draws an aside, so it stays source.
:::

## A tall card

::tall{rows=10}
`;

/** A picture with an address relative to the app's cache, which loads once the cache is allowed. */
const PICTURE = `## A picture

![Two hills under a sun](hills.png)

The picture loads when you press Load picture.
`;

/** Long enough to scroll for a while. */
export const DIRECTIVES_NOTE = [
  TOUR,
  ...Array.from({ length: 24 }, (_, index) => {
    const part = section(index + 1);
    return index === 4 ? `${part}\n${PICTURE}` : part;
  }),
].join("\n");

/**
 * Long enough that an edit near the top restyles the rest a piece at a
 * time. A third tilde on its second paragraph opens a fence over all of it.
 */
export const LONG_NOTE = `Add a third tilde to the line below to turn the rest into code, then take it away.

~~

${Array.from({ length: 72 }, (_, index) => section(index + 1)).join("\n")}`;

/** How many directive views mounted, unmounted and rendered. */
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

/** Extra lines every note shows, which "Grow notes" adds to. */
const growth = {
  lines: 0,
  listeners: new Set<() => void>(),
  grow() {
    growth.lines += 1;
    for (const listener of growth.listeners) listener();
  },
  subscribe(listener: () => void) {
    growth.listeners.add(listener);
    return () => growth.listeners.delete(listener);
  },
};

function attribute(d: DirectiveData, key: string): string | undefined {
  return d.attributes.pairs.find(([name]) => name === key)?.[1];
}

function Counter({ d, colors }: { d: DirectiveData; colors: Colors }) {
  useCounted();
  const [count, setCount] = useState(() => Number(attribute(d, "start") ?? 0));
  const [taps, setTaps] = useState<string[]>([]);
  const card = useRef<ComponentRef<typeof View>>(null);
  return (
    <View
      ref={card}
      style={[styles.counter, { backgroundColor: colors.secondaryBackground, borderColor: colors.separator }]}
    >
      <Text style={[styles.counterTitle, { color: colors.secondaryLabel }]}>
        {d.form} counter · {d.rawAttributes || "no attributes"}
      </Text>
      <View style={styles.row}>
        <Pressable
          accessibilityLabel={`Add one to the counter that started at ${attribute(d, "start") ?? 0}`}
          onPress={() => {
            setCount((value) => value + 1);
            // Where React Native thinks the card is, to check against where
            // the text drew it.
            card.current?.measureInWindow((x, y) => {
              const line = `tap at ${new Date().toLocaleTimeString()}, card at ${Math.round(x)}, ${Math.round(y)}`;
              setTaps((lines) => [...lines, line].slice(-3));
            });
          }}
          style={({ pressed }) => [styles.chip, pressed && styles.pressed]}
        >
          <Text style={styles.chipText}>+1</Text>
        </Pressable>
        <Text style={[styles.count, { color: colors.label }]}>{count}</Text>
        <Pressable
          accessibilityLabel="Clear the taps"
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

function Note({ d }: { d: DirectiveData }) {
  useCounted();
  const extra = useSyncExternalStore(growth.subscribe, () => growth.lines);
  return (
    <View style={styles.note}>
      <Text style={styles.noteTitle}>Note</Text>
      <Text style={styles.noteText}>{d.content?.trim() || "(empty)"}</Text>
      {Array.from({ length: extra }, (_, index) => (
        <Text key={index} style={styles.noteText}>
          Grown line {index + 1}
        </Text>
      ))}
    </View>
  );
}

function Tall({ d }: { d: DirectiveData }) {
  useCounted();
  const { height } = useWindowDimensions();
  const rows = Number(attribute(d, "rows") ?? 10);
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

function Tag({ d }: { d: DirectiveData }) {
  useCounted();
  return (
    <View style={styles.pill}>
      <Text style={styles.pillText}>{d.label?.text ?? d.name}</Text>
    </View>
  );
}

function Check({ d }: { d: DirectiveData }) {
  useCounted();
  const [on, setOn] = useState(false);
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: on }}
      onPress={() => setOn((value) => !value)}
      style={[styles.pill, on && styles.pillOn]}
    >
      <Text style={[styles.pillText, on && styles.pillTextOn]}>
        {on ? "☑" : "☐"} {d.label?.text ?? ""}
      </Text>
    </Pressable>
  );
}

function Avatar({ d }: { d: DirectiveData }) {
  useCounted();
  return (
    <View style={styles.avatar}>
      <Text style={styles.avatarText}>{d.label?.text ?? "?"}</Text>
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

export function DirectivesDemo({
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
  const [nested, setNested] = useState(false);
  const [pictures, setPictures] = useState(false);
  const [, refresh] = useState(0);

  useEffect(() => {
    const timer = setInterval(() => refresh((value) => value + 1), 1000);
    return () => clearInterval(timer);
  }, []);

  const directives = useMemo<DirectiveSpec[]>(
    () => [
      defineDirective({
        name: "counter",
        forms: ["container", "leaf"],
        press: "widget",
        estimatedHeight: 74,
        render: (d) => <Counter d={d} colors={colors} />,
      }),
      defineDirective({ name: "note", forms: ["container"], estimatedHeight: 52, render: (d) => <Note d={d} /> }),
      defineDirective({ name: "tall", forms: ["leaf"], render: (d) => <Tall d={d} /> }),
      defineDirective({ name: "tag", forms: ["text"], render: (d) => <Tag d={d} /> }),
      defineDirective({ name: "check", forms: ["text"], press: "widget", render: (d) => <Check d={d} /> }),
      defineDirective({ name: "avatar", forms: ["text"], render: (d) => <Avatar d={d} /> }),
    ],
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

  // The picture's address resolves against the cache from the start, and
  // it loads once the cache is a folder images may load from.
  const loadPicture = async () => {
    try {
      const file = new File(Paths.cache, "hills.png");
      file.create({ overwrite: true });
      await file.write(HILLS_PNG, { encoding: "base64" });
      setPictures(true);
      record("picture written, cache allowed");
    } catch (error) {
      record(`picture failed: ${String(error)}`);
    }
  };

  const quietmark = (
    <QuietmarkEditor
      ref={editor}
      style={nested ? undefined : styles.fill}
      scrollEnabled={!nested}
      defaultValue={DIRECTIVES_NOTE}
      options="note"
      theme={theme}
      contentInset={{ top: 8, left: 16, bottom: 24, right: 16 }}
      imageBaseUrl={Paths.cache.uri}
      allowedImageDirectories={pictures ? [Paths.cache.uri] : []}
      directives={hosting ? directives : undefined}
      onBlockPress={(block) => record(`block: ${block.kind === "directive" ? `:::${block.name}` : block.kind}`)}
    />
  );

  return (
    <>
      {nested ? (
        <ScrollView style={styles.fill} maintainVisibleContentPosition={{ minIndexForVisible: 0 }}>
          {quietmark}
        </ScrollView>
      ) : (
        quietmark
      )}
      <View style={[styles.toolbar, { borderColor: colors.separator }]}>
        <Text style={[styles.counts, { color: colors.secondaryLabel }]}>
          mounts {counts.mounts} · unmounts {counts.unmounts} · renders {counts.renders} · grown {growth.lines}
        </Text>
        <Chip colors={colors} title={hosting ? "Hosting on" : "Hosting off"} onPress={() => setHosting((on) => !on)} />
        <Chip colors={colors} title="Grow notes" onPress={growth.grow} />
        <Chip colors={colors} title={nested ? "Own scrolling" : "In a scroll view"} onPress={() => setNested((on) => !on)} />
        <Chip colors={colors} title="Bench scroll" onPress={() => bench("scroll")} />
        <Chip colors={colors} title="Bench type" onPress={() => bench("type")} />
        <Chip colors={colors} title="Reset" onPress={() => editor.current?.setText(DIRECTIVES_NOTE)} />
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
  pillOn: { backgroundColor: "#5b3fd9" },
  pillText: { fontSize: 12, color: "#3b2a99", fontWeight: "600" },
  pillTextOn: { color: "#ffffff" },
  avatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: "#1d8a52",
    alignItems: "center",
    justifyContent: "center",
  },
  avatarText: { color: "#ffffff", fontSize: 14, fontWeight: "700" },
});
