// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

import {
  type Mark,
  type MarkStyle,
  type PressedBlock,
  QuietmarkEditor,
  type QuietmarkEditorRef,
  type QuietmarkTheme,
} from "@quietmark/react-native";
import { StatusBar } from "expo-status-bar";
import { useMemo, useRef, useState } from "react";
import {
  type ColorValue,
  DynamicColorIOS,
  KeyboardAvoidingView,
  Platform,
  PlatformColor,
  Pressable,
  StyleSheet,
  Text,
  useColorScheme,
  View,
} from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";

import { SAMPLE_NOTE } from "./sample";
import { DirectivesDemo } from "./DirectivesDemo";

// Colors left out keep their defaults, which follow light and dark mode.
// iOS has colors that change with the mode by themselves. On Android the
// app picks one for the mode it's in, or names a theme attribute that
// differs at night, as the link color does.
function noteTheme(dark: boolean): QuietmarkTheme {
  if (Platform.OS === "ios") {
    return {
      accent: DynamicColorIOS({ light: "#5b3fd9", dark: "#a493ff" }),
      calloutTints: { tip: DynamicColorIOS({ light: "#1d8a52", dark: "#4fd18b" }) },
    };
  }
  return {
    accent: dark ? "#a493ff" : "#5b3fd9",
    link: PlatformColor("?attr/colorAccent"),
    calloutTints: { tip: dark ? "#4fd18b" : "#1d8a52" },
  };
}

const MESSAGE_THEME: QuietmarkTheme = { baseFontSize: 16 };

// The message box keeps mentions and files whole, drawn as chips.
function messageMarkStyles(dark: boolean): Record<string, MarkStyle> {
  return {
    mention: { background: dark ? "#3b3266" : "#e6e0ff", foreground: dark ? "#c9bfff" : "#4a2fc4", radius: 4 },
    file: { background: dark ? "#1f3b2c" : "#dcf3e6", foreground: dark ? "#7fe0a8" : "#16703f", radius: 4 },
  };
}

function describeMarks(marks: Mark[]): string {
  return marks.map((mark) => `${mark.kind} ${mark.range.from}–${mark.range.to}`).join(", ") || "no marks";
}

interface Colors {
  background: ColorValue;
  secondaryBackground: ColorValue;
  label: ColorValue;
  secondaryLabel: ColorValue;
  separator: ColorValue;
  link: ColorValue;
}

const IOS_COLORS: Colors = {
  background: PlatformColor("systemBackground"),
  secondaryBackground: PlatformColor("secondarySystemBackground"),
  label: PlatformColor("label"),
  secondaryLabel: PlatformColor("secondaryLabel"),
  separator: PlatformColor("separator"),
  link: PlatformColor("link"),
};

const ANDROID_LIGHT: Colors = {
  background: "#ffffff",
  secondaryBackground: "#f0f0f3",
  label: "#1c1b1f",
  secondaryLabel: "#5f5e66",
  separator: "#d4d3da",
  link: "#3a5bd9",
};

const ANDROID_DARK: Colors = {
  background: "#121214",
  secondaryBackground: "#232327",
  label: "#e6e4ea",
  secondaryLabel: "#a3a1aa",
  separator: "#3a3a40",
  link: "#8fa6ff",
};

export default function App() {
  return (
    <SafeAreaProvider>
      <StatusBar style="auto" />
      <Screen />
    </SafeAreaProvider>
  );
}

function Screen() {
  const dark = useColorScheme() === "dark";
  const colors = Platform.OS === "ios" ? IOS_COLORS : dark ? ANDROID_DARK : ANDROID_LIGHT;
  const theme = useMemo(() => noteTheme(dark), [dark]);
  const markStyles = useMemo(() => messageMarkStyles(dark), [dark]);
  const note = useRef<QuietmarkEditorRef>(null);
  const composer = useRef<QuietmarkEditorRef>(null);
  const [selection, setSelection] = useState({ start: 0, end: 0 });
  const [log, setLog] = useState<string[]>([]);
  const [message, setMessage] = useState("");
  const [messageMarks, setMessageMarks] = useState<Mark[]>([]);
  const [directivesDemo, setDirectivesDemo] = useState(false);
  // Numbered, so the order events came in shows.
  const logged = useRef(0);
  const inserted = useRef(0);
  const record = (line: string) => {
    logged.current += 1;
    const numbered = `${logged.current} ${line}`;
    setLog((lines) => [numbered, ...lines].slice(0, 3));
  };

  const send = () => {
    if (!message.trim()) return;
    record(`sent: ${JSON.stringify(message)}, ${describeMarks(messageMarks)}`);
    setMessage("");
    setMessageMarks([]);
  };

  const insertMark = (kind: string, text: string) => {
    inserted.current += 1;
    composer.current?.insertMark({ id: `${kind}-${inserted.current}`, kind, text });
  };

  return (
    <SafeAreaView style={[styles.fill, { backgroundColor: colors.background }]}>
      <KeyboardAvoidingView behavior="padding" style={styles.fill}>
        <View style={styles.header}>
          <Text style={[styles.title, { color: colors.label }]}>Quietmark</Text>
          <Text style={[styles.status, { color: colors.secondaryLabel }]}>
            {selection.start === selection.end ? `caret ${selection.start}` : `${selection.start}–${selection.end}`}
          </Text>
          <Button
            colors={colors}
            title={directivesDemo ? "Note" : "Directives"}
            onPress={() => setDirectivesDemo((on) => !on)}
          />
        </View>

        {directivesDemo ? (
          <DirectivesDemo colors={colors} theme={theme} record={record} />
        ) : (
          <>
            <QuietmarkEditor
              ref={note}
              style={styles.fill}
              defaultValue={SAMPLE_NOTE}
              options={{ preset: "note", blocks: [{ fence: "mermaid" }, { directive: "cloze" }] }}
              theme={theme}
              placeholder="Write something"
              accessibilityLabel="Note"
              contentInset={{ top: 8, left: 16, bottom: 24, right: 16 }}
              onChangeText={(text) => record(`change: ${text.length} characters`)}
              onSelectionChange={setSelection}
              onBlockPress={(block) => record(`block: ${describe(block)}`)}
              onLinkPress={({ url }) => record(`link: ${url}`)}
              onFocus={() => record("focus")}
              onBlur={() => record("blur")}
            />

            <View style={[styles.toolbar, { borderColor: colors.separator }]}>
              <Button colors={colors} title="Focus" onPress={() => note.current?.focus()} />
              <Button colors={colors} title="Blur" onPress={() => note.current?.blur()} />
              <Button colors={colors} title="Top" onPress={() => note.current?.setSelection(0)} />
              <Button colors={colors} title="Bold" onPress={() => note.current?.insertText("**bold**")} />
              <Button
                colors={colors}
                title="Length"
                onPress={async () => record(`text: ${(await note.current?.getText())?.length ?? 0} characters`)}
              />
              <Button colors={colors} title="Reset" onPress={() => note.current?.setText(SAMPLE_NOTE)} />
            </View>
          </>
        )}

        <View style={styles.log}>
          {log.map((line, index) => (
            <Text key={index} numberOfLines={1} style={[styles.logLine, { color: colors.secondaryLabel }]}>
              {line}
            </Text>
          ))}
        </View>

        <View style={[styles.composer, { borderColor: colors.separator }]}>
          <QuietmarkEditor
            ref={composer}
            style={[styles.message, { backgroundColor: colors.secondaryBackground }]}
            value={message}
            marks={messageMarks}
            markStyles={markStyles}
            onChange={(change) => {
              record(`message change: ${describeMarks(change.marks)}`);
              setMessage(change.text);
              setMessageMarks(change.marks);
            }}
            onChangeText={(text) => record(`message text: ${JSON.stringify(text)}`)}
            onSelectionChange={({ start, end }) => record(`message selection: ${start}–${end}`)}
            options="message"
            theme={MESSAGE_THEME}
            scrollEnabled={false}
            placeholder="Message"
            contentInset={{ top: 8, left: 12, bottom: 8, right: 12 }}
          />
          <Button colors={colors} title="@ada" onPress={() => insertMark("mention", "@ada")} />
          <Button colors={colors} title="main.rs" onPress={() => insertMark("file", "main.rs")} />
          <Button colors={colors} title="Send" onPress={send} />
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function describe(block: PressedBlock): string {
  switch (block.kind) {
    case "fence":
      return `${block.info} fence on lines ${block.first + 1}–${block.last + 1}`;
    case "directive":
      return `:::${block.name}`;
    case "image":
      return `image ${block.url}`;
    case "callout":
      return `${block.callout} callout`;
    default:
      return block.kind;
  }
}

function Button({ colors, title, onPress }: { colors: Colors; title: string; onPress: () => void }) {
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
  header: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  title: { fontSize: 22, fontWeight: "700" },
  status: { fontSize: 13, fontVariant: ["tabular-nums"] },
  toolbar: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  button: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  pressed: { opacity: 0.5 },
  buttonText: { fontSize: 14 },
  log: { height: 54, paddingHorizontal: 16, justifyContent: "center" },
  logLine: { fontSize: 12, fontFamily: Platform.select({ ios: "Menlo", default: "monospace" }) },
  composer: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  message: {
    flex: 1,
    minHeight: 38,
    borderRadius: 19,
  },
});
