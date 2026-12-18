<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (c) 2026 Max Boksem -->
<!-- A Quietmark editor with v-model over its Markdown. -->
<script setup lang="ts">
import { docOf, quietmark, schema, setMarkdown, textOf } from "@quietmark/prosemirror";
import "@quietmark/prosemirror/style.css";
import { baseKeymap } from "prosemirror-commands";
import { history, redo, undo } from "prosemirror-history";
import { keymap } from "prosemirror-keymap";
import { EditorState } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { onBeforeUnmount, onMounted, useTemplateRef, watch } from "vue";

const props = defineProps<{ label: string }>();
const text = defineModel<string>({ required: true });
const place = useTemplateRef<HTMLElement>("place");

// Not in a ref: Vue would wrap the view in a proxy, which breaks ProseMirror.
let view: EditorView | undefined;

onMounted(() => {
  view = new EditorView(place.value, {
    state: EditorState.create({
      schema,
      doc: docOf(text.value),
      plugins: [
        // First, so Enter, Tab and Backspace reach it before any keymap.
        quietmark({ onChange: (change) => (text.value = change.text) }),
        history(),
        keymap({ "Mod-z": undo, "Shift-Mod-z": redo, "Mod-y": redo }),
        keymap(baseKeymap),
      ],
    }),
    attributes: () => ({ "aria-label": props.label }),
  });
});

// A text set from outside goes in. One the editor just reported is already there.
watch(text, (next) => {
  if (view && next !== textOf(view.state.doc)) setMarkdown(next)(view.state, view.dispatch);
});

onBeforeUnmount(() => view?.destroy());
</script>

<template>
  <div ref="place"></div>
</template>
