// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// VitePress's own theme in the demo's colors and fonts, with the corpus's
// cases as a component the pages can use. The version without web fonts,
// so a page downloads none.

import type { Theme } from "vitepress";
import DefaultTheme from "vitepress/theme-without-fonts";
import CorpusCases from "./CorpusCases.vue";
import "./style.css";

export default {
  extends: DefaultTheme,
  enhanceApp({ app }) {
    app.component("CorpusCases", CorpusCases);
  },
} satisfies Theme;
