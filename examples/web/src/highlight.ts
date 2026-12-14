// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// A small highlighter for the example's code, to show the hook. A real page
// would hand the code to the highlighter it already uses and turn its
// tokens into these.

import type { Highlight, Token } from "@quietmark/prosemirror";

const SCRIPT = new Set(["js", "javascript", "ts", "typescript", "jsx", "tsx"]);

const PATTERN =
  /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|(`(?:\\.|[^`\\])*`|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|\b(\d+(?:\.\d+)?)\b|\b(const|let|var|function|return|if|else|for|while|of|in|new|class|import|export|from|await|async|true|false|null|undefined)\b/g;

const CLASSES = ["tok-comment", "tok-string", "tok-number", "tok-keyword"] as const;

export const highlight: Highlight = (code, lang) => {
  if (!SCRIPT.has(lang.toLowerCase())) return [];
  const tokens: Token[] = [];
  for (const match of code.matchAll(PATTERN)) {
    const group = match.slice(1).findIndex((part) => part !== undefined);
    const name = CLASSES[group];
    if (name === undefined || match.index === undefined) continue;
    tokens.push({ from: match.index, to: match.index + match[0].length, class: name });
  }
  return tokens;
};
