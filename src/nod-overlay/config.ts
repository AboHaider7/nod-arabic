// The overlay configuration, as a compiled module rather than a file on disk.
//
// It used to be nod-overlay/config.json, which worked in development and broke in the
// packaged app: the desktop engine copies src/ into the installed app and runs it with
// tsx, so a JSON import resolved to a path that was never copied. A module has no
// runtime file to be missing - it is compiled like any other source.
//
// Everything of ours that the engine reads must live under src/ for the same reason.
// The web side imports this too; Vite bundles it.

export interface OverlayVoice {
  id: string;
  name: string;
  description: string;
  engine: 'OpenAI';
  language: string;
}

export interface OverlayConfig {
  modules: { rtl: boolean; translation: boolean; voice: boolean };
  voice: {
    baseUrl: string;
    model: string;
    voice: string;
    responseFormat: 'opus' | 'wav';
    maxInputChars: number;
    voices: OverlayVoice[];
  };
}

export const overlayConfig: OverlayConfig = {
  modules: { rtl: true, translation: true, voice: true },
  voice: {
    // Groq's OpenAI-compatible speech endpoint. Orpheus Arabic Saudi: six Saudi
    // dialect voices, wav only, 200 characters per request.
    baseUrl: 'https://api.groq.com/openai/v1',
    model: 'canopylabs/orpheus-arabic-saudi',
    voice: 'abdullah',
    responseFormat: 'wav',
    maxInputChars: 200,
    voices: [
      { id: 'openai:abdullah', name: 'عبدالله', description: 'العربية (السعودية)', engine: 'OpenAI', language: 'ar-SA' },
      { id: 'openai:fahad', name: 'فهد', description: 'العربية (السعودية)', engine: 'OpenAI', language: 'ar-SA' },
      { id: 'openai:sultan', name: 'سلطان', description: 'العربية (السعودية)', engine: 'OpenAI', language: 'ar-SA' },
      { id: 'openai:lulwa', name: 'لولوة', description: 'العربية (السعودية)', engine: 'OpenAI', language: 'ar-SA' },
      { id: 'openai:noura', name: 'نورة', description: 'العربية (السعودية)', engine: 'OpenAI', language: 'ar-SA' },
      { id: 'openai:aisha', name: 'عائشة', description: 'العربية (السعودية)', engine: 'OpenAI', language: 'ar-SA' },
    ],
  },
};

export default overlayConfig;
