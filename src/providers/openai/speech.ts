import { randomUUID } from 'node:crypto';
import type { SpeechProvider } from '../../ports/speech.ts';
import type { ProviderUsageEvent } from '../../ports/provider-usage.ts';
import { nodFetch } from '../attribution.ts';
import { readSpeechResponse } from '../speech.ts';
import { speechVoices, type SpeechVoice } from '../../shared/speech.ts';
import type { OpenAIRegion } from '../../shared/models.ts';
import { SpeechProviderError } from '../../ports/speech.ts';
import { openAIBaseUrl, openAIRequestError } from './api.ts';
import { concatWav, splitSpeechText } from './speech-segments.ts';

type SpeechConnection = { key: string; region?: OpenAIRegion };

export function createOpenAISpeechProvider(options: {
  connection: SpeechConnection | (() => Promise<SpeechConnection | undefined>);
  configured?: () => boolean;
  speechModel?: string;
  transcriptionModel?: string;
  voice?: string;
  fetch?: typeof fetch;
  // nod-overlay voice module: an OpenAI-compatible server (Groq, VoiceStudio and
  // friends) instead of api.openai.com. Unset, behaviour is exactly upstream.
  baseUrl?: string | (() => string | undefined);
  // Servers that cannot return opus (Groq returns wav only) name their format here.
  responseFormat?: 'opus' | 'wav';
  // Groq caps one request at 200 characters; 0 or unset means no cap, as upstream.
  maxInputChars?: number;
  // Voices the overlay adds (Groq's Arabic voices). Upstream leaves this empty.
  extraVoices?: readonly SpeechVoice[];
}): SpeechProvider {
  const request = options.fetch ?? nodFetch;
  const speechModel = options.speechModel || 'gpt-4o-mini-tts';
  const voices = [...speechVoices, ...(options.extraVoices ?? [])].filter(
    (voice) =>
      voice.engine === 'OpenAI' &&
      (!['tts-1', 'tts-1-hd'].includes(speechModel) ||
        [
          'openai:alloy',
          'openai:ash',
          'openai:coral',
          'openai:echo',
          'openai:fable',
          'openai:onyx',
          'openai:nova',
          'openai:sage',
          'openai:shimmer',
        ].includes(voice.id)),
  );
  const defaultVoice = `openai:${options.voice || 'coral'}`;
  async function connection() {
    const value =
      typeof options.connection === 'function' ? await options.connection() : options.connection;
    const custom =
      typeof options.baseUrl === 'function' ? await options.baseUrl() : options.baseUrl;
    // A local OpenAI-compatible server has no key; the request still needs the header.
    if (!custom) {
      if (!value?.key) throw new Error('Speech is not configured.');
      return { ...value, url: openAIBaseUrl(value.region) };
    }
    // A hosted OpenAI-compatible server needs its own key; without one there is nothing
    // to send, so report it as unconfigured instead of trying a placeholder.
    if (!value?.key) throw new Error('Speech is not configured.');
    return { key: value.key, url: custom.replace(/\/+$/, '') };
  }
  async function measured<T>(
    model: string,
    operation: string,
    signal: AbortSignal | undefined,
    report: ((usage: ProviderUsageEvent) => void) | undefined,
    run: (usage: ProviderUsageEvent) => Promise<T>,
  ) {
    const started = Date.now();
    const usage: ProviderUsageEvent = {
      id: randomUUID(),
      provider: 'openai',
      category: 'agent',
      operation,
      model,
      status: 'failed',
      durationMs: 0,
      costUsd: null,
      pricing: 'unavailable',
    };
    try {
      const result = await run(usage);
      usage.status = 'succeeded';
      return result;
    } finally {
      if (signal?.aborted) usage.status = 'cancelled';
      usage.durationMs = Date.now() - started;
      report?.(usage);
    }
  }
  return {
    id: 'openai',
    voices,
    defaultVoice,
    get configured() {
      return options.configured?.() ?? Boolean(options.connection);
    },
    async transcribe(audio, signal, report) {
      signal?.throwIfAborted();
      const model = options.transcriptionModel || 'gpt-transcribe';
      return measured(model, 'transcribe', signal, report, async (usage) => {
        const body = new FormData();
        body.set('model', model);
        body.set('response_format', 'json');
        if (model === 'gpt-transcribe' || model === 'gpt-4o-transcribe-diarize')
          body.set('chunking_strategy', 'auto');
        body.set(
          'file',
          new Blob([Uint8Array.from(audio.bytes)], { type: audio.mimeType }),
          audio.name,
        );
        const { key, url } = await connection();
        const response = await request(`${url}/audio/transcriptions`, {
          method: 'POST',
          redirect: 'error',
          headers: { Authorization: `Bearer ${key}` },
          body,
          signal: AbortSignal.any([AbortSignal.timeout(120_000), ...(signal ? [signal] : [])]),
        });
        if (!response.ok)
          throw new SpeechProviderError((await openAIRequestError(response, key)).message);
        const result = JSON.parse(
          (await readSpeechResponse(response, 1024 * 1024, 'OpenAI')).toString(),
        ) as {
          text?: unknown;
          usage?: {
            type?: string;
            seconds?: number;
            input_tokens?: number;
            output_tokens?: number;
            input_token_details?: { audio_tokens?: number; text_tokens?: number };
          };
        };
        const counts = result.usage;
        const finite = (value: number | undefined) =>
          typeof value === 'number' && Number.isFinite(value) && value >= 0;
        if (
          counts?.type === 'duration' &&
          finite(counts.seconds) &&
          (model === 'gpt-transcribe' || model === 'whisper-1')
        ) {
          usage.costUsd = (counts.seconds! / 60) * (model === 'gpt-transcribe' ? 0.0045 : 0.006);
          usage.pricing = 'sdk_estimate';
        } else if (
          counts?.type === 'tokens' &&
          finite(counts.input_tokens) &&
          finite(counts.output_tokens)
        ) {
          usage.inputTokens = counts.input_tokens;
          usage.outputTokens = counts.output_tokens;
          const audio = counts.input_token_details?.audio_tokens;
          const text = counts.input_token_details?.text_tokens;
          const mini = /^gpt-4o-mini-transcribe(?:-\d{4}-\d{2}-\d{2})?$/.test(model);
          if (
            finite(audio) &&
            finite(text) &&
            (mini || model === 'gpt-4o-transcribe' || model === 'gpt-4o-transcribe-diarize')
          ) {
            usage.costUsd =
              (audio! * (mini ? 3 : 6) +
                text! * (mini ? 1.25 : 2.5) +
                counts.output_tokens! * (mini ? 5 : 10)) /
              1e6;
            usage.pricing = 'sdk_estimate';
          }
        }
        if (typeof result.text !== 'string') throw new Error('Voice transcription failed.');
        return result.text;
      });
    },
    async synthesize(text, signal, report, synthesis) {
      signal?.throwIfAborted();
      const selected = voices.find((voice) => voice.id === (synthesis?.voice ?? defaultVoice));
      if (!selected) throw new Error('That voice is unavailable.');
      const voice = selected.id.split(':')[1];
      const model = speechModel;
      return measured(model, 'synthesize', signal, report, async (usage) => {
        const { key, url } = await connection();
        signal?.throwIfAborted();
        const custom = typeof options.baseUrl === 'function' ? await options.baseUrl() : options.baseUrl;
        const format = custom ? (options.responseFormat ?? 'opus') : 'opus';
        const limit = custom && options.maxInputChars ? options.maxInputChars : 0;
        // A short reply is one request, exactly as before. A long one is cut at sentence
        // and word boundaries so the server reads all of it instead of the opening.
        const pieces = limit && text.length > limit ? splitSpeechText(text, limit) : [text];
        const speak = async (input: string) => {
          const response = await request(`${url}/audio/speech`, {
            method: 'POST',
            redirect: 'error',
            signal: AbortSignal.any([AbortSignal.timeout(600_000), ...(signal ? [signal] : [])]),
            headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ model, input, voice, response_format: format }),
          });
          if (!response.ok)
            throw new SpeechProviderError((await openAIRequestError(response, key)).message);
          return readSpeechResponse(response, 50 * 1024 * 1024, 'OpenAI');
        };
        const parts: Buffer[] = [];
        for (const [index, piece] of pieces.entries()) {
          signal?.throwIfAborted();
          try {
            parts.push(await speak(piece));
          } catch (error) {
            // Keep what was spoken rather than dropping the whole reply.
            if (!index) throw error;
            console.warn(
              JSON.stringify({
                event: 'speech_segment_failed',
                index,
                segments: pieces.length,
                reason: error instanceof Error ? error.message.slice(0, 200) : 'unknown',
              }),
            );
            break;
          }
        }
        let bytes: Buffer;
        if (parts.length <= 1) bytes = parts[0] ?? Buffer.alloc(0);
        else if (format === 'wav') {
          try {
            bytes = concatWav(parts);
          } catch (error) {
            console.warn(
              JSON.stringify({
                event: 'speech_segments_not_joined',
                segments: parts.length,
                reason: error instanceof Error ? error.message.slice(0, 200) : 'unknown',
              }),
            );
            bytes = parts[0];
          }
        } else bytes = parts[0];
        if (model === 'tts-1' || model === 'tts-1-hd') {
          usage.costUsd = (Array.from(text).length * (model === 'tts-1' ? 15 : 30)) / 1e6;
          usage.pricing = 'sdk_estimate';
        }
        signal?.throwIfAborted();
        return format === 'wav'
          ? { bytes, mimeType: 'audio/wav', fileName: 'reply.wav' }
          : { bytes, mimeType: 'audio/ogg', fileName: 'reply.ogg' };
      });
    },
  };
}
