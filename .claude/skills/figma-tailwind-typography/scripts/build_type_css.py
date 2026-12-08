#!/usr/bin/env python3
"""Turn a typography spec (JSON) into Tailwind v4 font theme variables and
@utility text styles, and optionally write them into a stylesheet between
marker comments.

Usage:
  python3 build_type_css.py spec.json                       # print the block
  python3 build_type_css.py spec.json --write <project>/app/globals.css

Spec format (see SKILL.md for how to build it from Figma):
{
  "source": "<figma link>",
  "fonts": {                                  # theme name -> family
    "funnel-sans":    { "family": "Funnel Sans",    "generic": "sans-serif" },
    "funnel-display": { "family": "Funnel Display", "generic": "sans-serif" }
  },
  "defaultFont": "funnel-sans",               # becomes --font-sans (page default); optional
  "styles": [
    { "name": "text-preset-1", "font": "funnel-sans", "weight": 700,
      "size": 42, "lineHeight": 1.05, "letterSpacing": "-2%",
      "fluid": { "min": 28, "max": 44, "samples": [[375, 28], [768, 32], [1440, 42]] } },
    { "name": "text-preset-4", "font": "funnel-display", "weight": 600,
      "size": 28, "lineHeight": 1, "letterSpacing": "2%", "textTransform": "uppercase" }
  ]
}

- size / fluid values are px. Sizes are emitted in rem (16px base) so they
  respect the user's browser font size.
- lineHeight: a multiplier (1.05), "105%", or "24px" (converted to a multiplier).
- letterSpacing: "-2%" or "-0.84px" (both emitted as em, so it scales with the
  size), or 0. A bare number is rejected because Figma's unit is ambiguous.
- fluid: font-size = clamp(min, a + b·vw, max). The line runs through the
  samples at the smallest and largest viewport; other samples are checked and
  their deviation printed.
- Fonts are expected as next/font CSS variables named --next-font-<theme name>.
"""
import json
import re
import sys
from pathlib import Path

START = "/* figma-type:start"
END = "/* figma-type:end */"
NAME_RE = re.compile(r"^[a-z][a-z0-9]*(-[a-z0-9]+)*$")
WEIGHTS = {"thin": 100, "hairline": 100, "extralight": 200, "ultralight": 200, "light": 300,
           "regular": 400, "normal": 400, "book": 400, "medium": 500, "semibold": 600,
           "demibold": 600, "bold": 700, "extrabold": 800, "ultrabold": 800,
           "black": 900, "heavy": 900}


def die(msg):
    print(f"error: {msg}", file=sys.stderr)
    sys.exit(1)


def num(x, digits=4):
    s = f"{round(x, digits):.{digits}f}".rstrip("0").rstrip(".")
    return "0" if s in ("-0", "") else s


def rem(px):
    return f"{num(px / 16)}rem" if px else "0"


def weight(style):
    w = style.get("weight")
    if isinstance(w, (int, float)):
        return int(w)
    key = re.sub(r"[\s_-]", "", str(w or "")).lower().replace("italic", "")
    if key in WEIGHTS:
        return WEIGHTS[key]
    if w is None:
        die(f"{style['name']}: weight is missing (e.g. 700 or 'Bold')")
    die(f"{style['name']}: unknown weight '{w}'")


def line_height(v, size, where):
    if isinstance(v, (int, float)):
        return num(v) if v < 4 else num(v / size)      # 24 -> px, 1.5 -> multiplier
    v = str(v).strip()
    if v.endswith("%"):
        return num(float(v[:-1]) / 100)
    if v.endswith("px"):
        return num(float(v[:-2]) / size)
    if v.lower() in ("auto", "normal"):
        return "normal"
    die(f"{where}: lineHeight '{v}' — use 1.05, '105%' or '24px'")


def letter_spacing(v, size, where):
    if v in (0, "0", None):
        return "0"
    if isinstance(v, (int, float)):
        die(f"{where}: letterSpacing {v} has no unit — Figma reports % or px; "
            f"check the style guide's labels and write e.g. '{v}%' or '{v}px'")
    v = str(v).strip()
    if v.endswith("%"):
        return f"{num(float(v[:-1]) / 100)}em"
    if v.endswith("px"):
        return f"{num(float(v[:-2]) / size)}em"
    if v.endswith("em"):
        return v
    die(f"{where}: letterSpacing '{v}' — use '-2%' or '-0.84px'")


def fluid_size(style):
    f = style["fluid"]
    samples = sorted(tuple(s) for s in f.get("samples", []))
    if len(samples) < 2:
        die(f"{style['name']}: fluid needs samples at two or more viewport widths")
    (v1, s1), (v2, s2) = samples[0], samples[-1]
    slope = (s2 - s1) / (v2 - v1)
    intercept = s1 - slope * v1
    lo, hi = f.get("min", min(s1, s2)), f.get("max", max(s1, s2))
    notes = []
    for v, s in samples[1:-1]:
        got = min(hi, max(lo, intercept + slope * v))
        if abs(got - s) >= 0.5:
            notes.append(f"{style['name']}: at {v}px the fluid size is {got:.1f}px, "
                         f"the guide shows {s}px")
    preferred = f"{rem(intercept)} + {num(slope * 100)}vw" if intercept >= 0 \
        else f"{num(slope * 100)}vw - {rem(-intercept)}"
    return f"clamp({rem(lo)}, {preferred}, {rem(hi)})", notes


def build(spec):
    fonts = spec.get("fonts", {})
    styles = spec.get("styles", [])
    if not styles:
        die("spec has no styles")
    for n in fonts:
        if not NAME_RE.match(n):
            die(f"font name '{n}' must be kebab-case")
    default = spec.get("defaultFont")
    if default and default not in fonts:
        die(f"defaultFont '{default}' is not in fonts")

    notes, seen, body = [], set(), []
    for st in styles:
        name = st.get("name", "")
        if not NAME_RE.match(name):
            die(f"style name '{name}' must be kebab-case (e.g. text-preset-6-bold)")
        if name in seen:
            die(f"duplicate style '{name}'")
        seen.add(name)
        if st.get("font") not in fonts:
            die(f"{name}: font '{st.get('font')}' is not in fonts")
        size = float(st["size"])
        decl = [f"font-family: var(--font-{st['font']});"]
        if st.get("fluid"):
            fs, n = fluid_size(st)
            notes += n
        else:
            fs = rem(size)
        decl.append(f"font-size: {fs};")
        decl.append(f"font-weight: {weight(st)};")
        decl.append(f"line-height: {line_height(st.get('lineHeight', 'normal'), size, name)};")
        decl.append(f"letter-spacing: {letter_spacing(st.get('letterSpacing', 0), size, name)};")
        tt = (st.get("textTransform") or "").lower()
        if tt in ("upper", "uppercase"):
            decl.append("text-transform: uppercase;")
        elif tt in ("lower", "lowercase"):
            decl.append("text-transform: lowercase;")
        elif tt in ("title", "capitalize"):
            decl.append("text-transform: capitalize;")
        if str(st.get("style", "")).lower() == "italic" or "italic" in str(st.get("weight", "")).lower():
            decl.append("font-style: italic;")
        if st.get("textDecoration") in ("underline", "line-through"):
            decl.append(f"text-decoration-line: {st['textDecoration']};")
        body.append((name, decl))

    out = [f"{START} — generated by /figma-tailwind-typography from {spec.get('source', 'Figma')}",
           "   Re-run the skill to update; hand edits inside this block are overwritten. */"]
    if fonts:
        out.append("@theme {")
        for n, f in fonts.items():
            generic = f.get("generic", "sans-serif")
            out.append(f"  --font-{n}: var(--next-font-{n}), {generic};  /* {f['family']} */")
        if default:
            out.append(f"  --font-sans: var(--font-{default});")
        out.append("}")
    for name, decl in body:
        out.append("")
        out.append(f"@utility {name} {{")
        out.extend(f"  {d}" for d in decl)
        out.append("}")
    out.append(END)
    return "\n".join(out) + "\n", notes


def write(css_path, block):
    p = Path(css_path)
    text = p.read_text()
    s, e = text.find(START), text.find(END)
    if s != -1 and e != -1:
        text = text[:s] + block + "\n" + text[e + len(END):].lstrip("\n")
        action = "replaced existing"
    else:
        # after the palette block if there is one, else after the Tailwind import
        pe = text.find("/* figma-palette:end */")
        if pe != -1:
            at = pe + len("/* figma-palette:end */\n")
        else:
            m = re.search(r'@import\s+["\']tailwindcss["\'][^;]*;\n?', text)
            if not m:
                die(f"{css_path} has no `@import \"tailwindcss\";`")
            at = m.end()
        text = text[:at] + "\n" + block + "\n" + text[at:].lstrip("\n")
        action = "inserted new"
    p.write_text(text)
    print(f"{action} figma-type block in {css_path}", file=sys.stderr)

    s, e = text.find(START), text.find(END) + len(END)
    outside = text[:s] + "\n" * text[s:e].count("\n") + text[e:]
    hits = [(i + 1, line.strip()) for i, line in enumerate(outside.splitlines())
            if re.search(r"--font-[a-z0-9-]+\s*:|^\s*font-family\s*:", line)]
    if hits:
        print(f"warning: {len(hits)} font declaration(s) outside the block may override "
              f"the new fonts — resolve them (SKILL.md step 6):", file=sys.stderr)
        for n, line in hits:
            print(f"  {css_path}:{n}: {line}", file=sys.stderr)


def main():
    args = sys.argv[1:]
    if not args:
        print(__doc__)
        sys.exit(1)
    spec = json.loads(Path(args[0]).read_text())
    block, notes = build(spec)
    for n in notes:
        print(f"note: {n}", file=sys.stderr)
    if "--write" in args:
        write(args[args.index("--write") + 1], block)
    else:
        sys.stdout.write(block)


if __name__ == "__main__":
    main()
