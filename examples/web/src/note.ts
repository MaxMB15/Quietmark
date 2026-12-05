// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// The note the bench and the hold check open: 100 KB of everyday Markdown
// with 200 directives in all three forms spread through it.

export const SIZE = 100 * 1024;
export const DIRECTIVES = 200;

// One section of a note, as the core's own bench writes it.
const SECTION = `## Week notes

Planning went well. We agreed on the **next steps** and wrote them down in
the [tracker][t], with a few open questions for later.[^q]

- [ ] Write the summary
- [x] Send the invites
- [ ] Book a room for *Thursday*
  - with a screen

1. Read the draft
2. Leave comments

> A quote someone said in the meeting,
> over two lines.

\`\`\`rust
fn main() {
    println!("hello");
}
\`\`\`

| Name | Role |
| --- | --- |
| Ana | Lead |
| Ben | Design |

Some \`inline code\`, a link to <https://example.com>, and ~~old~~ text.

[t]: https://example.com/tracker
[^q]: Open questions go here.

`;

// The directives, a form each in turn. A figure's picture is named by
// `picture`, so a page that draws figures can point them at a picture it has.
const directive = (index: number, picture: (index: number) => string): string => {
  switch (index % 3) {
    case 0:
      return `:::box[Box ${index}]{tone=info}\nA line inside the box.\nAnother line inside it.\n:::\n\n`;
    case 1:
      return `::figure[Figure ${index}]{src=${picture(index)}}\n\n`;
    default:
      return `A sentence holds :chip[chip ${index}]{tone=warn} in its middle.\n\n`;
  }
};

/** The note: sections, with the directives spread evenly between them. */
export function note(picture = (index: number) => `picture-${index}.png`): string {
  const directives = Array.from({ length: DIRECTIVES }, (_, index) => directive(index, picture));
  const rest = SIZE - directives.join("").length;
  const sections = Math.max(1, Math.round(rest / SECTION.length));
  let text = "";
  for (let section = 0; section < sections; section++) {
    text += SECTION;
    const from = Math.floor((section * DIRECTIVES) / sections);
    const to = Math.floor(((section + 1) * DIRECTIVES) / sections);
    text += directives.slice(from, to).join("");
  }
  return text;
}
