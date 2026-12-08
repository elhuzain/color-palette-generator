---
name: figma-tailwind-typography
description: Turn a Figma typography style guide (text presets with font, size, line height, letter spacing, case, and fluid/responsive sizes) into Tailwind CSS v4 `@utility` text classes in a Next.js project, with the fonts loaded through next/font. Invoke with a Figma frame link, e.g. /figma-tailwind-typography https://www.figma.com/design/<fileKey>/<name>?node-id=14-947
disable-model-invocation: true
argument-hint: <figma-frame-url> [extra instructions]
---

# Figma typography → Tailwind text utilities (Next.js)

The user gives a link to a Figma frame that documents text styles ("Text
Preset 1 – Funnel Sans, Bold – Font Size 42px – Line Height 105% – Letter
Spacing −2%…"). Afterwards, each style is one Tailwind class
(`class="text-preset-1"`) that sets font family, size, weight, line height,
letter spacing and case **exactly as designed**. The fonts are loaded with
`next/font`.

Choices the user made (follow them unless the invocation says otherwise):
- **Fluid sizes use `clamp()`**: when the guide says a size is fluid (e.g.
  "28–44px fluid, 42px at 1440"), the class scales smoothly with the viewport
  instead of jumping at breakpoints.
- **Fonts are set up too**, via `next/font/google` (or `next/font/local`) in
  the root layout, replacing the starter's fonts.

## 1. Parse the link and open a Figma session

From `figma.com/design/:fileKey/:name?node-id=14-947` take `fileKey` and
`nodeId` (`14-947` → `14:947`); for `/design/:fileKey/branch/:branchKey/…` use
`branchKey`. Without `node-id`, ask for a link to the typography frame.

Call `create_session` (Figma MCP) and pass its `sessionId` to later calls. If
Figma says "you don't have edit access to this file", stop and tell the user:
the connected account must be able to edit the file. They can log in with the
owning account and reconnect via `/mcp`, ask the owner for edit access, or
duplicate the file to their drafts and send the new link.

## 2. Collect the styles: two sources, both needed

Run these together:

- `get_variable_defs(fileKey, nodeId)`: the frame's text styles as exact
  numbers, e.g.
  `"text-preset-1": "Font(family: \"Funnel Sans\", style: Bold, size: 42, weight: 700, lineHeight: 1.0499999523162842, letterSpacing: -2)"`.
  Ignore colors and spacing.
- `get_screenshot(fileKey, nodeId, maxDimension: 2400)`, then download and
  split it so the small labels are readable:
  `python3 <skill-dir>/scripts/fetch_screenshot.py "<image_url>" <scratchpad>/figma`
  then open every strip it prints (with the Read tool).

The numbers are exact but **incomplete and ambiguous**. Fill in the rest from
the labels the guide prints under each sample:

- **Letter-spacing unit.** `letterSpacing: -2` doesn't say whether it is
  percent or px. Labels like "Letter Spacing: −2% (−0.84px)" settle it. Getting
  this wrong is silent and large (−2px vs −0.84px). Write the unit into the
  spec explicitly; the script rejects bare numbers.
- **Text case** ("Text Case: Uppercase / Lowercase") is not in the variable
  data at all. It's only in the labels.
- **Fluid sizes** ("Font Size: 28–44px fluid, 42px at 1440") are only in the
  labels. The range is the clamp's min and max. Keep them as given even when
  the max lies beyond the largest sample (here 44px is only reached past
  ~1590px wide). The samples define the slope; the range only caps it.
- **Responsive rows.** A row like "Text Preset 1 (Tablet)" or "(Mobile)" with
  the same font and line height, and a size given "at 768" or "at 375", is a
  *sample of the fluid style at that width*, not a separate style. Fold it
  into the base style's `fluid.samples`; don't emit `text-preset-1-tablet`.
  (If a guide has tablet/mobile variants **without** a fluid range, use them
  as samples anyway: the clamp passes through the smallest and largest, and
  the min/max are the smallest and largest sizes.)
- **Other variants** that change weight, spacing or anything else ("(Bold)",
  "(Tight)", "(Hex)") are real styles of their own: `text-preset-6-bold`,
  `text-preset-6-tight`, `text-preset-9-hex`.

If something is in the labels but not in the variables (or the frame has no
variables at all), use the label. If the two disagree, use the variable value
and mention the mismatch in the report. If neither tells you something (e.g. no
unit anywhere), ask the user rather than guess. Taking units and case from
labels is the expected way to read a style guide, not a workaround, so it
needs no Figma `send_feedback`. Send feedback only if a tool returned
something wrong.

## 3. Names

Use the Figma style name, lowercase kebab-case: `Text Preset 1` /
`text-preset-1` → `text-preset-1`; `text-preset-6(bold)` →
`text-preset-6-bold`. Keeping the designer's names lets anyone go from a Figma
layer ("uses Text Preset 3") straight to the class.

Font theme names are the family in kebab-case: `Funnel Sans` →
`--font-funnel-sans` (class `font-funnel-sans`).

## 4. Write the spec and generate the CSS

Check `package.json`: this skill targets **Tailwind v4** (`@utility`). On v3,
tell the user, and offer to write the same styles as plain CSS classes in
`@layer components` instead.

Write the spec to the scratchpad (not the project). Copy the numbers from
`get_variable_defs` as they are; the script rounds `1.0499999` to `1.05`:

```json
{
  "source": "<the Figma link>",
  "fonts": {
    "funnel-sans":    { "family": "Funnel Sans",    "generic": "sans-serif" },
    "funnel-display": { "family": "Funnel Display", "generic": "sans-serif" }
  },
  "defaultFont": "funnel-sans",
  "styles": [
    { "name": "text-preset-1", "font": "funnel-sans", "weight": 700, "size": 42,
      "lineHeight": 1.05, "letterSpacing": "-2%",
      "fluid": { "min": 28, "max": 44, "samples": [[375, 28], [768, 32], [1440, 42]] } },
    { "name": "text-preset-4", "font": "funnel-display", "weight": 600, "size": 28,
      "lineHeight": 1, "letterSpacing": "2%", "textTransform": "uppercase" }
  ]
}
```

- `defaultFont`: the family of the body-text styles (the regular-weight ~16px
  preset). It becomes `--font-sans`, so the whole page uses it by default.
  Leave it out if that's unclear.
- `generic`: `serif` / `monospace` when the family is one; otherwise `sans-serif`.
- Keep styles in the guide's order.

```bash
python3 <skill-dir>/scripts/build_type_css.py <scratchpad>/spec.json --write <project>/app/globals.css
```

The script converts sizes to rem (respects the user's browser font size),
letter spacing to em (scales with fluid sizes), builds each `clamp()`
through the smallest and largest viewport samples, and writes a block between
`/* figma-type:start */ … /* figma-type:end */`. The block goes after the
color palette block if there is one, otherwise after the Tailwind import.
Re-running replaces the block. It prints:
- `note:` lines when a middle sample (e.g. tablet) is off the fluid line by
  more than half a pixel. That's normal when the designer's sizes don't lie on
  one line; list it in the report. If one is off by more than ~2px, the guide
  probably means stepped sizes rather than a fluid scale, so ask the user
  before going on.
- `warning:` lines for font declarations elsewhere in the file (step 6).

## 5. Load the fonts with next/font

The utilities read `var(--font-<name>)`, which points to a next/font CSS
variable named **`--next-font-<name>`**. The names must differ: if both were
`--font-funnel-sans`, the theme and next/font would set the same variable on
`<html>` and override each other.

This Next.js version may differ from what you know, so read
`node_modules/next/dist/docs/app/api-reference/components/font.md` ("With
Tailwind CSS" section) first. Then, in the root layout (`app/layout.tsx`):

```tsx
import { Funnel_Sans, Funnel_Display } from "next/font/google";

const funnelSans = Funnel_Sans({ variable: "--next-font-funnel-sans", subsets: ["latin"] });
const funnelDisplay = Funnel_Display({ variable: "--next-font-funnel-display", subsets: ["latin"] });

<html className={`${funnelSans.variable} ${funnelDisplay.variable} …`}>
```

- Import names: spaces become underscores (`Funnel Sans` → `Funnel_Sans`).
- Weights: a variable font needs no `weight` option; a static one needs every
  weight the styles use (`weight: ["400", "700"]`). You don't need to look this
  up by hand: step 7's check reads Next's Google font list and says, per family,
  whether it's variable or which weights to list, and whether it exists.
- Not on Google Fonts → ask the user for the font files and use `next/font/local`.
- Remove fonts the starter loaded that nothing uses any more (Geist, unless
  the guide uses it), together with their variables on `<html>`.

## 6. Remove conflicting font setup (required)

Resolve each `warning:` the script printed. A later `--font-sans` overrides
`defaultFont`, and a `font-family` on `body` overrides it for the whole page.
In the create-next-app starter that means:
- `@theme inline { --font-sans: var(--font-geist-sans); --font-mono: … }`:
  remove these lines. Keep `--font-mono` only if the guide uses a mono font;
  without it, `font-mono` still works with Tailwind's default monospace stack.
  Remove the `@theme inline` block if it ends up empty.
- `body { font-family: Arial, Helvetica, sans-serif; }`: remove the line
  (Tailwind's base styles already apply `--font-sans`).

**shadcn/ui** (`npx shadcn init`, before or after this skill) adds its own
`@theme inline { --font-sans: var(--font-sans); --font-heading: … }` at the
end of the stylesheet. That line refers to itself: browsers treat it as invalid
and the page falls back to the default font. It also overrides the generated
`--font-sans`, because it comes later. Delete that `--font-sans` line; keep
`--font-heading: var(--font-sans)`, which then follows the generated default.
shadcn also expects next/font to set `--font-sans` itself, so don't "fix" the
layout by renaming `--next-font-*` to `--font-sans`; that reintroduces the
clash explained in step 5.

Leave colors and everything else alone.

## 7. Check it

```bash
node <skill-dir>/scripts/verify_type.mjs <project> app/globals.css
```

It compiles the stylesheet with the project's own Tailwind and checks that
every utility compiles (also with `md:`), that the font variables are emitted,
that the root layout sets the `--next-font-*` variables, whether each family
is a variable font (or which weights next/font needs), and that no
conflicting font declarations remain from step 6. Fix every FAIL and run it
again. If it can't load Tailwind, run `npx next build`.

## 8. Report

Keep it short:
- Where the styles were written; a table with one row per class: font, weight,
  size (the clamp range for fluid ones, e.g. "28→44px fluid"), line height,
  letter spacing, case.
- Which fonts were loaded and what was removed (Geist, Arial…).
- Rows folded into fluid styles (Tablet/Mobile), and any `note:` about a
  sample that's off the fluid line.
- Anything you had to decide (a unit, a mismatch between labels and variables).
- How to use it: `<h1 className="text-preset-1">`. Color is separate
  (`text-preset-1 text-text`), and it works with variants (`md:text-preset-2`).
