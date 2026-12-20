// Pure translation helpers for the Arabic interface layer, kept apart from the DOM code
// in apply.ts so they can be tested on their own.

export interface Catalog {
  strings: Record<string, string>;
  patterns: Array<[string, string]>;
}

export type Translator = (value: string) => string | undefined;

const ARABIC_FORMS: Record<string, [string, string, string, string]> = {
  // [one, two, a few (3-10), many (11+)]
  second: ['ثانية', 'ثانيتين', 'ثوانٍ', 'ثانية'],
  minute: ['دقيقة', 'دقيقتين', 'دقائق', 'دقيقة'],
  hour: ['ساعة', 'ساعتين', 'ساعات', 'ساعة'],
  day: ['يوم', 'يومين', 'أيام', 'يوماً'],
};

/** Turns a value such as "30 seconds" into Arabic, with the right plural form. */
export function localizeValue(value: string) {
  const match = /^(\d+)\s+(second|minute|hour|day)s?$/.exec(value.trim());
  if (!match) return value;
  const count = Number(match[1]);
  const forms = ARABIC_FORMS[match[2]];
  if (!forms) return value;
  const form = count === 1 ? forms[0] : count === 2 ? forms[1] : count <= 10 ? forms[2] : forms[3];
  return `${count} ${form}`;
}

function escape(part: string) {
  return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function createTranslator(catalog: Catalog): Translator {
  const strings = catalog.strings ?? {};
  // Longest source first: a specific sentence must win over a short, generic pattern.
  const patterns = (catalog.patterns ?? [])
    .slice()
    .sort((left, right) => right[0].length - left[0].length)
    .map(([source, target]) => {
      const body = source
        .split('{}')
        .map(escape)
        .join('(.+?)');
      return [new RegExp(`^${body}$`, 'u'), target] as const;
    });

  return (value: string) => {
    const text = value.trim();
    if (!text) return undefined;
    const direct = strings[text];
    if (direct) return value.replace(text, () => direct);
    for (const [pattern, template] of patterns) {
      const match = pattern.exec(text);
      if (!match) continue;
      const filled = template.replace(/\{(\d)\}/g, (_, index: string) =>
        localizeValue(match[Number(index) + 1] ?? ''),
      );
      return value.replace(text, () => filled);
    }
    return undefined;
  };
}
