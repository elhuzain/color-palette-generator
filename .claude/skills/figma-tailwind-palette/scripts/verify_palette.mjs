#!/usr/bin/env node
// Compile the project's Tailwind stylesheet with the project's own Tailwind
// and check the generated palette, without starting Next.js.
//
// Usage (run from anywhere):
//   node verify_palette.mjs <project-dir> <css-file relative to project>
//   node verify_palette.mjs . app/globals.css
//
// Reports:
//   1. every --color-* defined in the stylesheet, and whether bg-<name>
//      (and dark:bg-<name>, if a dark variant is defined) actually compiles
//   2. which tokens change in dark mode
//   3. color classes used in the project's source that no longer generate
//      any CSS (e.g. bg-zinc-50 after Tailwind's default colors were removed)
// Exit code 1 if a palette color fails to compile.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const [projectArg, cssArg] = process.argv.slice(2);
if (!projectArg || !cssArg) {
  console.error('usage: node verify_palette.mjs <project-dir> <css-file>');
  process.exit(2);
}
const project = path.resolve(projectArg);
const cssPath = path.resolve(project, cssArg);
const req = createRequire(path.join(project, 'package.json'));

let tw, oxide;
try {
  tw = await import(req.resolve('@tailwindcss/node'));
  oxide = await import(req.resolve('@tailwindcss/oxide'));
} catch {
  console.error('Could not load @tailwindcss/node / @tailwindcss/oxide from the project. ' +
    'Is this a Tailwind v4 project with dependencies installed? Fall back to `next build`.');
  process.exit(2);
}

const css = readFileSync(cssPath, 'utf8');
const compiler = await tw.compile(css, { base: path.dirname(cssPath), onDependency() {} });

// --- palette names defined in the stylesheet (any @theme block) ---
const names = new Set();
for (const block of css.matchAll(/@theme[^{]*\{([\s\S]*?)\n\}/g)) {
  for (const m of block[1].matchAll(/--color-([a-z0-9-]+)\s*:/g)) {
    if (m[1] !== '*') names.add(m[1]);
  }
}
const hasDark = /@custom-variant\s+dark\b/.test(css);
const darkOverrides = new Set(
  [...css.matchAll(/@layer base\s*\{[\s\S]*?\}\s*\}/g)]
    .flatMap((b) => [...b[0].matchAll(/--color-([a-z0-9-]+)\s*:/g)].map((m) => m[1])),
);

// --- candidates used in the source ---
// Only real source files: skip dot-folders (.claude, .agents, .next…) and docs,
// which mention class names as examples.
// (scanFiles only returns candidates a scanner hasn't seen yet, so list files
// with one scanner and extract candidates with a fresh one.)
const lister = new oxide.Scanner({ sources: [{ base: project, pattern: '**/*', negated: false }] });
lister.scan();
const files = lister.files.filter((f) => {
  const rel = path.relative(project, f);
  return !rel.split(path.sep).some((seg) => seg.startsWith('.')) && !/\.(md|mdx|txt)$/.test(rel);
});
// (pass contents: scanFiles with only a file path silently returns nothing)
const sourceCandidates = [...new Set(new oxide.Scanner({}).scanFiles(files.map((file) => ({
  content: readFileSync(file, 'utf8'), extension: path.extname(file).slice(1),
}))))];

const paletteCandidates = [...names].flatMap((n) => [`bg-${n}`, ...(hasDark ? [`dark:bg-${n}`] : [])]);
const out = compiler.build([...paletteCandidates, ...sourceCandidates]);

const esc = (s) => s.replace(/[^a-zA-Z0-9_-]/g, (c) => '\\' + c);
const generated = (c) => out.includes('.' + esc(c));

let failed = 0;
console.log(`Palette colors defined: ${names.size}`);
for (const n of names) {
  const ok = generated(`bg-${n}`) && (!hasDark || generated(`dark:bg-${n}`));
  if (!ok) { failed++; console.log(`  FAIL  bg-${n} did not compile`); }
}
if (!failed) console.log('  all compile (bg-*' + (hasDark ? ' and dark:bg-*' : '') + ')');
if (hasDark) console.log(`Tokens overridden in dark mode: ${[...darkOverrides].join(', ') || '(none)'}`);

// --- off-palette color classes in source ---
const COLOR_PREFIX = /^(bg|text|border(-[xytrblse])?|ring|ring-offset|outline|decoration|fill|stroke|from|via|to|shadow|inset-shadow|accent|caret|divide|placeholder)-(.+)$/;
const TW_DEFAULTS = /^(black|white|slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|mauve|olive|mist|taupe|foreground|background)(-|$|\/)/;
const lastPart = (c) => {
  let depth = 0, cut = 0;
  for (let i = 0; i < c.length; i++) {
    if (c[i] === '[') depth++; else if (c[i] === ']') depth--;
    else if (c[i] === ':' && depth === 0) cut = i + 1;
  }
  return c.slice(cut).replace(/^[!-]+/, '');
};
const missing = sourceCandidates.filter((c) => {
  if (c.startsWith('--')) return false; // CSS variable names, not classes
  const m = lastPart(c).match(COLOR_PREFIX);
  if (!m || m[3].startsWith('[')) return false;
  const value = m[3];
  return (TW_DEFAULTS.test(value) || /-\d{2,3}(\/|$)/.test(value)) && !generated(c);
}).sort();
if (missing.length) {
  console.log(`\nColor classes in source that no longer generate CSS (${missing.length}):`);
  for (const c of missing) console.log('  ' + c);
} else {
  console.log('\nNo off-palette color classes found in source.');
}
// Palette colors re-declared in another @theme outside the generated block
// (e.g. shadcn's `@theme inline { --color-background: var(--background) }`):
// the later declaration wins, so the Figma value silently disappears.
const ps = css.indexOf('/* figma-palette:start'), pe = css.indexOf('/* figma-palette:end */');
if (ps !== -1 && pe !== -1) {
  const inBlock = new Set([...css.slice(ps, pe).matchAll(/--color-([a-z0-9-]+)\s*:/g)].map((m) => m[1]));
  const outside = css.slice(0, ps) + css.slice(pe);
  const overrides = [];
  for (const t of outside.matchAll(/@theme[^{]*\{([\s\S]*?)\n\}/g)) {
    for (const m of t[1].matchAll(/--color-([a-z0-9-]+)\s*:\s*([^;]+);/g)) {
      if (inBlock.has(m[1])) overrides.push(`--color-${m[1]}: ${m[2]};`);
    }
  }
  if (overrides.length) {
    failed++;
    console.log(`\nFAIL  palette colors overridden by another @theme outside the block:`);
    for (const o of overrides) console.log('  ' + o);
  }
}
process.exit(failed ? 1 : 0);
