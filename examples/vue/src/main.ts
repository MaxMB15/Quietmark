// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

import { init } from "@quietmark/core";
import wasmUrl from "@quietmark/core/quietmark_bg.wasm?url";
import { createApp } from "vue";
import App from "./App.vue";

// The core is WebAssembly, and loads once for the page, before any editor.
await init(wasmUrl);
createApp(App).mount("#app");
