# Voice module

Nod's spoken replies can go to any server that implements OpenAI's speech API, which is what
VoiceStudio exposes locally at `http://localhost:3900/v1`.

## How it is wired

- `config.json` → `modules.voice` turns it on, and `voice.baseUrl`, `voice.model`,
  `voice.voice` say where it goes and what it asks for.
- `src/providers/openai/speech.ts` takes an optional `baseUrl`; unset, it is byte-for-byte
  upstream behaviour against `api.openai.com`.
- `src/server/composition.ts` passes that base URL and the model/voice from the config, and
  counts the provider as configured when a base URL is set even with no OpenAI key (a local
  server has none; the request still carries a placeholder bearer token).
- `src/shared/speech.ts` gains one catalog entry, `openai:noura`, language `ar-SA`. Without
  an Arabic entry the app refuses to speak Arabic at all: `automaticSpeechVoice()` in
  `src/server/speech.ts` raises `SpeechLanguageError` before any request is sent.

## What the server has to implement

Synthesis: `POST {baseUrl}/audio/speech`, header `Authorization: Bearer <key>`, JSON body
`{ model, input, voice, response_format: 'opus' }`, and raw audio bytes back. Nod labels the
result `audio/ogg` and names it `reply.ogg`, so a server that returns WAV or MP3 will play
but be mislabelled.

Transcription rides the same provider and therefore the same base URL:
`POST {baseUrl}/audio/transcriptions`, multipart, JSON `{ text }` back. If the local server
does not implement it, transcription fails with its own error and synthesis still works.

## Known unknowns

- Whether VoiceStudio accepts `response_format: 'opus'` and what it returns. Not tested here.
- The voice id Nod sends is whatever follows `openai:` in the catalog id, so `openai:noura`
  sends `noura`. That has to match a voice the local server knows.
