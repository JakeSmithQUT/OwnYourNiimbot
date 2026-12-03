// Writes THIRD_PARTY_LICENSES.txt with the licence of every package that is
// bundled into the app: the renderer libraries, the fonts and the MCP SDK.
// The app shows this file in Settings, About.

import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOTS = [
  'react', 'react-dom', 'fabric', 'bwip-js', 'lucide-react', 'papaparse', 'read-excel-file',
  '@modelcontextprotocol/sdk', 'zod', 'electron-updater', 'pdfjs-dist',
  ...readdirSync('node_modules/@fontsource').map((f) => `@fontsource/${f}`),
];

const seen = new Map();

function visit(name) {
  if (seen.has(name)) return;
  const dir = join('node_modules', name);
  const pkgFile = join(dir, 'package.json');
  if (!existsSync(pkgFile)) return;
  const pkg = JSON.parse(readFileSync(pkgFile, 'utf8'));
  const file = readdirSync(dir).find((f) => /^(licen[cs]e|copying)(\.(md|txt))?$/i.test(f));
  seen.set(name, {
    name,
    version: pkg.version,
    license: typeof pkg.license === 'string' ? pkg.license : (pkg.license?.type ?? 'see text'),
    text: file ? readFileSync(join(dir, file), 'utf8').trim() : '',
  });
  for (const dep of Object.keys(pkg.dependencies ?? {})) visit(dep);
}

ROOTS.forEach(visit);

// pdf.js comes with fonts and image decoders that have licences of their own. The app bundles them.
const PDFJS_PARTS = [
  ['standard fonts (Foxit)', 'standard_fonts/LICENSE_FOXIT', 'BSD-3-Clause'],
  ['standard fonts (Liberation)', 'standard_fonts/LICENSE_LIBERATION', 'GPL-2.0 with font exception'],
  ['JBIG2 decoder (PDFium)', 'wasm/LICENSE_JBIG2', 'BSD-3-Clause'],
  ['JBIG2 decoder (pdf.js)', 'wasm/LICENSE_PDFJS_JBIG2', 'Apache-2.0'],
  ['JPEG 2000 decoder (OpenJPEG)', 'wasm/LICENSE_OPENJPEG', 'BSD-2-Clause'],
  ['JPEG 2000 decoder (pdf.js)', 'wasm/LICENSE_PDFJS_OPENJPEG', 'BSD-2-Clause'],
];
const pdfjs = seen.get('pdfjs-dist');
for (const [part, file, license] of PDFJS_PARTS) {
  const path = join('node_modules/pdfjs-dist', file);
  if (pdfjs && existsSync(path)) seen.set(`pdfjs-dist ${part}`, { name: `pdfjs-dist ${part}`, version: pdfjs.version, license, text: readFileSync(path, 'utf8').trim() });
}

const entries = [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
const out = [
  'OwnYourNiimbot includes the following open-source software and fonts.',
  '',
  ...entries.flatMap((e) => [
    '='.repeat(72),
    `${e.name} ${e.version} (${e.license})`,
    '='.repeat(72),
    e.text || `Licence: ${e.license}. No licence file was included in the package.`,
    '',
  ]),
].join('\n');

// Some packages have Windows line endings in their licence files. Use one style.
writeFileSync('THIRD_PARTY_LICENSES.txt', out.replace(/\r\n?/g, '\n'));
console.log(`Wrote THIRD_PARTY_LICENSES.txt (${entries.length} packages)`);
