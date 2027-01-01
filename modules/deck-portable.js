// ═══════════════════════════════════════════════════════════════════════════
// Portable Deck Format (single serializer/parser for transfer routes)
// ═══════════════════════════════════════════════════════════════════════════
// Used by .sld export, file import, paste import, hosted/URL share envelopes,
// duplicate and share invalidation so deck-level link rules, explicit title
// overrides and theme survive every route.

import { validateSlides } from './validation.js';

export const PORTABLE_DECK_FORMAT = 'slideomatic/v1';
export const PORTABLE_DECK_VERSION = 1;
const DECK_STORAGE_PREFIX = 'slideomatic_deck_overrides:';

export function normalizeAutoLinksSpec(value) {
  if (value === true || value === false) return value;
  if (Array.isArray(value)) return value.map((entry) => entry);
  if (value === null) return false;
  return undefined;
}

export function extractAutoLinksSpec(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return undefined;
  if (Object.prototype.hasOwnProperty.call(payload, 'autolinks')) {
    return normalizeAutoLinksSpec(payload.autolinks);
  }
  if (payload.meta && typeof payload.meta === 'object' && Object.prototype.hasOwnProperty.call(payload.meta, 'autolinks')) {
    return normalizeAutoLinksSpec(payload.meta.autolinks);
  }
  return undefined;
}

export function extractPortableMeta(payload) {
  const meta = payload?.meta && typeof payload.meta === 'object' ? payload.meta : {};
  const name = typeof meta.name === 'string'
    ? meta.name.trim()
    : (typeof meta.title === 'string' ? meta.title.trim() : '');
  const hasExplicitFlag = typeof meta.customName === 'boolean';
  const customName = hasExplicitFlag ? meta.customName : Boolean(name);
  return {
    name,
    customName: Boolean(customName),
    autolinks: extractAutoLinksSpec(payload),
  };
}

/**
 * Build a portable deck envelope. `autolinks` keeps explicit false / true /
 * array values; omit it (undefined) only when the deck has no explicit rule.
 */
export function createPortableDeck({
  slides,
  theme = null,
  name = '',
  customName = false,
  autolinks,
  exportedAt,
  extraMeta = {},
} = {}) {
  const meta = { ...extraMeta };
  if (typeof name === 'string' && name.trim()) {
    meta.name = name.trim();
  }
  meta.customName = Boolean(customName);
  if (exportedAt) meta.exportedAt = exportedAt;
  const payload = {
    format: PORTABLE_DECK_FORMAT,
    version: PORTABLE_DECK_VERSION,
    meta,
    slides: Array.isArray(slides) ? slides : [],
  };
  if (theme && typeof theme === 'object') payload.theme = theme;
  const normalizedLinks = normalizeAutoLinksSpec(autolinks);
  if (normalizedLinks !== undefined) payload.autolinks = normalizedLinks;
  return payload;
}

export function parsePortableDeck(input, { validate = true } = {}) {
  const parsed = typeof input === 'string' ? JSON.parse(input) : input;
  if (Array.isArray(parsed)) {
    if (validate) validateSlides(parsed);
    return {
      slides: parsed,
      theme: null,
      meta: { name: '', customName: false },
      autolinks: undefined,
      format: null,
      version: null,
    };
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Deck must be an object or a slides array.');
  }
  const slides = Array.isArray(parsed.slides) ? parsed.slides : null;
  if (!slides) {
    throw new Error('Deck must contain a slides array.');
  }
  if (validate) validateSlides(slides);
  const theme = parsed.theme && typeof parsed.theme === 'object' ? parsed.theme : null;
  const meta = extractPortableMeta(parsed);
  return {
    slides,
    theme,
    meta: { name: meta.name, customName: meta.customName },
    autolinks: meta.autolinks,
    format: typeof parsed.format === 'string' ? parsed.format : null,
    version: Number(parsed.version) || null,
  };
}

export function readStoredDeckPortableMeta(deckId, storage = globalThis.localStorage) {
  if (!deckId || !storage) return { name: '', customName: false, autolinks: undefined };
  try {
    const raw = storage.getItem(`${DECK_STORAGE_PREFIX}${encodeURIComponent(deckId)}`);
    if (!raw) return { name: '', customName: false, autolinks: undefined };
    const payload = JSON.parse(raw);
    return extractPortableMeta(payload);
  } catch {
    return { name: '', customName: false, autolinks: undefined };
  }
}
