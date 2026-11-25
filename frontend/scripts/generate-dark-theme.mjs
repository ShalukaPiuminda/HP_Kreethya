// Generates src/app/theme.css (the dark theme) from Tailwind's default palette.
// usage (from frontend/): node scripts/generate-dark-theme.mjs node_modules/tailwindcss/theme.css src/app/theme.css
import { readFileSync, writeFileSync } from 'node:fs';

const [, , themePath, outPath] = process.argv;
const theme = readFileSync(themePath, 'utf8');
const color = (name) => {
  const m = theme.match(new RegExp(`--color-${name}:\\s*([^;]+);`));
  if (!m) throw new Error(`missing ${name}`);
  return m[1].trim();
};

const ACCENTS = ['indigo', 'violet', 'purple', 'blue', 'sky', 'cyan', 'teal', 'emerald', 'green', 'lime', 'amber', 'yellow', 'orange', 'red', 'rose', 'pink', 'fuchsia'];
const NEUTRALS = ['slate', 'gray', 'zinc', 'neutral', 'stone'];
const esc = (cls) => cls.replace(/[:/.]/g, (c) => `\\${c}`);

// Dark neutral ramp: lightness per step, inverted (50 = page, 950 = brightest text).
const NEUTRAL_L = { 50: 17, 100: 25.5, 200: 30, 300: 42, 400: 57, 500: 67, 600: 75, 700: 83, 800: 90, 900: 94.5, 950: 97.5 };
const neutralChroma = { slate: [0.028, 264], gray: [0.02, 264], zinc: [0.008, 286], neutral: [0, 0], stone: [0.008, 56] };

const lines = [];
const out = (s = '') => lines.push(s);

out('/* GENERATED: dark theme palette. Tailwind v4 colour utilities read --color-* variables,');
out('   so remapping them under .dark re-themes every page without per-class dark: variants.');
out('   Regenerate with scripts/generate-dark-theme.mjs instead of editing by hand. */');
out('');
out('@media screen {');
// :root.dark outranks the light defaults that globals.css declares on :root.
out(':root.dark {');
out('  color-scheme: dark;');
out('  --surface: oklch(21.5% 0.03 264);');
out('  --surface-raised: oklch(25% 0.032 264);');
out('  --app-bg: oklch(17% 0.028 264);');
out('  --chart-grid: oklch(30% 0.03 264);');
out('  --chart-axis: oklch(67% 0.03 260);');
out('  --chart-cursor: oklch(50% 0.035 260);');
out('}');

// Dark palette, and the original (light) values of every variable it remaps.
const darkVars = [];
const lightVars = [];
for (const n of NEUTRALS) {
  const [c, h] = neutralChroma[n];
  for (const [step, l] of Object.entries(NEUTRAL_L)) {
    // Text steps get a touch less chroma so headings read as near-white.
    const chroma = Number(step) >= 400 ? (c * 0.6).toFixed(3) : c;
    darkVars.push(`--color-${n}-${step}: oklch(${l}% ${chroma} ${h});`);
    lightVars.push(`--color-${n}-${step}: ${color(`${n}-${step}`)};`);
  }
}
for (const a of ACCENTS) {
  const base = color(`${a}-500`);
  const remap = {
    // Pale tints (badge/alert backgrounds, soft borders) become deep tints of the hue.
    50: `color-mix(in oklab, ${base} 13%, var(--surface))`,
    100: `color-mix(in oklab, ${base} 20%, var(--surface))`,
    200: `color-mix(in oklab, ${base} 32%, var(--surface))`,
    300: `color-mix(in oklab, ${base} 48%, var(--surface))`,
    // Strong steps are mostly text on tints: lift them so they stay readable.
    600: color(`${a}-400`),
    700: color(`${a}-300`),
    800: color(`${a}-200`),
    900: color(`${a}-100`),
    950: color(`${a}-50`),
  };
  for (const [step, value] of Object.entries(remap)) {
    darkVars.push(`--color-${a}-${step}: ${value};`);
    lightVars.push(`--color-${a}-${step}: ${color(`${a}-${step}`)};`);
  }
}

// Panels that are dark by design (tooltips, hero banners, the login backdrop) were
// already written with light-on-dark classes, so they get the original palette back.
// A white surface inside one of them switches back to the dark palette.
const ISLANDS = [];
for (const n of NEUTRALS) for (const s of [800, 900, 950]) ISLANDS.push(`.bg-${n}-${s}`, `[class*="from-${n}-${s}"]`);
for (const a of ACCENTS) for (const s of [900, 950]) ISLANDS.push(`.bg-${a}-${s}`, `[class*="from-${a}-${s}"]`);

out(':root.dark, :root.dark :is(.bg-white, .bg-white\\/95, .bg-white\\/90, .bg-white\\/80) {');
for (const v of darkVars) out(`  ${v}`);
out('}');
out(`:root.dark :is(${ISLANDS.join(', ')}) {`);
for (const v of lightVars) out(`  ${v}`);
out('}');
// Printable documents (.paper) always look like paper: the light palette for the
// sheet and everything in it, including white surfaces inside it.
out(':root.dark :is(.paper, .paper *) {');
out('  color-scheme: light;');
for (const v of lightVars) out(`  ${v}`);
out('}');
out('}');
out('');
// Overrides live in the utilities layer with :where(.dark) so they carry the same
// specificity as the utility they replace: hover:/focus: utilities still win.
out('@layer utilities {');
out('@media screen {');
const ruleStart = lines.length;

// Solid fills that sit behind white text must stay deep, so restore them.
const solid = [];
for (const a of ACCENTS) {
  for (const step of [600, 700, 800, 900]) solid.push([`bg-${a}-${step}`, color(`${a}-${step}`)]);
}
const deepNeutral = { 700: 'oklch(40% 0.035 262)', 800: 'oklch(34% 0.035 262)', 900: 'oklch(29% 0.035 262)', 950: 'oklch(26% 0.035 262)' };
for (const n of NEUTRALS) for (const [step, v] of Object.entries(deepNeutral)) solid.push([`bg-${n}-${step}`, v]);

out('/* Solid fills behind white text keep their deep colour. */');
for (const [cls, value] of solid) {
  out(`.dark .${esc(cls)}, .dark .${esc(`hover:${cls}`)}:hover, .dark .${esc(`group-hover:${cls}`)}:is(:where(.group):hover *), .dark .${esc(`focus:${cls}`)}:focus, .dark .${esc(`active:${cls}`)}:active { background-color: ${value}; }`);
}
out('');

out('/* Deep gradient stops (hero banners) stay deep. */');
for (const n of NEUTRALS) {
  for (const [step, v] of Object.entries(deepNeutral)) {
    for (const pos of ['from', 'via', 'to']) out(`.dark .${esc(`${pos}-${n}-${step}`)} { --tw-gradient-${pos}: ${v}; }`);
  }
}
for (const a of ACCENTS) {
  for (const step of [600, 700, 800, 900, 950]) {
    for (const pos of ['from', 'via', 'to']) out(`.dark .${esc(`${pos}-${a}-${step}`)} { --tw-gradient-${pos}: ${color(`${a}-${step}`)}; }`);
  }
}
out('');

out('/* White surfaces become the dark card surface; text-white is left alone. */');
const whiteBg = ['bg-white', 'hover:bg-white', 'focus:bg-white', 'focus-within:bg-white'];
out(`.dark .bg-white, .dark .${esc('hover:bg-white')}:hover, .dark .${esc('focus:bg-white')}:focus, .dark .${esc('focus-within:bg-white')}:focus-within { background-color: var(--surface); }`);
for (const alpha of [50, 55, 60, 70, 75, 80, 85, 90, 95]) {
  out(`.dark .${esc(`bg-white/${alpha}`)} { background-color: color-mix(in oklab, var(--surface) ${alpha}%, transparent); }`);
}
for (const pos of ['from', 'via', 'to']) out(`.dark .${esc(`${pos}-white`)} { --tw-gradient-${pos}: var(--surface); }`);
out(`.dark .ring-white { --tw-ring-color: var(--surface); }`);
out(`.dark .border-white { border-color: var(--surface); }`);
out(`.dark .divide-white > :not(:last-child) { border-color: var(--surface); }`);
out('');

out('/* Modal backdrops: dark neutral overlays must stay dark, not wash out. */');
for (const n of NEUTRALS) {
  for (const step of [700, 800, 900, 950]) {
    out(`.dark [class*="bg-${n}-${step}/"] { background-color: rgb(2 6 23 / 0.62); }`);
  }
}
out('');

out('/* Tinted shadows read as glow on dark; soften them. */');
out('.dark .shadow-sm, .dark .shadow, .dark .shadow-md, .dark .shadow-lg, .dark .shadow-xl, .dark .shadow-2xl { --tw-shadow-color: rgb(0 0 0 / 0.45); }');
out('');

out('/* Native form controls and placeholders. */');
out('.dark input::placeholder, .dark textarea::placeholder { color: var(--color-slate-400); }');
out('.dark input[type="date"]::-webkit-calendar-picker-indicator, .dark input[type="time"]::-webkit-calendar-picker-indicator, .dark input[type="month"]::-webkit-calendar-picker-indicator { filter: invert(0.85); }');
out('.dark select option { background-color: var(--surface); color: var(--color-slate-900); }');
out('}');
out('}');
out('');

// :where() keeps the specificity of the utility being replaced. Class and attribute
// rules also skip .paper sheets, which stay light.
for (let i = ruleStart; i < lines.length; i++) {
  lines[i] = lines[i]
    .replace(/\.dark (?=[.[])/g, ':where(.dark) :not(:where(.paper, .paper *))')
    .replaceAll('.dark ', ':where(.dark) ');
}

writeFileSync(outPath, lines.join('\n'));
console.log(`wrote ${lines.length} lines to ${outPath}`);
