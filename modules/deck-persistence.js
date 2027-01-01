// ═══════════════════════════════════════════════════════════════════════════
// Deck Persistence Module (Frame-Aware, Metadata-Safe, Honest Error Handling)
// ═══════════════════════════════════════════════════════════════════════════

import {
  slides,
  setSlides,
  activeDeckId,
  setActiveDeckId,
  deckStorageKey,
  setDeckStorageKey,
  deckPersistFailureNotified,
  setDeckPersistFailureNotified,
  DECK_STORAGE_PREFIX,
  LAST_DECK_KEY,
} from './state.js';
import { deriveDeckName } from './utils.js';
import { validateSlides } from './validation.js';
import { walkSlideImages } from './slide-frames.js';
import { PASSPORT_STORAGE_KEY, PASSPORT_LAST_SYNC_KEY, syncDeckVault } from './passport-vault.js';

let vaultSyncTimer = null;
function readStoredPassportPhrase() {
  if (typeof localStorage === 'undefined') return '';
  try {
    const raw = localStorage.getItem(PASSPORT_STORAGE_KEY);
    return raw ? String(JSON.parse(raw)?.phrase || '').trim() : '';
  } catch {
    return '';
  }
}

function queueBackgroundDeckSync() {
  if (!readStoredPassportPhrase()) return;
  clearTimeout(vaultSyncTimer);
  vaultSyncTimer = setTimeout(() => {
    const activePhrase = readStoredPassportPhrase();
    if (!activePhrase) return;
    void syncDeckVault(activePhrase)
      .then(() => {
        try {
          localStorage.setItem(PASSPORT_LAST_SYNC_KEY, new Date().toISOString());
        } catch {
          // ignore
        }
      })
      .catch(() => {});
  }, 2500);
}

const noop = () => {};
const CORRUPT_BACKUP_PREFIX = 'slideomatic_corrupt_backup:';
const MAX_CORRUPT_BACKUPS = 3;

let getParamHook = () => null;
let showHudStatusHook = noop;
let hideHudStatusHook = noop;
let showSaveStatusHook = noop;
let updateDeckNameDisplayHook = noop;
let getSlideTemplateHook = () => ({ type: 'title' });
let applySharedThemeHook = noop;
let applyDeckAutoLinksHook = async () => {};
let getCurrentThemeHook = () => null;
let requestSharePasswordHook = null;

export function registerDeckPersistenceHooks(hooks = {}) {
  if (typeof hooks.getParam === 'function') getParamHook = hooks.getParam;
  if (typeof hooks.showHudStatus === 'function') showHudStatusHook = hooks.showHudStatus;
  if (typeof hooks.hideHudStatus === 'function') hideHudStatusHook = hooks.hideHudStatus;
  if (typeof hooks.showSaveStatus === 'function') showSaveStatusHook = hooks.showSaveStatus;
  if (typeof hooks.updateDeckNameDisplay === 'function') updateDeckNameDisplayHook = hooks.updateDeckNameDisplay;
  if (typeof hooks.getSlideTemplate === 'function') getSlideTemplateHook = hooks.getSlideTemplate;
  if (typeof hooks.applySharedTheme === 'function') applySharedThemeHook = hooks.applySharedTheme;
  if (typeof hooks.applyDeckAutoLinks === 'function') applyDeckAutoLinksHook = hooks.applyDeckAutoLinks;
  if (typeof hooks.getCurrentTheme === 'function') getCurrentThemeHook = hooks.getCurrentTheme;
  if (typeof hooks.requestSharePassword === 'function') requestSharePasswordHook = hooks.requestSharePassword;
}

function extractAutoLinksSpec(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  if (payload.autolinks !== undefined) return payload.autolinks;
  if (payload.meta && typeof payload.meta === 'object' && payload.meta.autolinks !== undefined) {
    return payload.meta.autolinks;
  }
  return null;
}

export async function loadSlides() {
  const shareParam = getParamHook('share');
  if (shareParam) {
    // Explicit /s/:slug requests must either resolve or surface an honest error card
    // instead of silently displaying the default welcome deck under a broken share URL.
    return await attemptSharedDeckLoad(shareParam);
  }

  const urlParam = getParamHook('url');
  if (urlParam) {
    try {
      const response = await fetch(urlParam);
      if (!response.ok) {
        throw new Error(`Failed to fetch from URL: ${urlParam}`);
      }
      const data = await response.json();
      const urlSlides = Array.isArray(data)
        ? data
        : data && typeof data === 'object' && Array.isArray(data.slides)
          ? data.slides
          : null;
      if (urlSlides) {
        if (!Array.isArray(data) && data.theme) {
          applySharedThemeHook(data.theme);
        }
        await applyDeckAutoLinksHook(extractAutoLinksSpec(data));
        showHudStatusHook('Loaded deck from URL', 'success');
        setTimeout(hideHudStatusHook, 1800);
        return urlSlides;
      }
      throw new Error('URL did not contain a deck (expected a slides array)');
    } catch (error) {
      console.error('Failed to load deck from URL', error);
      showHudStatusHook('Could not load deck from URL', 'error');
      setTimeout(hideHudStatusHook, 3000);
    }
  }

  const dataParam = getParamHook('data');
  if (dataParam) {
    try {
      const json = await decodeDataParam(dataParam);
      const data = JSON.parse(json);

      if (Array.isArray(data)) {
        await applyDeckAutoLinksHook(null);
        const result = materializeSharedDeck(data, { source: 'share:data' });
        showHudStatusHook(
          result.persisted ? 'Shared deck copied locally' : 'Opened read-only (browser storage full — export JSON to keep edits)',
          result.persisted ? 'success' : 'warning'
        );
        setTimeout(hideHudStatusHook, 2000);
        return result.slides;
      }
      if (data && Array.isArray(data.slides)) {
        if (data.theme) {
          applySharedThemeHook(data.theme);
        }
        const autoLinksSpec = extractAutoLinksSpec(data);
        await applyDeckAutoLinksHook(autoLinksSpec);
        const result = materializeSharedDeck(data.slides, {
          source: 'share:data',
          theme: data.theme,
          meta: data.meta,
          autolinks: autoLinksSpec,
        });
        showHudStatusHook(
          result.persisted ? 'Shared deck copied locally' : 'Opened read-only (browser storage full — export JSON to keep edits)',
          result.persisted ? 'success' : 'warning'
        );
        setTimeout(hideHudStatusHook, 2000);
        return result.slides;
      }
    } catch (error) {
      console.error('Failed to load deck from data parameter', error);
      throw new Error('This share link appears damaged or truncated. Ask the sender for a fresh link or JSON backup.');
    }
  }

  if (activeDeckId) {
    // Pull latest remote edits from encrypted Deck Vault before opening the editor
    // so sequential edits on another device are never silently clobbered.
    const activePhrase = readStoredPassportPhrase();
    if (activePhrase) {
      try {
        await Promise.race([
          syncDeckVault(activePhrase).then(() => {
            try {
              localStorage.setItem(PASSPORT_LAST_SYNC_KEY, new Date().toISOString());
            } catch {
              // ignore
            }
          }),
          new Promise((resolve) => setTimeout(resolve, 4000)),
        ]);
      } catch {
        // Offline or vault unreachable — proceed seamlessly with local save
      }
    }
    const stored = await loadPersistedDeck();
    if (Array.isArray(stored)) {
      return stored.slice();
    }
    await applyDeckAutoLinksHook(null);
    const blank = [getSlideTemplateHook('title')];
    setSlides(blank);
    // Defer persisting untouched blank decks until first real edit (prevents "Title Goes Here" shelf spam)
    return slides.slice();
  }

  const slidesPath = resolveSlidesPath();
  try {
    const response = await fetch(slidesPath, { cache: 'no-store' });
    if (response.ok) {
      const data = await response.json();
      if (Array.isArray(data)) {
        await applyDeckAutoLinksHook(null);
        return data;
      }
      if (data && typeof data === 'object' && Array.isArray(data.slides)) {
        if (data.theme && typeof data.theme === 'object') {
          applySharedThemeHook(data.theme);
        }
        await applyDeckAutoLinksHook(extractAutoLinksSpec(data));
        return data.slides;
      }
    }
    throw new Error(`Slides file ${slidesPath} is missing or not a slides array`);
  } catch (error) {
    console.warn(`Unable to load slides from ${slidesPath}, starting with blank deck`, error);
    if (getParamHook('slides')) {
      showHudStatusHook('Could not load that deck — starting blank', 'warning');
      setTimeout(hideHudStatusHook, 3000);
    }
  }

  return [getSlideTemplateHook('title')];
}

class SharePasswordError extends Error {
  constructor(message, { invalidPassword = false } = {}) {
    super(message);
    this.name = 'SharePasswordError';
    this.invalidPassword = invalidPassword;
  }
}

async function attemptSharedDeckLoad(shareId) {
  let password = null;
  while (true) {
    try {
      const record = await fetchSharedRecord(shareId, password);
      if (Array.isArray(record?.slides)) {
        if (record.theme) {
          applySharedThemeHook(record.theme);
        }
        const autoLinksSpec = extractAutoLinksSpec(record);
        await applyDeckAutoLinksHook(autoLinksSpec);
        const result = materializeSharedDeck(record.slides, {
          source: `share:${shareId}`,
          theme: record.theme,
          meta: record.meta,
          autolinks: autoLinksSpec,
        });
        showHudStatusHook(
          result.persisted ? 'Shared deck copied locally' : 'Opened read-only (browser storage full — export JSON to keep edits)',
          result.persisted ? 'success' : 'warning'
        );
        setTimeout(hideHudStatusHook, 2000);
        return result.slides;
      }
      throw new Error('This shared deck arrived with an unreadable payload.');
    } catch (error) {
      if (error instanceof SharePasswordError) {
        password = await requestPassphrase(error.invalidPassword);
        if (!password) {
          throw new Error('A passphrase is required to unlock this shared deck. Refresh to try again.');
        }
        continue;
      }
      console.error('Failed to load shared deck', error);
      if (error?.status === 404) {
        throw new Error('This shared link has expired or could not be found.');
      }
      if (error?.status === 429) {
        throw new Error('Too many unlock attempts — wait a moment and refresh.');
      }
      throw new Error(error?.message || 'Could not reach the shared deck right now.');
    }
  }
}

async function fetchSharedRecord(shareId, password) {
  const params = new URLSearchParams({ id: shareId });
  const headers = {};
  if (password) {
    headers['X-Share-Passphrase'] = password;
  }

  const endpoint = `/.netlify/functions/share?${params.toString()}`;
  let response = await fetch(endpoint, {
    cache: 'no-store',
    headers,
  });

  // One quick retry if a brand-new share hits a transient edge miss
  if (response.status === 404 || response.status === 502 || response.status === 503) {
    await new Promise((resolve) => setTimeout(resolve, 350));
    response = await fetch(endpoint, {
      cache: 'no-store',
      headers,
    });
  }

  let payload = null;
  try {
    payload = await response.json();
  } catch {
    // Non-JSON error body
  }

  if (response.status === 401 && payload?.requiresPassword) {
    throw new SharePasswordError(payload?.error || 'Password required', {
      invalidPassword: Boolean(payload?.invalidPassword),
    });
  }

  if (!response.ok) {
    const message = payload?.error || `Failed to fetch shared deck (${response.status})`;
    const error = new Error(message);
    error.status = response.status;
    throw error;
  }

  return payload;
}

async function requestPassphrase(isInvalid) {
  if (typeof requestSharePasswordHook === 'function') {
    return requestSharePasswordHook({ invalid: isInvalid });
  }
  const promptText = isInvalid
    ? 'Passphrase was incorrect. Try again:'
    : 'Enter the passphrase to unlock this deck:';
  const response = window.prompt(promptText);
  return response ? response.trim() : null;
}

function detachSharedAssetRefs(slideArray) {
  slideArray.forEach((slide) => {
    walkSlideImages(slide, ({ image }) => {
      if (image && typeof image === 'object' && image.assetId) {
        delete image.assetId;
        delete image.storage;
      }
    });
  });
}

function materializeSharedDeck(slideArray, options = {}) {
  const sharedSlides = JSON.parse(JSON.stringify(slideArray));
  detachSharedAssetRefs(sharedSlides);
  validateSlides(sharedSlides);

  const deckId = generateDeckId();
  const updatedAt = Date.now();
  const storageKey = `${DECK_STORAGE_PREFIX}${encodeURIComponent(deckId)}`;
  const meta = options.meta && typeof options.meta === 'object' ? options.meta : {};
  const explicitName = meta.name || meta.title || '';
  const autoLinksSpec = options.autolinks !== undefined ? options.autolinks : meta.autolinks;
  const payload = {
    version: 1,
    updatedAt,
    source: options.source || 'share',
    slides: sharedSlides,
    meta: {
      name: explicitName || deriveDeckName(sharedSlides),
      ...(explicitName ? { customName: true } : {}),
      ...(autoLinksSpec !== undefined && autoLinksSpec !== null ? { autolinks: autoLinksSpec } : {}),
      updatedAt,
      deckId,
    },
  };

  if (options.theme && typeof options.theme === 'object') {
    payload.theme = options.theme;
  }

  try {
    localStorage.setItem(storageKey, JSON.stringify(payload));
    if (!localStorage.getItem(storageKey)) {
      throw new Error('Save verification failed');
    }
    localStorage.setItem(LAST_DECK_KEY, deckId);
    setActiveDeckId(deckId);
    setDeckStorageKey(storageKey);
    replaceUrlWithDeckId(deckId);
    return { slides: sharedSlides, persisted: true };
  } catch (error) {
    console.warn('Unable to save shared deck copy locally:', error);
    return { slides: sharedSlides, persisted: false };
  }
}

function replaceUrlWithDeckId(deckId) {
  if (!window.history || typeof window.history.replaceState !== 'function') return;
  try {
    const target = new URL('/deck.html', window.location.origin);
    target.hash = `deck=${encodeURIComponent(deckId)}`;
    window.history.replaceState({}, '', target.toString());
  } catch (error) {
    console.warn('Unable to replace shared URL with local deck URL:', error);
  }
}

export function resolveSlidesPath() {
  const slidesParam = getParamHook('slides');
  if (!slidesParam) {
    return '/decks/slides.json';
  }
  if (/^(https?:)?\/\//.test(slidesParam) || slidesParam.startsWith('/')) {
    return slidesParam;
  }
  const clean = slidesParam.replace(/^\/+/, '');
  const withExt = /\.(json|sld|som|deck)$/i.test(clean) ? clean : `${clean}.json`;
  if (!withExt.includes('/')) {
    return `/decks/${withExt}`;
  }
  return `/${withExt}`;
}

function getDeckStorageKey() {
  if (deckStorageKey) {
    return deckStorageKey;
  }
  if (activeDeckId) {
    setDeckStorageKey(`${DECK_STORAGE_PREFIX}${encodeURIComponent(activeDeckId)}`);
    return deckStorageKey;
  }
  const path = resolveSlidesPath();
  try {
    const url = new URL(path, window.location.href);
    const keySource = `${url.origin}${url.pathname}${url.search ?? ''}`;
    setDeckStorageKey(`${DECK_STORAGE_PREFIX}${encodeURIComponent(keySource)}`);
  } catch {
    setDeckStorageKey(`${DECK_STORAGE_PREFIX}${encodeURIComponent(path)}`);
  }
  return deckStorageKey;
}

async function loadPersistedDeck() {
  try {
    const key = getDeckStorageKey();
    const stored = localStorage.getItem(key);
    if (!stored) return null;
    const payload = JSON.parse(stored);
    if (!payload || typeof payload !== 'object' || !Array.isArray(payload.slides)) {
      return null;
    }
    if (payload.theme && typeof payload.theme === 'object') {
      applySharedThemeHook(payload.theme);
    }
    await applyDeckAutoLinksHook(extractAutoLinksSpec(payload));

    try {
      validateSlides(payload.slides);
    } catch (validationError) {
      console.warn('[loadPersistedDeck] Stored slides failed validation, backing up:', validationError);
      stashCorruptDeck(key, stored);
      showHudStatusHook('Recovered from a damaged local save (backup kept)', 'warning');
      setTimeout(hideHudStatusHook, 3200);
      return null;
    }

    return payload.slides;
  } catch (error) {
    console.warn('Failed to load deck overrides from localStorage:', error);
    try {
      const key = getDeckStorageKey();
      const raw = localStorage.getItem(key);
      if (raw) stashCorruptDeck(key, raw);
      localStorage.removeItem(key);
      showHudStatusHook('Recovered from a damaged local save', 'warning');
      setTimeout(hideHudStatusHook, 3200);
    } catch {
      // Ignore cleanup failure
    }
    return null;
  }
}

function stashCorruptDeck(key, raw) {
  try {
    // Prune older corrupt backups so localStorage never fills up silently
    const existingKeys = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k && k.startsWith(CORRUPT_BACKUP_PREFIX)) existingKeys.push(k);
    }
    while (existingKeys.length >= MAX_CORRUPT_BACKUPS) {
      const drop = existingKeys.shift();
      if (drop) localStorage.removeItem(drop);
    }
    localStorage.setItem(`${CORRUPT_BACKUP_PREFIX}${key}`, raw);
  } catch (error) {
    console.warn('Could not back up corrupt deck payload:', error);
  }
}

export function persistSlides(options = {}) {
  const { suppressWarning = false, silent = false, customName, autolinks } = options;
  if (!Array.isArray(slides)) return false;

  const needsNewId = !activeDeckId;
  const targetDeckId = activeDeckId || generateDeckId();
  const targetStorageKey = needsNewId
    ? `${DECK_STORAGE_PREFIX}${encodeURIComponent(targetDeckId)}`
    : getDeckStorageKey();

  if (!silent) {
    showSaveStatusHook('saving');
  }

  try {
    // Preserve existing metadata (`starred`, custom renamed `name`, original `source`)
    let existing = null;
    try {
      const raw = localStorage.getItem(targetStorageKey);
      if (raw) existing = JSON.parse(raw);
    } catch {
      existing = null;
    }

    const prevMeta = existing?.meta && typeof existing.meta === 'object' ? existing.meta : {};
    const updatedAt = Date.now();
    const currentTheme = getCurrentThemeHook();

    let resolvedName = deriveDeckName(slides);
    let resolvedCustomFlag = Boolean(prevMeta.customName);

    if (typeof customName === 'string' && customName.trim()) {
      resolvedName = customName.trim();
      resolvedCustomFlag = true;
    } else if (customName === null) {
      resolvedCustomFlag = false;
    } else if (resolvedCustomFlag && prevMeta.name) {
      resolvedName = prevMeta.name;
    }

    const nextMeta = {
      ...prevMeta,
      name: resolvedName,
      updatedAt,
      deckId: targetDeckId,
    };
    if (resolvedCustomFlag) {
      nextMeta.customName = true;
    } else {
      delete nextMeta.customName;
    }
    if (autolinks !== undefined) {
      if (autolinks === null || autolinks === false) {
        delete nextMeta.autolinks;
      } else {
        nextMeta.autolinks = autolinks;
      }
    }

    const payload = {
      version: 1,
      updatedAt,
      source: existing?.source || `local:${targetDeckId}`,
      slides,
      meta: nextMeta,
    };
    if (currentTheme && typeof currentTheme === 'object') {
      payload.theme = currentTheme;
    }

    localStorage.setItem(targetStorageKey, JSON.stringify(payload));

    // Only commit the forked deck ID & URL AFTER localStorage.setItem succeeds!
    if (needsNewId) {
      setActiveDeckId(targetDeckId);
      setDeckStorageKey(targetStorageKey);
      replaceUrlWithDeckId(targetDeckId);
    }

    setDeckPersistFailureNotified(false);
    markDeckAsRecent(targetDeckId);
    updateDeckNameDisplayHook();
    queueBackgroundDeckSync();

    if (!silent) {
      showSaveStatusHook('saved');
    }

    return true;
  } catch (error) {
    console.warn('Unable to persist deck edits to localStorage:', error);
    showSaveStatusHook('error');
    if (!deckPersistFailureNotified && !suppressWarning) {
      try {
        showHudStatusHook('Could not save locally — browser storage may be full', 'warning');
        setTimeout(hideHudStatusHook, 3200);
      } catch {
        // HUD unavailable
      }
      setDeckPersistFailureNotified(true);
    }
    return false;
  }
}

export function clearPersistedDeck() {
  try {
    localStorage.removeItem(getDeckStorageKey());
    setDeckPersistFailureNotified(false);
  } catch (error) {
    console.warn('Failed to clear deck overrides from localStorage:', error);
  }
}

export function generateDeckId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `deck-${crypto.randomUUID()}`;
  }
  const randomPart = Math.random().toString(36).slice(2, 8);
  return `deck-${Date.now().toString(36)}-${randomPart}`;
}

function markDeckAsRecent(deckId = activeDeckId) {
  if (!deckId) return;
  try {
    localStorage.setItem(LAST_DECK_KEY, deckId);
  } catch (error) {
    console.warn('Unable to record last deck ID:', error);
  }
}

const MAX_DECODED_DATA_BYTES = 8 * 1024 * 1024;

async function decodeDataParam(param) {
  if (param.startsWith('gz.')) {
    const b64 = param.slice(3).replace(/-/g, '+').replace(/_/g, '/');
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    const reader = stream.getReader();
    const chunks = [];
    let total = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.length;
        if (total > MAX_DECODED_DATA_BYTES) {
          throw new Error('Decoded deck data exceeds the size limit.');
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    return new TextDecoder().decode(concatUint8(chunks, total));
  }

  return decodeURIComponent(escape(atob(param)));
}

function concatUint8(chunks, total) {
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}
