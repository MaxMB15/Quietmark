---
outline: 2
---
<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (c) 2026 Max Boksem -->

# Syntax

What each piece of Markdown draws, and when its markers show. The left side
is the text an editor stores, with the caret as a blue bar. The right side
is an editor holding that text, so click into one and type.

These are the cases every platform is tested against, so iOS, Android and
React Native draw the same. [The corpus](../corpus/README.md) says how
they're written. A few turn an option off or register a directive first, as
an app does.

It reads CommonMark, with GitHub's tables, task lists, strikethrough and
footnotes, and with callouts, `$` math, HTML and
[directives](../guides/custom-rendering.md#directives-as-components).

## Inline markers

<CorpusCases file="inline" only="drawn" />

## Lists, tasks and quotes

<CorpusCases file="lists" only="drawn" />

## Tables

<CorpusCases file="tables" only="drawn" />

## Blocks

<CorpusCases file="blocks" only="drawn" />

## Directives

<CorpusCases file="directives" only="drawn" />

## Across blocks

<CorpusCases file="across" only="drawn" />
