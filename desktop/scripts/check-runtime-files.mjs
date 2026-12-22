import { readFile, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';

// Files the packaged app opens on its way to the first window. A missing one is a crash
// the owner sees, so the build refuses to package an installer without them.
//
// Keep this list short and only for paths a static scan cannot see: anything main.mjs
// reaches with join(engineRoot, '...') or join(desktopRoot, '...') is found below by
// reading the file itself, so a new startup read is covered the moment it is written.
const required = [
  ['engine', 'src/shared/app-pages.json'],
  ['engine', 'src/shared/posthog-host.json'],
  ['engine', 'src/shared/environment-secrets.mjs'],
  ['engine', 'src/shared/literal-masks.mjs'],
  ['engine', 'src/shared/startup-feedback-facts.mjs'],
  ['engine', 'src/nod-overlay/config.ts'],
  ['engine', 'src/server/index.ts'],
  ['engine', 'src/server/composition.ts'],
  ['engine', 'package.json'],
  ['engine', 'dist/web/index.html'],
  ['engine', 'dist/web/nod-logo.png'],
  ['engine', 'desktop/main/engine.mjs'],
  ['engine', 'desktop/main/feedback.mjs'],
  ['engine', 'desktop/runtime/index.mjs'],
  ['engine', 'desktop/runtime/assets.mjs'],
  ['engine', 'desktop/runtime/database.mjs'],
  ['engine', 'desktop/runtime/windows.mjs'],
  ['app', 'main/main.mjs'],
  ['app', 'preload/engine.cjs'],
  ['app', 'preload/index.cjs'],
  ['app', 'ui/index.html'],
  ['app', 'package.json'],
  ['resources', 'agent-desktop'],
];

// Reads main.mjs makes only outside a packaged build, or only on another platform.
const notPackaged = new Set([
  'dist/desktop-ui/index.html',
  'node_modules/agent-desktop/bin',
  'main/trayTemplate.png',
  'assets/nod-macos.png',
]);

const literalJoin = /join\(\s*(engineRoot|desktopRoot)\s*((?:,\s*'(?:[^'\\]|\\.)*'\s*)+)\)/g;
const literal = /'((?:[^'\\]|\\.)*)'/g;

// The startup reads main.mjs performs, taken from its own source rather than a second
// hand-written list that can drift away from it.
export async function startupReads(root) {
  const source = await readFile(join(root, 'desktop/main/main.mjs'), 'utf8');
  const reads = [];
  for (const match of source.matchAll(literalJoin)) {
    const parts = [...match[2].matchAll(literal)].map((part) => part[1]);
    if (!parts.length) continue;
    const path = parts.join('/');
    if (notPackaged.has(path)) continue;
    reads.push([match[1] === 'engineRoot' ? 'engine' : 'app', path]);
  }
  return reads;
}

export async function missingRuntimeFiles({ root, source, engine }) {
  const roots = { app: source, engine, resources: dirname(source) };
  const seen = new Set();
  const missing = [];
  for (const [where, path] of [...required, ...(await startupReads(root))]) {
    const key = `${where}:${path}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const found = await stat(join(roots[where], path)).catch(() => undefined);
    if (!found) missing.push(`${where}/${path}`);
  }
  return missing;
}

export async function checkRuntimeFiles(dirs) {
  const missing = await missingRuntimeFiles(dirs);
  if (missing.length)
    throw new Error(
      `The packaged app is missing files it opens at startup: ${missing.join(', ')}. ` +
        'The installer would install a copy that crashes before its window appears.',
    );
  console.log('Every file the app reads at startup is in the package.');
}
