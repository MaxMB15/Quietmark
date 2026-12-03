// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

/** A note that uses everything the editor draws. */
export const SAMPLE_NOTE = `# Quietmark

The text stays **exactly** as typed. Syntax hides while the caret is away and shows as it arrives: *emphasis*, ~~strike~~, \`inline code\`, <kbd>Cmd</kbd> <kbd>K</kbd>, <mark>marked</mark>, H<sub>2</sub>O, x<sup>2</sup> and a [link](https://example.com).

## Lists

- Bullets
  - and nested ones
1. Numbered
2. lists

- [x] Tap a box to tick it
- [ ] or to open it again

> A quote that runs long enough to wrap onto a second line.

> [!TIP]
> Callouts take their tint from their kind.

---

| Fruit | Count | Colour |
| :--- | ---: | :---: |
| Apples | 3 | red |
| Pears | 12 | green |

\`\`\`ts
const greeting = "hello";
console.log(greeting);
\`\`\`

\`\`\`mermaid
graph LR
  Draft --> Review --> Done
\`\`\`

$$
\\int_0^1 x^2 \\, dx = \\frac{1}{3}
$$

Inline math too: $e^{i\\pi} + 1 = 0$, and a footnote[^1].

![A picture that hasn't loaded](https://example.com/picture.png)

<details>
<summary>Raw HTML</summary>
Drawn as a card.
</details>

:::cloze
The app draws this block itself.
:::

[^1]: Footnotes stay as text.
`;
