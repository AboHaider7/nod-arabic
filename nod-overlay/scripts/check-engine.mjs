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
  // The second thing that slipped through: the settings save validates the voice id
  // against a catalog that did not know the overlay's voices, so the picker snapped back.
  // Assert the contract here rather than trusting a screenshot of the list.
  execFileSync(
    process.execPath,
    [
      '--import',
      'tsx',
      '--eval',
      "const { isSpeechVoiceId } = await import('./src/shared/speech.ts');" +
        "const { overlayConfig } = await import('./src/nod-overlay/config.ts');" +
        "for (const v of overlayConfig.voice.voices) if (!isSpeechVoiceId(v.id)) throw new Error('not selectable: ' + v.id);" +
        "console.log('overlay voices are selectable');",
    ],
    { cwd: engine, stdio: 'inherit', env: { ...process.env, NODE_PATH: join(engine, 'node_modules') } },
  );

  // The speech credential is separate from the chat connection. Pasting a hosted key
  // into the OpenAI field used to point the whole chat connection at that host; these
  // two assertions pin the split so it cannot come back.
  execFileSync(
    process.execPath,
    [
      '--import',
      'tsx',
      '--eval',
      [
        "const { createOpenAISpeechProvider } = await import('./src/providers/openai/speech.ts');",
        "const { overlayConfig } = await import('./src/nod-overlay/config.ts');",
        "const seen = [];",
        "const fetch = async (url, init) => { seen.push({ url, auth: init?.headers?.authorization ?? init?.headers?.Authorization }); return new Response(new Uint8Array([1,2,3]), { status: 200, headers: { 'content-type': 'audio/wav' } }); };",
        // speech key set, no chat credential anywhere in sight: speech must work.
        "const withKey = createOpenAISpeechProvider({ connection: async () => ({ key: 'speech-only-key' }), configured: () => true, baseUrl: overlayConfig.voice.baseUrl, responseFormat: overlayConfig.voice.responseFormat, maxInputChars: overlayConfig.voice.maxInputChars, extraVoices: overlayConfig.voice.voices, speechModel: overlayConfig.voice.model, fetch });",
        "if (!withKey.configured) throw new Error('speech reports unconfigured with its own key');",
        "await withKey.synthesize('مرحبا', undefined, undefined, { voice: 'openai:abdullah' });",
        "if (!seen.length) throw new Error('speech made no request');",
        "if (!String(seen[0].url).startsWith(overlayConfig.voice.baseUrl)) throw new Error('speech did not use the overlay endpoint: ' + seen[0].url);",
        "if (String(seen[0].auth).indexOf('speech-only-key') === -1) throw new Error('speech did not send its own key: ' + seen[0].auth);",
        // no key at all: speech reports unconfigured rather than borrowing anything.
        "const noKey = createOpenAISpeechProvider({ connection: async () => undefined, configured: () => false, baseUrl: overlayConfig.voice.baseUrl, responseFormat: overlayConfig.voice.responseFormat, maxInputChars: overlayConfig.voice.maxInputChars, extraVoices: overlayConfig.voice.voices, speechModel: overlayConfig.voice.model, fetch });",
        "if (noKey.configured) throw new Error('speech reports configured with no key');",
        "let threw = false; try { await noKey.synthesize('مرحبا', undefined, undefined, { voice: 'openai:abdullah' }); } catch { threw = true; }",
        "if (!threw) throw new Error('speech sent a request with no key');",
        "console.log('speech uses its own credential and never the chat connection');",
      ].join('\n'),
    ],
    { cwd: engine, stdio: 'inherit', env: { ...process.env, NODE_PATH: join(engine, 'node_modules') } },
  );
  // And the wiring itself: with the overlay voice module on, the speech provider's
  // connection must not reach for the chat credential, and the key must be settable in
  // the app rather than only through a file.
  {
    const { readFileSync } = await import('node:fs');
    const source = readFileSync(join(engine, 'src/server/composition.ts'), 'utf8');
    const block = source.slice(source.indexOf('const openAISpeech = createOpenAISpeechProvider('));
    const head = block.slice(0, block.indexOf('configured:'));
    if (/overlayVoice\s*\?[^:]*apiCredential/.test(head)) {
      throw new Error('speech falls back to the chat credential when the overlay voice module is on');
    }
    if (!head.includes('speechCredential.current()')) {
      throw new Error('speech does not read its own credential');
    }
    const settings = readFileSync(join(engine, 'src/server/speech-settings.ts'), 'utf8');
    if (!settings.includes("app.post('/api/speech/key'")) {
      throw new Error('there is no way to set the speech key in the app');
    }
    if (!settings.includes("app.delete('/api/speech/key'")) {
      throw new Error('there is no way to clear the speech key in the app');
    }
    if (!settings.includes('keyConfigured')) {
      throw new Error('the speech settings do not report whether a key is saved');
    }
    const credential = readFileSync(join(engine, 'src/server/speech-credential.ts'), 'utf8');
    if (!credential.includes('createAppGrantVault')) {
      throw new Error('the speech key is not kept in the encrypted app store');
    }
    console.log('the speech key is entered in the app and kept apart from the chat credential');
  }
} finally {
  await rm(stage, { recursive: true, force: true });
}
