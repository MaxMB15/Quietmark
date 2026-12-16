<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (c) 2026 Max Boksem -->
<script lang="ts">
  import QuietmarkEditor from "./QuietmarkEditor.svelte";

  let text = $state("# Shopping\n\n- [ ] milk\n- [x] **eggs**\n");
</script>

<QuietmarkEditor bind:text label="Note" />
<button type="button" onclick={() => (text = "# Another note\n")}>Another note</button>
<h2>The Markdown</h2>
<pre id="markdown">{text}</pre>
