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
  // A long reply must be spoken whole: cut at word and sentence boundaries, sent as
  // several requests, and joined into one playable file. A short reply stays one request.
  execFileSync(
    process.execPath,
    [
      '--import',
      'tsx',
      '--eval',
      [
        "const { createOpenAISpeechProvider } = await import('./src/providers/openai/speech.ts');",
        "const { splitSpeechText, concatWav } = await import('./src/providers/openai/speech-segments.ts');",
        "const { overlayConfig } = await import('./src/nod-overlay/config.ts');",
        "const wav = (n) => { const data = Buffer.alloc(n, 7); const h = Buffer.alloc(44); h.write('RIFF',0,'ascii'); h.writeUInt32LE(36+n,4); h.write('WAVE',8,'ascii'); h.write('fmt ',12,'ascii'); h.writeUInt32LE(16,16); h.writeUInt16LE(1,20); h.writeUInt16LE(1,22); h.writeUInt32LE(24000,24); h.writeUInt32LE(48000,28); h.writeUInt16LE(2,32); h.writeUInt16LE(16,34); h.write('data',36,'ascii'); h.writeUInt32LE(n,40); return Buffer.concat([h,data]); };",
        "const dataSize = (b) => { let o=12; while (o+8<=b.length) { const id=b.toString('ascii',o,o+4); const size=b.readUInt32LE(o+4); if (id==='data') return size; o += 8+size+(size%2); } return -1; };",
        "const limit = overlayConfig.voice.maxInputChars;",
        "const long = Array.from({ length: 24 }, (_, i) => 'هذه هي الجملة رقم ' + (i + 1) + ' في رد طويل يجب أن يُقرأ كاملاً.').join(' ');",
        "if (long.length <= limit) throw new Error('the test text is not long enough');",
        "const segments = splitSpeechText(long, limit);",
        "if (segments.length < 3) throw new Error('a long reply was not split: ' + segments.length);",
        "for (const segment of segments) if (segment.length > limit) throw new Error('segment over the limit: ' + segment.length);",
        "for (const segment of segments) if (!segment.endsWith('.') && !segment.endsWith(' ') && segment.length === limit && !long.includes(segment + ' ')) throw new Error('segment cut mid-word: ' + segment.slice(-20));",
        "if (segments.join(' ').replace(/\s+/g,' ') !== long.replace(/\s+/g,' ')) throw new Error('the segments do not add up to the reply');",
        "const seen = [];",
        "let failAt = -1;",
        "const fetch = async (url, init) => { const body = JSON.parse(init.body); seen.push(body.input); if (seen.length - 1 === failAt) return new Response('nope', { status: 500 }); return new Response(wav(100), { status: 200, headers: { 'content-type': 'audio/wav' } }); };",
        "const provider = (f) => createOpenAISpeechProvider({ connection: async () => ({ key: 'speech-only-key' }), configured: () => true, baseUrl: overlayConfig.voice.baseUrl, responseFormat: 'wav', maxInputChars: limit, extraVoices: overlayConfig.voice.voices, speechModel: overlayConfig.voice.model, fetch: f });",
        "const audio = await provider(fetch).synthesize(long, undefined, undefined, { voice: 'openai:abdullah' });",
        "if (seen.length !== segments.length) throw new Error('sent ' + seen.length + ' requests for ' + segments.length + ' segments');",
        "for (const input of seen) if (input.length > limit) throw new Error('a request exceeded the provider limit');",
        "if (seen.join(' ') !== long.replace(/\s+/g,' ')) throw new Error('the requests do not cover the whole reply');",
        "if (dataSize(audio.bytes) !== seen.length * 100) throw new Error('the joined audio is ' + dataSize(audio.bytes) + ' bytes of samples for ' + seen.length + ' pieces');",
        "if (audio.mimeType !== 'audio/wav' || !audio.fileName.endsWith('.wav')) throw new Error('wrong audio type: ' + audio.mimeType);",
        // short reply: one request, byte for byte what it was before
        "const shortSeen = [];",
        "const short = await provider(async (url, init) => { shortSeen.push(JSON.parse(init.body).input); return new Response(wav(50), { status: 200, headers: { 'content-type': 'audio/wav' } }); }).synthesize('مرحبا بك.', undefined, undefined, { voice: 'openai:abdullah' });",
        "if (shortSeen.length !== 1 || shortSeen[0] !== 'مرحبا بك.') throw new Error('a short reply changed: ' + JSON.stringify(shortSeen));",
        "if (dataSize(short.bytes) !== 50) throw new Error('a short reply came back altered');",
        // a middle piece failing keeps the opening instead of losing the reply
        "const kept = []; failAt = 1;",
        "const partial = await provider(async (url, init) => { const input = JSON.parse(init.body).input; kept.push(input); if (kept.length === 2) return new Response('nope', { status: 500 }); return new Response(wav(80), { status: 200, headers: { 'content-type': 'audio/wav' } }); }).synthesize(long, undefined, undefined, { voice: 'openai:abdullah' });",
        "if (dataSize(partial.bytes) !== 80) throw new Error('a failed middle piece lost the opening: ' + dataSize(partial.bytes));",
        "console.log('a long reply is spoken whole, joined into one file, and keeps the opening if a piece fails');",
      ].join('\n'),
    ],
    { cwd: engine, stdio: 'inherit', env: { ...process.env, NODE_PATH: join(engine, 'node_modules') } },
  );
  // A program the owner adds as an MCP server is launched by the engine itself, and the
  // setup path must prove it answers before the connection is saved.
  {
    const { readFileSync } = await import('node:fs');
    const stdio = readFileSync(join(engine, 'src/providers/discovered/stdio.ts'), 'utf8');
    if (!stdio.includes('StdioClientTransport'))
      throw new Error('the engine cannot launch a program as an MCP server');
    if (!stdio.includes('stdioCommandLine'))
      throw new Error('the exact command line is not available for the dialog and the log');
    const access = readFileSync(join(engine, 'src/server/app-access.ts'), 'utf8');
    if (!access.includes("transport: z.literal('stdio')"))
      throw new Error('a connection cannot record that its MCP server is a program');
    const connections = readFileSync(join(engine, 'src/server/discovered-connections.ts'), 'utf8');
    if (!connections.includes("app.post('/api/apps/mcp'"))
      throw new Error('there is no way to add an MCP server');
    if (!connections.includes('validateEndpoint(path.endpoint)'))
      throw new Error('a program MCP server is saved without being started once to prove it works');
    console.log('a program on this computer can be added as an MCP server');
  }
  // Nothing about a model connection may disappear without a reason the interface can
  // show: the dropped models, the discovery attempt, and a connection that lost its key.
  {
    const { readFileSync } = await import('node:fs');
    const models = readFileSync(join(engine, 'src/server/models.ts'), 'utf8');
    if (!models.includes('credentialIssues'))
      throw new Error('a connection that lost its key is still flipped to reconnect silently');
    if (!models.includes('lastDiscovery'))
      throw new Error('the models view does not report what discovery asked and got');
    const pi = readFileSync(join(engine, 'src/providers/pi/models.ts'), 'utf8');
    if (!pi.includes('recordDiscovery({'))
      throw new Error('discovery does not record its attempts');
    if (!pi.includes('dropped.push({ id: entry.id, reason'))
      throw new Error('a dropped model does not carry a reason');
    console.log('a model connection explains itself: state, reason, discovery, hidden models');
  }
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
