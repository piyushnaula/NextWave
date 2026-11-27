// Copies Excalidraw's own fonts (Excalifont, the hand-drawn default, plus the others its font
// picker offers) from the installed @excalidraw/excalidraw package into public/fonts, so the
// canvas serves them from our origin. Without this, Excalidraw fetches them from esm.sh, which the
// CSP (`font-src 'self' data:`) blocks, and text falls back to a system font.
//
// Runs before `vite` and `vite build` (predev / prebuild), so the files always match the
// installed package version. public/fonts is generated: it is git-ignored.
import { cpSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Xiaolai (Chinese / Japanese / Korean glyphs) is 13 MB; only drawings with CJK text need it.
const SKIP = new Set(['Xiaolai']);

const pkgEntry = fileURLToPath(import.meta.resolve('@excalidraw/excalidraw'));
const source = join(dirname(pkgEntry), 'fonts');
const target = fileURLToPath(new URL('../public/fonts', import.meta.url));

if (!existsSync(source)) {
  console.error(`[fonts] Excalidraw fonts not found at ${source}. Is @excalidraw/excalidraw installed?`);
  process.exit(1);
}

// Start clean: file names carry content hashes, so stale files from an older version would linger.
rmSync(target, { recursive: true, force: true });
const families = readdirSync(source, { withFileTypes: true })
  .filter((d) => d.isDirectory() && !SKIP.has(d.name))
  .map((d) => d.name);
for (const family of families) cpSync(join(source, family), join(target, family), { recursive: true });
process.stdout.write(`[fonts] Excalidraw fonts → public/fonts (${families.join(', ')})\n`);
