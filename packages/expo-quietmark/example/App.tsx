// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

import { type PressedBlock, QuietmarkEditor, type QuietmarkEditorRef, type QuietmarkTheme } from "expo-quietmark";
import { StatusBar } from "expo-status-bar";
import { useRef, useState } from "react";
import { DynamicColorIOS, KeyboardAvoidingView, PlatformColor, Pressable, StyleSheet, Text, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";

import { SAMPLE_NOTE } from "./sample";

// Colors left out keep their defaults, which follow light and dark mode.
const NOTE_THEME: QuietmarkTheme = {
  accent: DynamicColorIOS({ light: "#5b3fd9", dark: "#a493ff" }),
  calloutTints: { tip: DynamicColorIOS({ light: "#1d8a52", dark: "#4fd18b" }) },
};

const MESSAGE_THEME: QuietmarkTheme = { baseFontSize: 16 };

export default function App() {
  return (
    <SafeAreaProvider>
      <StatusBar style="auto" />
      <Screen />
    </SafeAreaProvider>
  );
}

function Screen() {
  const note = useRef<QuietmarkEditorRef>(null);
  const [selection, setSelection] = useState({ start: 0, end: 0 });
  const [log, setLog] = useState<string[]>([]);
  const [message, setMessage] = useState("");
  const record = (line: string) => setLog((lines) => [line, ...lines].slice(0, 3));

  const send = () => {
    if (!message.trim()) return;
    record(`sent: ${JSON.stringify(message)}`);
    setMessage("");
  };

  return (
    <SafeAreaView style={styles.screen}>
      <KeyboardAvoidingView behavior="padding" style={styles.fill}>
        <View style={styles.header}>
          <Text style={styles.title}>Quietmark</Text>
          <Text style={styles.status}>
            {selection.start === selection.end ? `caret ${selection.start}` : `${selection.start}–${selection.end}`}
          </Text>
        </View>

        <QuietmarkEditor
          ref={note}
          style={styles.fill}
          defaultValue={SAMPLE_NOTE}
          options={{ preset: "note", blocks: [{ fence: "mermaid" }, { directive: "cloze" }] }}
          theme={NOTE_THEME}
          placeholder="Write something"
          contentInset={{ top: 8, left: 16, bottom: 24, right: 16 }}
          onChangeText={(text) => record(`change: ${text.length} characters`)}
          onSelectionChange={setSelection}
          onBlockPress={(block) => record(`block: ${describe(block)}`)}
          onLinkPress={({ url }) => record(`link: ${url}`)}
          onFocus={() => record("focus")}
          onBlur={() => record("blur")}
        />

        <View style={styles.toolbar}>
          <Button title="Focus" onPress={() => note.current?.focus()} />
          <Button title="Blur" onPress={() => note.current?.blur()} />
          <Button title="Top" onPress={() => note.current?.setSelection(0)} />
          <Button title="Bold" onPress={() => note.current?.insertText("**bold**")} />
          <Button
            title="Length"
            onPress={async () => record(`text: ${(await note.current?.getText())?.length ?? 0} characters`)}
          />
          <Button title="Reset" onPress={() => note.current?.setText(SAMPLE_NOTE)} />
        </View>

        <View style={styles.log}>
          {log.map((line, index) => (
            <Text key={index} numberOfLines={1} style={styles.logLine}>
              {line}
            </Text>
          ))}
        </View>

        <View style={styles.composer}>
          <QuietmarkEditor
            style={styles.message}
            value={message}
            onChangeText={setMessage}
            options="message"
            theme={MESSAGE_THEME}
            scrollEnabled={false}
            placeholder="Message"
            contentInset={{ top: 8, left: 12, bottom: 8, right: 12 }}
          />
          <Button title="Send" onPress={send} />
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

function Button({ title, onPress }: { title: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.button, pressed && styles.pressed]}>
      <Text style={styles.buttonText}>{title}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: PlatformColor("systemBackground") },
  fill: { flex: 1 },
  header: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  title: { fontSize: 22, fontWeight: "700", color: PlatformColor("label") },
  status: { fontSize: 13, fontVariant: ["tabular-nums"], color: PlatformColor("secondaryLabel") },
  toolbar: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: PlatformColor("separator"),
  },
  button: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: PlatformColor("secondarySystemBackground"),
  },
  pressed: { opacity: 0.5 },
  buttonText: { fontSize: 14, color: PlatformColor("link") },
  log: { height: 54, paddingHorizontal: 16, justifyContent: "center" },
  logLine: { fontSize: 12, fontFamily: "Menlo", color: PlatformColor("secondaryLabel") },
  composer: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: PlatformColor("separator"),
  },
  message: {
    flex: 1,
    minHeight: 38,
    borderRadius: 19,
    backgroundColor: PlatformColor("secondarySystemBackground"),
  },
});
