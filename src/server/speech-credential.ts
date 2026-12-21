import type { Pool } from 'pg';
import type { CredentialKeyStore } from '../ports/key-store.ts';
import { createAppGrantVault } from './vault-app-grants.ts';

// One fixed slot in the app's own encrypted store. The speech key is entered in the app
// and never lives in the repository, in config.ts, or in the OpenAI chat connection.
export const SPEECH_CREDENTIAL_ID = '3f1c9a44-6b2e-4f7a-9d3e-0a1b2c3d4e5f';

export interface SpeechCredential {
  current(): string | undefined;
  source(): 'app' | 'file' | 'environment' | undefined;
  load(): Promise<void>;
  set(key: string): Promise<void>;
  clear(): Promise<void>;
}

export function createSpeechCredential(options: {
  pool: Pool;
  ownerId: string;
  keyStore: CredentialKeyStore;
  file?: () => string | undefined;
  environment?: () => string | undefined;
}): SpeechCredential {
  const vault = createAppGrantVault(options.pool, {
    ownerId: options.ownerId,
    keyStore: options.keyStore,
  });
  const fromFile = () => options.file?.() || undefined;
  const fromEnvironment = () => options.environment?.() || undefined;
  let stored: string | undefined;
  let value = fromFile() ?? fromEnvironment();
  const source = (): 'app' | 'file' | 'environment' | undefined =>
    stored ? 'app' : fromFile() ? 'file' : fromEnvironment() ? 'environment' : undefined;
  return {
    current: () => value,
    source,
    async load() {
      try {
        const store = await vault;
        stored = (await store.read(SPEECH_CREDENTIAL_ID)).value.trim() || undefined;
      } catch {
        // Nothing saved yet, or the store cannot be opened: fall back to file and env.
        stored = undefined;
      }
      value = stored ?? fromFile() ?? fromEnvironment();
    },
    async set(key) {
      const trimmed = key.trim();
      if (!trimmed) throw new Error('The speech key is empty.');
      const store = await vault;
      await store.put(SPEECH_CREDENTIAL_ID, trimmed);
      stored = trimmed;
      value = trimmed;
    },
    async clear() {
      const store = await vault;
      await store.remove(SPEECH_CREDENTIAL_ID);
      stored = undefined;
      value = fromFile() ?? fromEnvironment();
    },
  };
}
