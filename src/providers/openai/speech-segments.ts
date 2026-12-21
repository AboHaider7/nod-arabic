// Splitting long spoken text into requests a provider will accept, and stitching the
// returned audio back into one file.
//
// A hosted OpenAI-compatible speech server can cap one request at a few hundred
// characters (Groq caps Orpheus at 200). Upstream sent the whole reply and the server
// read only the opening; this cuts the text at sentence and word boundaries instead, and
// joins the pieces so playback hears one continuous reply.

const SENTENCE_END = /[.!?؟۔…]/;

// Never cut a word in half, and end on a sentence where one is close enough to the limit.
// A single word longer than the limit is the one case that still breaks mid-word.
export function splitSpeechText(text: string, limit: number): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  if (clean.length <= limit) return [clean];
  const floor = Math.floor(limit * 0.4);
  const segments: string[] = [];
  let rest = clean;
  while (rest.length > limit) {
    const window = rest.slice(0, limit);
    let cut = -1;
    for (let index = window.length - 1; index >= floor; index -= 1) {
      if (SENTENCE_END.test(window[index])) {
        cut = index + 1;
        break;
      }
    }
    if (cut === -1) {
      const space = window.lastIndexOf(' ');
      cut = space > 0 ? space : limit;
    }
    const segment = rest.slice(0, cut).trim();
    if (segment) segments.push(segment);
    rest = rest.slice(cut).trim();
  }
  if (rest) segments.push(rest);
  return segments;
}

interface WavParts {
  format: Buffer;
  data: Buffer;
}

function readWav(buffer: Buffer): WavParts {
  if (buffer.length < 12 || buffer.toString('ascii', 0, 4) !== 'RIFF')
    throw new Error('not a RIFF file');
  if (buffer.toString('ascii', 8, 12) !== 'WAVE') throw new Error('not a WAVE file');
  let offset = 12;
  let format: Buffer | undefined;
  let data: Buffer | undefined;
  while (offset + 8 <= buffer.length) {
    const id = buffer.toString('ascii', offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);
    const start = offset + 8;
    const end = start + size;
    if (end > buffer.length) break;
    if (id === 'fmt ' && !format) format = buffer.subarray(start, end);
    if (id === 'data' && !data) data = buffer.subarray(start, end);
    offset = end + (size % 2);
  }
  if (!format || !data) throw new Error('a WAVE file without fmt or data');
  return { format, data };
}

// One playable file from several: the first piece's format, every piece's samples.
export function concatWav(parts: Buffer[]): Buffer {
  if (!parts.length) throw new Error('nothing to join');
  if (parts.length === 1) return parts[0];
  const parsed = parts.map(readWav);
  const format = parsed[0].format;
  for (const part of parsed) {
    if (part.format.length !== format.length || !part.format.equals(format))
      throw new Error('the pieces are not in the same audio format');
  }
  const data = Buffer.concat(parsed.map((part) => part.data));
  const header = Buffer.alloc(12);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(4 + (8 + format.length) + (8 + data.length), 4);
  header.write('WAVE', 8, 'ascii');
  const fmtHeader = Buffer.alloc(8);
  fmtHeader.write('fmt ', 0, 'ascii');
  fmtHeader.writeUInt32LE(format.length, 4);
  const dataHeader = Buffer.alloc(8);
  dataHeader.write('data', 0, 'ascii');
  dataHeader.writeUInt32LE(data.length, 4);
  return Buffer.concat([header, fmtHeader, format, dataHeader, data]);
}
