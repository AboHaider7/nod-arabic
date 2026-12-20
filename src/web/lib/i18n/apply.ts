// Arabic interface layer for the chat pilot.
//
// The app has no i18n layer, so this module translates the rendered DOM: it sets the
// document to Arabic/right-to-left and swaps English UI strings for their Arabic
// counterparts from /ar.json, including the pattern strings that carry values at
// runtime. It re-applies after React re-renders through a MutationObserver, and it
// never touches user or model content (messages, the composer, code blocks, inputs).
//
// The catalog is fetched from /ar.json (public/) rather than imported, so it stays out
// of the startup bundles the build measures.
import { createTranslator, type Catalog, type Translator } from './translate';

// Content the owner or the model wrote, plus editors and form fields: their text is never
// translated. Attributes are a different matter: a placeholder or an aria-label is
// interface wording, so it is translated even on an input.
const skip =
  '.message-body, .composer-editor, [contenteditable], pre, code, kbd, samp, .cm-editor, .monaco-editor, textarea, input, select, script, style';
const skipAttributes = 'pre, code, kbd, samp, .cm-editor, .monaco-editor';

const attributes = ['placeholder', 'title', 'aria-label', 'alt'];

let translate: Translator = () => undefined;
let ready = false;

function translateAttribute(element: Element, name: string) {
  const value = element.getAttribute(name);
  if (!value) return;
  const next = translate(value);
  if (next !== undefined && next !== value) element.setAttribute(name, next);
}

// A full stop that the source keeps in its own text node, because a value sits between it
// and the rest of the sentence. The Arabic sentence carries its own full stop, so the
// leftover one would otherwise be laid out at the wrong end of the line.
const looseStop = /^[.?!]$/;

function translateNode(node: Node) {
  if (node.nodeType === Node.TEXT_NODE) {
    const parent = node.parentElement;
    if (!parent || parent.closest(skip)) return;
    const value = node.nodeValue ?? '';
    // A sentence that the source splits around a link or a value can start with the full
    // stop that belonged to the fragment before it; the Arabic sentence supplies its own.
    const trimmed = value.replace(/^[.?!]\s+/, '');
    const next = translate(value) ?? (trimmed !== value ? translate(trimmed) : undefined);
    if (next !== undefined && next !== value) {
      node.nodeValue = next;
      return;
    }
    if (looseStop.test(value.trim()) && parent.dataset.arStop !== 'keep') {
      const previous = node.previousSibling;
      const before =
        previous?.nodeType === Node.TEXT_NODE
          ? (previous.nodeValue ?? '')
          : (previous?.textContent ?? '');
      if (before && /[\u0600-\u06FF]/.test(before)) node.nodeValue = '';
    }
    return;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return;
  const element = node as Element;
  if (!element.closest(skipAttributes)) {
    for (const name of attributes) translateAttribute(element, name);
  }
  if (element.closest(skip)) return;
  for (const child of Array.from(element.childNodes)) translateNode(child);
}

const observer = new MutationObserver((records) => {
  if (!ready) return;
  for (const record of records) {
    if (record.type === 'childList') {
      for (const node of Array.from(record.addedNodes)) translateNode(node);
    } else if (record.type === 'characterData') {
      translateNode(record.target);
    } else if (record.type === 'attributes' && record.attributeName) {
      const target = record.target as Element;
      if (target.closest(skip)) continue;
      translateAttribute(target, record.attributeName);
    }
  }
});

function start() {
  if (!document.body) return;
  translateNode(document.body);
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: attributes,
  });
}

document.documentElement.lang = 'ar';
document.documentElement.dir = 'rtl';

void (async () => {
  try {
    const response = await fetch('/ar.json');
    if (response.ok) {
      translate = createTranslator((await response.json()) as Catalog);
      ready = true;
    }
  } catch {
    // Without the catalog the interface stays as it is; nothing else depends on it.
  }
  start();
})();

export {};
