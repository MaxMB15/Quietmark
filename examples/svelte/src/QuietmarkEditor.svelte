<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (c) 2026 Max Boksem -->
<!-- A Quietmark editor whose `text` binds to its Markdown. -->
<script lang="ts">
  import { docOf, quietmark, schema, setMarkdown, textOf } from "@quietmark/prosemirror";
  import "@quietmark/prosemirror/style.css";
  import { baseKeymap } from "prosemirror-commands";
  import { history, redo, undo } from "prosemirror-history";
  import { keymap } from "prosemirror-keymap";
  import { EditorState } from "prosemirror-state";
  import { EditorView } from "prosemirror-view";
  import { onMount } from "svelte";

  let { text = $bindable(), label }: { text: string; label: string } = $props();
  let place: HTMLElement;
  let view: EditorView | undefined;

  onMount(() => {
    view = new EditorView(place, {
      state: EditorState.create({
        schema,
        doc: docOf(text),
        plugins: [
          // First, so Enter, Tab and Backspace reach it before any keymap.
          quietmark({ onChange: (change) => (text = change.text) }),
          history(),
          keymap({ "Mod-z": undo, "Shift-Mod-z": redo, "Mod-y": redo }),
          keymap(baseKeymap),
        ],
      }),
      attributes: () => ({ "aria-label": label }),
    });
    return () => view?.destroy();
  });

  // A text set from outside goes in. One the editor just reported is already there.
  $effect(() => {
    const next = text;
    if (view && next !== textOf(view.state.doc)) setMarkdown(next)(view.state, view.dispatch);
  });
</script>

<div bind:this={place}></div>
