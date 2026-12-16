# Security

## Reporting a problem

Report it privately through GitHub: open the
[Security tab](https://github.com/MaxMB15/Quietmark/security), choose
"Report a vulnerability" and describe what an attacker can do, with the
Markdown that does it. Please don't open a public issue for it.

Quietmark has one maintainer, so an answer can take a few days. A fix goes
out as a new version, with an advisory that credits you unless you'd
rather it didn't.

## Versions

Fixes go into the latest release. Older versions, and the packages under
the names used up to 0.2.0, get none.

## What the editors do with a note

A note may come from someone else, so the editors treat its text as
untrusted:

- HTML in a note never reaches the page as markup. A paired tag such as
  `<kbd>` only styles its text, and an HTML block shows its source.
- A link opens by itself only for `http:`, `https:` and `mailto:`
  addresses.
- A picture loads from `http:`, `https:`, `data:image/` and `blob:`
  addresses and from relative paths on the web. On iOS and Android it
  loads from `https:`, and from a file only when the app allows it.

A way around any of these is a security problem, and so is a note that
runs a script, reads a file the app didn't allow, or crashes or hangs an
editor.

## What's left to your app

- **Your own drawings.** What `renderBlock`, `renderFormula`, a directive
  or a native card draws is up to your code, and it gets text someone else
  may have typed. Use `textContent` rather than `innerHTML`, and make the
  output of a Markdown or diagram renderer safe first.
- **Your own links.** With `onLinkClick` or `onLinkPress`, your app gets
  every address, `javascript:` ones too. Check it before you open it.
- **Pictures from elsewhere.** Loading one tells its server that the note
  was opened. Draw pictures yourself, or limit `img-src` in your page's
  content security policy, if that matters.
