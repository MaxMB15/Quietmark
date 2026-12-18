<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (c) 2026 Max Boksem -->
<!-- One corpus file's cases: each one's Markdown, and an editor holding it
     with its caret where the case puts it. The editors are made as they
     come near the screen, so a page of a hundred opens at once. -->
<script setup lang="ts">
import type { EditorView } from "prosemirror-view";
import { computed, onBeforeUnmount, onMounted, useTemplateRef } from "vue";
import { type Case, data, type Shown } from "../../cases.data.js";
import { anchorOf } from "../anchor.js";

const props = defineProps<{ file: string; only?: "drawn" | "keys" }>();

const pressesKeys = (each: Case) => each.steps.some((step) => step.kind === "keys");
const cases = computed(() => {
  const all = data.find((group) => group.id === props.file)?.cases ?? [];
  if (!props.only) return all;
  return all.filter((each) => pressesKeys(each) === (props.only === "keys"));
});

/** The text in runs around its caret, or around its selection and both its ends. */
function runs({ text, selection: { from, to } }: Shown & { kind: "text" }) {
  return { before: text.slice(0, from), selected: text.slice(from, to), after: text.slice(to) };
}

const root = useTemplateRef<HTMLElement>("root");
const views: EditorView[] = [];
let watcher: IntersectionObserver | undefined;

onMounted(() => {
  const places = [...(root.value?.querySelectorAll<HTMLElement>("[data-case]") ?? [])];
  watcher = new IntersectionObserver(
    async (entries) => {
      for (const { isIntersecting, target } of entries) {
        if (!isIntersecting) continue;
        watcher?.unobserve(target);
        const each = cases.value[Number((target as HTMLElement).dataset.case)];
        const { openCase } = await import("./editor.js");
        if (each && target.isConnected) views.push(await openCase(target as HTMLElement, each));
      }
    },
    { rootMargin: "400px" },
  );
  for (const place of places) watcher.observe(place);
});

onBeforeUnmount(() => {
  watcher?.disconnect();
  for (const view of views) view.destroy();
});
</script>

<template>
  <div ref="root" class="cases">
    <section v-for="(each, index) in cases" :key="each.name" class="case">
      <h3 :id="anchorOf(each.name)" tabindex="-1">
        {{ each.name }}
        <a class="header-anchor" :href="`#${anchorOf(each.name)}`" :aria-label="`Permalink to “${each.name}”`"></a>
      </h3>
      <div class="sides">
        <div class="stored">
          <template v-for="(step, at) in each.steps" :key="at">
            <pre v-if="step.kind === 'text'"><code>{{ runs(step).before }}<i class="caret" aria-hidden="true"></i><mark v-if="runs(step).selected">{{ runs(step).selected }}</mark><i v-if="runs(step).selected" class="caret" aria-hidden="true"></i>{{ runs(step).after }}</code></pre>
            <p v-else class="keys"><kbd v-for="(key, n) in step.keys" :key="n">{{ key }}</kbd></p>
          </template>
        </div>
        <div class="live" :data-case="index" :data-name="each.name"></div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.case h3 {
  font-size: 17px;
  margin: 28px 0 8px;
}
.sides {
  display: grid;
  grid-template-columns: 1fr 1fr;
  border: 1px solid var(--vp-c-divider);
  border-radius: 8px;
  overflow: hidden;
}
.stored,
.live {
  min-width: 0;
  padding: 12px 16px;
}
.stored {
  background: var(--vp-c-bg-soft);
  border-right: 1px solid var(--vp-c-divider);
}
.live {
  background: var(--vp-c-bg-elv);
}
.stored pre {
  margin: 0;
  overflow-x: auto;
  font: 13.5px/1.7 var(--vp-font-family-mono);
}
.stored pre code {
  padding: 0;
  background: none;
  font: inherit;
  color: inherit;
}
.stored mark {
  background: var(--vp-c-brand-soft);
  color: inherit;
}
/* The caret takes no room, so the text reads as it's stored. */
.caret {
  display: inline-block;
  width: 2px;
  height: 1.2em;
  margin: 0 -1px;
  vertical-align: text-bottom;
  background: var(--vp-c-brand-1);
}
.stored .keys {
  margin: 8px 0;
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.keys kbd {
  padding: 1px 7px;
  border: 1px solid var(--vp-c-divider);
  border-bottom-width: 2px;
  border-radius: 5px;
  background: var(--vp-c-bg-elv);
  font: 12.5px/1.6 var(--vp-font-family-mono);
}
@media (max-width: 640px) {
  .sides {
    grid-template-columns: 1fr;
  }
  .stored {
    border-right: 0;
    border-bottom: 1px solid var(--vp-c-divider);
  }
}
</style>

<style>
/* The editor takes the page's colors. */
.live .ProseMirror {
  outline: none;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  min-height: 1.7em;
}
#app .live .qm-editor {
  --qm-text: var(--vp-c-text-1);
  --qm-muted: var(--vp-c-text-2);
  --qm-primary: var(--vp-c-brand-1);
  --qm-border: var(--vp-c-divider);
  --qm-code-bg: var(--vp-c-bg-soft);
  --qm-panel: var(--vp-c-bg-soft);
  --qm-font: var(--qm-serif);
  --qm-mono: var(--vp-font-family-mono);
}
.live:focus-within {
  box-shadow: inset 0 0 0 2px var(--vp-c-brand-1);
}
/* The theme spaces out a page's paragraphs, and a note's lines are ones. */
.vp-doc .live .qm-editor p {
  margin: 0;
  line-height: 1.7;
}
.vp-doc .live .qm-editor p.qm-table {
  font-size: 14px;
}
.case-directive {
  padding: 1px 8px;
  border-radius: 999px;
  background: var(--vp-c-brand-soft);
  color: var(--vp-c-brand-2);
  font: 13px/1.6 var(--vp-font-family-base);
}
</style>
