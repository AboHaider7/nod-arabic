// Catches the failure that reached him once: the packaged app copies only what the
// desktop build lists into the engine, then runs it with tsx. A module the server
// imports that is not copied fails at launch, not at build time. So this stages the
// engine exactly as desktop/scripts/build-windows.mjs does and imports the server
// from there.
//
// Run after a web build: node nod-overlay/scripts/check-engine.mjs
import { mkdtemp, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { copyEngineSource } from '../../desktop/scripts/engine-source.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const stage = await mkdtemp(join(tmpdir(), 'nod-engine-check-'));
try {
  await copyEngineSource({ root, target: join(stage, 'engine'), platform: 'win32' });
  const engine = join(stage, 'engine');
  // The real build copies the dependencies in; a link stands in for them here.
  await symlink(join(root, 'node_modules'), join(engine, 'node_modules'), 'dir');
  execFileSync(
    process.execPath,
    [
      '--import',
      'tsx',
      '--eval',
      "await import('./src/server/composition.ts'); console.log('engine imports cleanly');",
    ],
    { cwd: engine, stdio: 'inherit', env: { ...process.env, NODE_PATH: join(engine, 'node_modules') } },
  );
} finally {
  await rm(stage, { recursive: true, force: true });
}
