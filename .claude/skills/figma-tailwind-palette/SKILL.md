---
name: figma-tailwind-palette
description: Turn a Figma frame that documents a color palette (primitives like neutral-50…950, alpha colors, and semantic theme tokens with Light/Dark values) into the Tailwind CSS color theme of a Next.js project — `@theme` variables in the global stylesheet, dark-mode overrides, and a compile check. Invoke with a Figma frame link, e.g. /figma-tailwind-palette https://www.figma.com/design/<fileKey>/<name>?node-id=14-250
disable-model-invocation: true
argument-hint: <figma-frame-url> [extra instructions]
---

# Figma palette → Tailwind theme (Next.js)

The user gives a link to a Figma frame that documents colors (a style-guide
page). The goal is that, afterwards, every color in that frame is a Tailwind
utility in their Next.js app (`bg-neutral-900`, `text-text-muted`,
`border-border`, `dark:…`) with **exact** values and the **same names** as in
Figma, so code generated from the Figma designs later lines up with the theme.

Defaults the user chose (follow them unless the invocation says otherwise):
- **Replace Tailwind's default colors** (`--color-*: initial;`), keeping only
  `black` and `white`. Mixing Figma's `neutral-500` with Tailwind's
  `neutral-300` produces a scale nobody designed.
- **Dark mode by class**: dark values apply under `.dark` on `<html>`, and the
  `dark:` variant is wired to that class (so a theme toggle can be built).
- Theme tokens **reference primitives** (`--color-background: var(--color-neutral-50)`)
  rather than copying hex values, so the link the designer made survives.

## 1. Parse the link and open a Figma session

From `figma.com/design/:fileKey/:name?node-id=14-250` take `fileKey` and
`nodeId` (`14-250` → `14:250`). For `/design/:fileKey/branch/:branchKey/…`
use `branchKey`. A link without `node-id` is not enough — ask for a link to
the palette frame itself.

Call `create_session` (Figma MCP) with the fileKey and a short description,
and pass the returned `sessionId` to every later Figma call.

**If Figma answers "you don't have edit access to this file"** (on
`create_session` or any read), stop and tell the user. The Figma MCP needs the
connected account to be able to edit the file. Options: log in with the
account that owns it and reconnect via `/mcp`, have the owner grant edit
access, or duplicate the file to their own drafts and send the new link.
Don't fall back to reading hex values off a screenshot — pixel colors are
approximate and the whole point is exact values.

## 2. Collect the colors

Run these together:

- `get_variable_defs(fileKey, nodeId)` — the Figma variables used in the
  frame, e.g. `"var(--neutral-50)": "#f7f8f6"`,
  `"var(--color-text)": "#1b1f24"`. Keep only colors (hex values); ignore
  fonts, spacing, etc. **Caveat:** values come from the one mode the frame
  is displayed in (usually Light). Other modes are not in this response.
- `get_screenshot(fileKey, nodeId, maxDimension: 2400)` — to see how the
  page is organized: section titles (e.g. "Theme tokens", "Primitives:
  neutral", "Transparent"), whether tokens have per-mode columns (Light /
  Dark), and the text labels next to each swatch. Tall frames are unreadable
  as one image; download and split it, then read the strips:
  `python3 <skill-dir>/scripts/fetch_screenshot.py "<image_url>" <scratchpad>/figma`

Sort the colors into two groups:
- **Primitives** — raw palette steps: hue + number (`neutral-50`,
  `violet-600`) and alpha colors (`neutral-alpha-10`, `white-alpha-15`).
- **Theme tokens** — role names (`background`, `surface`, `text-muted`,
  `border`, `focus`, `shadow-md`, …). Section titles in the screenshot are
  the best signal; Figma often prefixes tokens with `--color-`.

If the frame has no theme tokens (only swatches), that's fine — emit
primitives only. If it has no Figma variables at all (plain fills with text
labels), take names and values from the text labels (step 3) instead.

## 3. Get the other modes (only if the frame shows mode columns)

`get_variable_defs` gives only the displayed mode, so the dark values come
from the frame's **text labels**. Style guides usually print, next to each
swatch, the primitive it uses and its value (`Neutral 950` / `#17191C`,
`Black alpha 45` / `RGBA 0 0 0 / 0.451`). Those labels are the source to use:
they name the primitive exactly. (Reading the *pixel color* of a swatch is
not OK. Reading printed text is.)

**Usually the screenshot strips are enough.** Read each token row: token
name, then the Light column's label, then the Dark column's. Tell modes apart
by **column order and header** (Light/Dark), not by comparing with
`get_variable_defs`: some tokens are identical in both modes. Then check:
every primitive a label names must exist in `get_variable_defs`' primitives
(the dark-mode primitives are normally on the same page), and the printed hex
must equal that primitive's value. If all rows check out, you're done; skip
the rest of this step.

**Fall back to `get_design_context`** only when labels are unreadable, a
named primitive or hex doesn't cross-check, or the frame has no labels:
1. If you can, load the Figma MCP's guidance first: read the resource
   `skill://figma/figma-design-to-code/SKILL.md` (server "claude.ai Figma")
   and pass `skillNames: "resource:figma-design-to-code"`. If you have no tool
   to read MCP resources, go ahead without it (and without `skillNames`).
   You're reading data, not implementing a screen.
2. Find the tokens section's node id. The first lines of `get_metadata`
   usually contain it (e.g. a frame named "Theme tokens").
3. Call `get_design_context` on that node with `excludeScreenshot: true`. The
   output is large and usually saved to a file. Extract from it with a short
   script instead of reading it all:
   - The `<p>` texts, in document order, give rows of: token name,
     `var(--color-…)`, then the Light label pair, then the Dark label pair.
     These are exact.
   - Swatch fills like `bg-[var(--color-surface,#212429)]` also carry
     per-mode values, but they are **lossy**: alpha comes back rounded
     (`rgba(27,31,36,0.1)` for 0.102) and white comes back as the keyword
     `white`. Use them only to sanity-check, never as the value.
   If you had to work around Figma's output like this, the Figma MCP asks for
   a short `send_feedback` call.

Linking a token value to a primitive: use the primitive named in the label.
Without a label, match by exact hex (including alpha). If two primitives share
a value, prefer the family the token's other mode uses; if still ambiguous,
use the literal color. Every token with a dark column must end up with a dark
value. If one can't be found, say so in the report.

## 4. Names

Use the Figma names, normalized to lowercase kebab-case, without the
`color-` prefix (Tailwind adds the `--color-` namespace itself):

| Figma | Tailwind variable | Class example |
|---|---|---|
| `--neutral-50`, `Neutral 50`, `neutral/50` | `--color-neutral-50` | `bg-neutral-50` |
| `--neutral-alpha-10`, `Neutral alpha 10` | `--color-neutral-alpha-10` | `bg-neutral-alpha-10` |
| `--color-text-muted` | `--color-text-muted` | `text-text-muted` |
| `--color-border` | `--color-border` | `border-border` |

Classes like `text-text` and `border-border` look odd but are correct; renaming
them would break the match with Figma's `var(--color-text)` references.

Colors: keep exact values. Use `#rrggbb`, and `#rrggbbaa` for transparent
colors (Figma's `RGBA 27 31 36 / 0.15` = `#1b1f2426`). Don't round alpha to
Tailwind's `/15` modifiers — the designer picked these values.

## 5. Write the theme

Find the Tailwind entry stylesheet: the file containing `@import "tailwindcss";`
(usually `app/globals.css` or `src/app/globals.css`). Check `package.json`:
- **Tailwind v4** (`tailwindcss` ^4): continue below.
- **Tailwind v3**: read `references/tailwind-v3.md` instead of this step.
- **No Tailwind**: this Next.js version installs it as `tailwindcss` +
  `@tailwindcss/turbopack` with a `turbopack.rules` entry in `next.config`.
  Read `node_modules/next/dist/docs/app/getting-started/css.md` and ask the
  user before installing anything.

Write the spec to the scratchpad (not the project), then run the generator:

```json
{
  "source": "<the Figma link>",
  "replaceDefaults": true,
  "darkSelector": ".dark",
  "primitives": { "neutral-0": "#ffffff", "neutral-50": "#f7f8f6", "neutral-alpha-15": "#1b1f2426" },
  "tokens": {
    "background": { "light": "neutral-50", "dark": "neutral-950" },
    "on-swatch-light": { "light": "neutral-0", "dark": "neutral-0" }
  }
}
```

```bash
python3 <skill-dir>/scripts/build_palette_css.py <scratchpad>/spec.json --write <project>/app/globals.css
```

The script validates names and colors, turns primitive names into
`var(--color-…)` references, and puts the block between
`/* figma-palette:start */ … /* figma-palette:end */` right after the Tailwind
import. Running it again replaces that block, so updating from Figma later is
safe. Order primitives as they appear in the frame (by family, light → dark).
It also prints a warning for every `--color-*` declared elsewhere in the file.
Those are the conflicts step 6 has to resolve.

## 6. Remove conflicting color setup (required)

This step is not optional cleanup. A `--color-*` declared after the block,
such as the starter's `@theme inline { --color-background: … }`, overrides the
Figma token, and the theme looks wrong although it compiles. Resolve every
warning the script printed. The create-next-app starter, for example, has:
- `:root { --background; --foreground }` and an `@media (prefers-color-scheme: dark)`
  block that changes them → remove (dark mode is now class-based).
- `@theme inline { --color-background: var(--background); --color-foreground: … }`
  → remove the color lines (a later `@theme` wins and would undo the Figma
  `background` token); **keep** non-color lines like `--font-sans`.
- `body { background: var(--background); color: var(--foreground) }` → point it
  at the new tokens (e.g. `var(--color-background)` / `var(--color-text)`) if
  the palette defines them.

Remove only color setup; leave fonts, spacing and other styles alone.

## 7. Check it

```bash
node <skill-dir>/scripts/verify_palette.mjs <project> app/globals.css
```

It compiles the stylesheet with the project's own Tailwind (no dev server)
and reports whether every palette color produces `bg-*` / `dark:bg-*`, which
tokens change in dark mode, and which **color classes used in the source no
longer exist** (e.g. `bg-zinc-50` after the defaults were removed). If it
can't load Tailwind, run `npx next build` instead.

Don't rewrite components to fix those classes — this skill sets up the
palette, and picking replacements is a design decision. List them in the
report and offer to map them.

## 8. Report

Keep it short:
- Where the theme was written, and counts: N primitives, N tokens, and how many
  tokens change in dark mode (name the ones that are the same in both modes).
- A table of the theme tokens: name, light value, dark value (primitive names).
- What you removed or changed outside the block.
- Off-palette classes found in the source, if any.
- How to use it: classes like `bg-background text-text border-border`, and
  that dark mode turns on when `.dark` is on `<html>`. A toggle that sets that
  class from a script before hydration needs `suppressHydrationWarning` on
  `<html>`; offer to build one, don't build it unasked.
- Anything you had to guess (e.g. a token whose primitive couldn't be identified).
