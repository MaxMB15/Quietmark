<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (c) 2026 Max Boksem -->
<script setup lang="ts">
import { ref } from "vue";
import QuietmarkEditor from "./QuietmarkEditor.vue";

const text = ref("# Shopping\n\n- [ ] milk\n- [x] **eggs**\n");
</script>

<template>
  <QuietmarkEditor v-model="text" label="Note" />
  <button type="button" @click="text = '# Another note\n'">Another note</button>
  <h2>The Markdown</h2>
  <pre id="markdown">{{ text }}</pre>
</template>
