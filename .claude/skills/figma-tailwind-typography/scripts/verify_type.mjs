#!/usr/bin/env node
// Compile the project's Tailwind stylesheet with the project's own Tailwind
// and check the generated text styles, without starting Next.js.
//
// Usage: node verify_type.mjs <project-dir> <css-file relative to project>
//
// Checks that every @utility in the figma-type block compiles (also with a
// responsive variant), that the --font-* variables it uses are emitted, and
// that the next/font variables those point to are set in app/layout.
// Exit code 1 on any failure.
import { createRequire } from 'node:module';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';

const [projectArg, cssArg] = process.argv.slice(2);
if (!projectArg || !cssArg) {
  console.error('usage: node verify_type.mjs <project-dir> <css-file>');
  process.exit(2);
}
const project = path.resolve(projectArg);
const cssPath = path.resolve(project, cssArg);
const req = createRequire(path.join(project, 'package.json'));
let tw;
try {
  tw = await import(req.resolve('@tailwindcss/node'));
} catch {
  console.error('Could not load @tailwindcss/node from the project; fall back to `next build`.');
  process.exit(2);
}

const css = readFileSync(cssPath, 'utf8');
const s = css.indexOf('/* figma-type:start');
const e = css.indexOf('/* figma-type:end */');
if (s === -1 || e === -1) {
  console.error('No figma-type block found in ' + cssArg);
  process.exit(1);
}
const block = css.slice(s, e);
const utilities = [...block.matchAll(/@utility\s+([a-z0-9-]+)\s*\{/g)].map((m) => m[1]);
const compiler = await tw.compile(css, { base: path.dirname(cssPath), onDependency() {} });
const out = compiler.build(utilities.flatMap((u) => [u, `md:${u}`]));

let failed = 0;
const esc = (c) => c.replace(/[^a-zA-Z0-9_-]/g, (ch) => '\\' + ch);
for (const u of utilities) {
  if (!out.includes('.' + esc(u) + ' {') || !out.includes('.' + esc(`md:${u}`))) {
    failed++;
    console.log(`  FAIL  ${u} did not compile`);
  }
}
console.log(`Text utilities: ${utilities.length}${failed ? '' : ' — all compile (also with md:)'}`);

// font variables used by the utilities must be emitted by the theme
const fontVars = [...new Set([...block.matchAll(/font-family:\s*var\((--font-[a-z0-9-]+)\)/g)].map((m) => m[1]))];
for (const v of fontVars) {
  const emitted = new RegExp(`${v}:\\s*([^;]+);`).exec(out);
  if (!emitted) { failed++; console.log(`  FAIL  ${v} is used but not emitted`); continue; }
  console.log(`  ${v}: ${emitted[1]}`);
}

// next/font variables they point to should be defined in the root layout
const nextVars = [...new Set([...block.matchAll(/var\((--next-font-[a-z0-9-]+)\)/g)].map((m) => m[1]))];
const layout = ['app/layout.tsx', 'app/layout.jsx', 'src/app/layout.tsx', 'src/app/layout.jsx']
  .map((f) => path.join(project, f)).find(existsSync);
if (nextVars.length) {
  const src = layout ? readFileSync(layout, 'utf8') : '';
  for (const v of nextVars) {
    if (src.includes(`'${v}'`) || src.includes(`"${v}"`)) continue;
    failed++;
    console.log(`  FAIL  ${v} is not set by next/font in ${layout ? path.relative(project, layout) : 'app/layout'}`);
  }
  if (!failed) console.log(`next/font variables set in ${path.relative(project, layout)}: ${nextVars.join(', ')}`);
}

// Google font availability and weights: each theme font line carries its
// family as a comment (/* Funnel Sans */). Variable fonts need no weight list
// if the used weights are inside the wght axis; static fonts must list them.
let fontData = null;
try {
  fontData = JSON.parse(readFileSync(req.resolve('next/dist/compiled/@next/font/dist/google/font-data.json'), 'utf8'));
} catch { /* older/newer Next layout: skip this check */ }
if (fontData) {
  for (const m of block.matchAll(/--font-([a-z0-9-]+):\s*var\(--next-font-[a-z0-9-]+\)[^;]*;\s*\/\*\s*(.+?)\s*\*\//g)) {
    const [, name, family] = m;
    const used = [...new Set([...block.matchAll(new RegExp(
      `font-family: var\\(--font-${name}\\);[^}]*?font-weight: (\\d+);`, 'g'))].map((x) => x[1]))].sort();
    const info = fontData[family];
    if (!info) {
      console.log(`  NOTE  "${family}" is not on Google Fonts (next/font/google): use next/font/local`);
      continue;
    }
    const axis = (info.axes || []).find((a) => a.tag === 'wght');
    if (info.weights.includes('variable') && axis) {
      const out = used.filter((w) => +w < axis.min || +w > axis.max);
      console.log(`  ${family}: variable font (wght ${axis.min}–${axis.max}), no weight option needed` +
        (out.length ? `; FAIL weights ${out.join(', ')} are outside the axis` : ''));
      if (out.length) failed++;
    } else {
      const missing = used.filter((w) => !info.weights.includes(w));
      console.log(`  ${family}: static font, needs weight: [${used.map((w) => `"${w}"`).join(', ')}] in next/font` +
        (missing.length ? `; FAIL ${missing.join(', ')} not available` : ''));
      if (missing.length) failed++;
    }
  }
}

// Font setup outside the block that breaks the generated fonts:
//  - a later re-declaration of a font this block defines (e.g. shadcn's
//    `@theme inline { --font-sans: … }`): the later @theme wins;
//  - a font variable that refers to itself (`--font-sans: var(--font-sans)`):
//    the browser treats it as invalid and falls back to its default font;
//  - `font-family` set directly on html/body, overriding --font-sans.
const outside = css.slice(0, s) + css.slice(e);
const defined = new Set([...block.matchAll(/(--font-[a-z0-9-]+)\s*:/g)].map((m) => m[1]));
const problems = [];
for (const m of outside.matchAll(/(--font-[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
  const [decl, name, value] = m;
  if (value.includes(`var(${name})`)) problems.push(`${decl.trim()}   <- refers to itself`);
  else if (defined.has(name)) problems.push(`${decl.trim()}   <- overrides the generated ${name}`);
}
for (const m of outside.matchAll(/(?:^|\n)\s*(html|body|:root)\s*\{([^}]*)\}/g)) {
  const ff = /font-family\s*:[^;]+;/.exec(m[2]);
  if (ff) problems.push(`${m[1]} { ${ff[0]} }   <- overrides --font-sans`);
}
if (problems.length) {
  failed++;
  console.log('  FAIL  font setup outside the block breaks the fonts (SKILL.md step 6):');
  for (const p of problems) console.log('        ' + p);
} else {
  console.log('No conflicting font declarations outside the block.');
}
process.exit(failed ? 1 : 0);
