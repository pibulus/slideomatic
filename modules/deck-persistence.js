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
import {
  hydrateSlidesLocalAssets,
  isLocalAssetRef,
  localAssetRef,
} from './local-assets.js';
import { extractAutoLinksSpec } from './deck-portable.js';
import { PASSPORT_STORAGE_KEY, PASSPORT_LAST_SYNC_KEY, syncDeckVault } from './passport-vault.js';

let vaultSyncTimer = null;
const loadedRevisions = new Map();
let lastRecovery = null;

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
      .then((result) => {
        if (!result?.synced) return;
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

/**
 * Serialize a deck payload with compact local-asset refs while keeping the
 * in-memory slides hydrated with displayable data URLs.
 */
export function serializeDeckPayloadForStorage(record) {
  const swaps = [];
  if (Array.isArray(record?.slides)) {
    record.slides.forEach((slide) => {
      walkSlideImages(slide, ({ image }) => {
        if (!image || typeof image !== 'object' || !image.localAssetId) return;
        const currentSrc = typeof image.src === 'string' ? image.src : '';
        if (
          currentSrc.startsWith('data:') ||
          currentSrc === '' ||
          isLocalAssetRef(currentSrc)
        ) {
          swaps.push([image, image.src]);
          image.src = localAssetRef(image.localAssetId);
        }
      });
    });
  }
  try {
    return JSON.stringify(record);
  } finally {
    for (const [image, originalSrc] of swaps) {
      image.src = originalSrc;
    }
  }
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
        const result = await materializeSharedDeck(data, { source: 'share:data' });
        const status = sharedCopyStatus(result);
        showHudStatusHook(status.message, status.type);
        setTimeout(hideHudStatusHook, status.type === 'warning' ? 3200 : 2000);
        return result.slides;
      }
      if (data && Array.isArray(data.slides)) {
        if (data.theme) {
          applySharedThemeHook(data.theme);
        }
        const autoLinksSpec = extractAutoLinksSpec(data);
        await applyDeckAutoLinksHook(autoLinksSpec);
        const result = await materializeSharedDeck(data.slides, {
          source: 'share:data',
          theme: data.theme,
          meta: data.meta,
          autolinks: autoLinksSpec,
        });
        const status = sharedCopyStatus(result);
        showHudStatusHook(status.message, status.type);
        setTimeout(hideHudStatusHook, status.type === 'warning' ? 3200 : 2000);
        return result.slides;
      }
    } catch (error) {
      console.error('Failed to load deck from data parameter', error);
      throw new Error('This share link appears damaged or truncated. Ask the sender for a fresh link or .sld backup.');
    }
  }

  if (activeDeckId) {
    // Pull latest remote edits from encrypted Deck Vault before opening the editor
    // so sequential edits on another device are never silently clobbered.
    const activePhrase = readStoredPassportPhrase();
    if (activePhrase) {
      try {
        await Promise.race([
          syncDeckVault(activePhrase).then((result) => {
            if (!result?.synced) return;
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
        const result = await materializeSharedDeck(record.slides, {
          source: `share:${shareId}`,
          theme: record.theme,
          meta: record.meta,
          autolinks: autoLinksSpec,
        });
        const status = sharedCopyStatus(result);
        showHudStatusHook(status.message, status.type);
        setTimeout(hideHudStatusHook, status.type === 'warning' ? 3200 : 2000);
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
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        throw new Error('You are offline — this shared link has not been copied locally yet. Reconnect to open it or use a saved .sld copy.');
      }
      if (error instanceof TypeError) {
        throw new Error('Could not reach that shared link. Check the connection or ask for a fresh link.');
      }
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

function sharedCopyStatus(result) {
  if (!result.persisted) {
    return {
      message: 'Opened read-only (browser storage full — export .sld to keep edits)',
      type: 'warning',
    };
  }
  const unresolved = (result.unresolvedRemoteCount || 0) + (result.snapshotFailedCount || 0);
  if (unresolved > 0) {
    return {
      message: `Shared deck copied locally — ${unresolved} image${unresolved === 1 ? '' : 's'} still linked to the network`,
      type: 'warning',
    };
  }
  return { message: 'Shared deck copied locally', type: 'success' };
}

async function materializeSharedDeck(slideArray, options = {}) {
  const sharedSlides = JSON.parse(JSON.stringify(slideArray));
  detachSharedAssetRefs(sharedSlides);
  validateSlides(sharedSlides);
  const assetReport = await hydrateSlidesLocalAssets(sharedSlides);

  const deckId = generateDeckId();
  const updatedAt = Date.now();
  const storageKey = `${DECK_STORAGE_PREFIX}${encodeURIComponent(deckId)}`;
  const meta = options.meta && typeof options.meta === 'object' ? options.meta : {};
  const explicitName = meta.name || meta.title || '';
  const autoLinksSpec = options.autolinks !== undefined ? options.autolinks : extractAutoLinksSpec(meta);
  const isCustomName = meta.customName === true || (Boolean(explicitName) && meta.customName !== false);
  const payload = {
    version: 1,
    rev: 1,
    updatedAt,
    source: options.source || 'share',
    slides: sharedSlides,
    meta: {
      name: explicitName || deriveDeckName(sharedSlides),
      ...(isCustomName ? { customName: true } : {}),
      ...(autoLinksSpec !== undefined ? { autolinks: autoLinksSpec } : {}),
      updatedAt,
      deckId,
    },
  };

  if (options.theme && typeof options.theme === 'object') {
    payload.theme = options.theme;
  }

  try {
    const serialized = serializeDeckPayloadForStorage(payload);
    localStorage.setItem(storageKey, serialized);
    if (localStorage.getItem(storageKey) !== serialized) {
      throw new Error('Save verification failed');
    }
    loadedRevisions.set(storageKey, 1);
    localStorage.setItem(LAST_DECK_KEY, deckId);
    setActiveDeckId(deckId);
    setDeckStorageKey(storageKey);
    replaceUrlWithDeckId(deckId);
    return {
      slides: sharedSlides,
      persisted: true,
      unresolvedRemoteCount: assetReport.unresolvedRemote.length,
      snapshotFailedCount: assetReport.manageFailed.length + assetReport.missing.length,
    };
  } catch (error) {
    console.warn('Unable to save shared deck copy locally:', error);
    return {
      slides: sharedSlides,
      persisted: false,
      unresolvedRemoteCount: assetReport.unresolvedRemote.length,
      snapshotFailedCount: assetReport.manageFailed.length + assetReport.missing.length,
    };
  }
}

function replaceUrlWithDeckId(deckId) {
  if (typeof window === 'undefined' || !window.history || typeof window.history.replaceState !== 'function') return;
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
  const key = getDeckStorageKey();
  let stored = null;
  try {
    stored = localStorage.getItem(key);
  } catch (error) {
    console.warn('Failed to read deck overrides from localStorage:', error);
    return null;
  }
  if (!stored) {
    loadedRevisions.set(key, 0);
    return null;
  }

  let payload = null;
  try {
    payload = JSON.parse(stored);
  } catch (parseError) {
    console.warn('[loadPersistedDeck] Stored deck is not valid JSON — leaving it untouched:', parseError);
    handleDamagedDeck(key, stored, 'parse');
    return null;
  }

  if (
    !payload ||
    typeof payload !== 'object' ||
    Array.isArray(payload) ||
    !Array.isArray(payload.slides)
  ) {
    console.warn('[loadPersistedDeck] Stored deck has an unexpected shape — leaving it untouched');
    handleDamagedDeck(key, stored, 'shape');
    return null;
  }

  try {
    validateSlides(payload.slides);
  } catch (validationError) {
    console.warn('[loadPersistedDeck] Stored slides failed validation — keeping the original:', validationError);
    handleDamagedDeck(key, stored, 'validation');
    return null;
  }

  const assetReport = await hydrateSlidesLocalAssets(payload.slides);
  let storedRev = Number(payload.rev) || 0;
  if (assetReport.captured > 0 || assetReport.migrated > 0) {
    try {
      const nextPayload = { ...payload, rev: storedRev + 1, slides: payload.slides };
      const serialized = serializeDeckPayloadForStorage(nextPayload);
      localStorage.setItem(key, serialized);
      if (localStorage.getItem(key) === serialized) {
        storedRev += 1;
      }
    } catch (error) {
      console.warn('[loadPersistedDeck] Could not persist hydrated local images:', error);
    }
  }
  loadedRevisions.set(key, storedRev);

  const lostCount = assetReport.missing.length + assetReport.manageFailed.length;
  if (lostCount > 0) {
    showHudStatusHook(
      `${lostCount} image${lostCount === 1 ? '' : 's'} could not be restored locally`,
      'warning',
    );
    setTimeout(hideHudStatusHook, 3200);
  }

  // Theme/autolink setup is rendering, not persistence: failures must never
  // discard a valid stored deck.
  if (payload.theme && typeof payload.theme === 'object') {
    try {
      await applySharedThemeHook(payload.theme);
    } catch (themeError) {
      console.warn('[loadPersistedDeck] Could not apply stored deck theme:', themeError);
    }
  }
  try {
    await applyDeckAutoLinksHook(extractAutoLinksSpec(payload));
  } catch (autoLinksError) {
    console.warn('[loadPersistedDeck] Could not apply stored deck links:', autoLinksError);
  }

  return payload.slides;
}

function backupCorruptDeck(key, raw) {
  const backupKey = `${CORRUPT_BACKUP_PREFIX}${key}`;
  try {
    localStorage.setItem(backupKey, raw);
    if (localStorage.getItem(backupKey) !== raw) {
      return null;
    }
  } catch (error) {
    console.warn('Could not back up damaged deck payload:', error);
    return null;
  }
  try {
    // Prune older backups only AFTER the new backup verified, never the one just written.
    const existingKeys = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k && k !== backupKey && k.startsWith(CORRUPT_BACKUP_PREFIX)) existingKeys.push(k);
    }
    while (existingKeys.length >= MAX_CORRUPT_BACKUPS) {
      const drop = existingKeys.shift();
      if (drop) localStorage.removeItem(drop);
    }
  } catch (error) {
    console.warn('Could not prune old damaged-deck backups:', error);
  }
  return backupKey;
}

function handleDamagedDeck(key, raw, reason) {
  const backupKey = backupCorruptDeck(key, raw);
  lastRecovery = {
    key,
    raw,
    backupKey,
    backedUp: Boolean(backupKey),
    reason,
    at: Date.now(),
  };

  // The damaged record stays exactly where it is. Open a brand-new blank deck
  // so the next edit can never overwrite the only copy of the damaged data.
  const recoveryDeckId = generateDeckId();
  const recoveryKey = `${DECK_STORAGE_PREFIX}${encodeURIComponent(recoveryDeckId)}`;
  setActiveDeckId(recoveryDeckId);
  setDeckStorageKey(recoveryKey);
  loadedRevisions.set(recoveryKey, 0);
  replaceUrlWithDeckId(recoveryDeckId);

  const message = backupKey
    ? 'Damaged local save left untouched (backup kept) — opened a fresh blank deck'
    : 'Damaged local save left untouched — download the raw copy before editing';
  try {
    showHudStatusHook(message, 'warning', {
      actionLabel: 'Download raw',
      duration: 12000,
      onAction: () => downloadRecoveredDeck(),
    });
  } catch {
    // HUD unavailable
  }
}

export function getLastRecoveredDeck() {
  return lastRecovery;
}

export function downloadRecoveredDeck(raw = lastRecovery?.raw, filename = 'slide-o-matic-recovered-save.json') {
  if (typeof raw !== 'string' || !raw) return false;
  if (
    typeof document === 'undefined' ||
    typeof Blob === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    return false;
  }
  try {
    const blob = new Blob([raw], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.rel = 'noopener';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  } catch (error) {
    console.warn('Could not download recovered deck save:', error);
    return false;
  }
}

function buildConflictForkName(name) {
  const base = String(name || '').trim() || 'Untitled deck';
  return /\(recovered copy\)$/i.test(base) ? base : `${base} (recovered copy)`;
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
    // Read the current stored record synchronously so the revision check and
    // the write below happen in one uninterrupted commit turn.
    let existing = null;
    let existingRaw = null;
    let existingUnreadable = false;
    try {
      existingRaw = localStorage.getItem(targetStorageKey);
      if (existingRaw) {
        const parsed = JSON.parse(existingRaw);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          existing = parsed;
        } else {
          existingUnreadable = true;
        }
        if (existing && !Array.isArray(existing.slides)) existingUnreadable = true;
      }
    } catch {
      existingUnreadable = true;
    }

    const existingRev = existing ? Number(existing.rev) || 0 : 0;
    const expectedRev = loadedRevisions.has(targetStorageKey)
      ? loadedRevisions.get(targetStorageKey)
      : existingRev;
    const recordMissingButWasLoaded = !existingRaw && expectedRev > 0;
    const conflict =
      existingUnreadable ||
      (existing && existingRev !== expectedRev) ||
      recordMissingButWasLoaded;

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
        nextMeta.autolinks = false;
      } else {
        nextMeta.autolinks = autolinks;
      }
    }

    if (conflict) {
      // Another tab (or a deletion) moved the deck on since this editor loaded it.
      // Never clobber the newer record: fork this editor's state into a fresh deck.
      const forkDeckId = generateDeckId();
      const forkStorageKey = `${DECK_STORAGE_PREFIX}${encodeURIComponent(forkDeckId)}`;
      const forkPayload = {
        version: 1,
        rev: 1,
        updatedAt,
        source: `conflict-fork:${targetDeckId}`,
        slides,
        meta: {
          ...nextMeta,
          name: buildConflictForkName(resolvedName),
          customName: true,
          deckId: forkDeckId,
          recoveredFrom: targetDeckId,
          conflictDetectedAt: updatedAt,
        },
      };
      if (currentTheme && typeof currentTheme === 'object') {
        forkPayload.theme = currentTheme;
      }
      const forkSerialized = serializeDeckPayloadForStorage(forkPayload);
      localStorage.setItem(forkStorageKey, forkSerialized);
      if (localStorage.getItem(forkStorageKey) !== forkSerialized) {
        throw new Error('Fork save verification failed');
      }
      loadedRevisions.set(forkStorageKey, 1);
      setActiveDeckId(forkDeckId);
      setDeckStorageKey(forkStorageKey);
      replaceUrlWithDeckId(forkDeckId);
      setDeckPersistFailureNotified(false);
      markDeckAsRecent(forkDeckId);
      updateDeckNameDisplayHook();
      queueBackgroundDeckSync();
      if (!silent) showSaveStatusHook('saved');
      try {
        showHudStatusHook(
          'This deck changed in another tab — edits saved as a separate copy',
          'warning',
          { duration: 8000 },
        );
      } catch {
        // HUD unavailable
      }
      return true;
    }

    const nextRev = existingRev + 1;
    const payload = {
      version: 1,
      rev: nextRev,
      updatedAt,
      source: existing?.source || `local:${targetDeckId}`,
      slides,
      meta: nextMeta,
    };
    if (currentTheme && typeof currentTheme === 'object') {
      payload.theme = currentTheme;
    }

    const serialized = serializeDeckPayloadForStorage(payload);
    localStorage.setItem(targetStorageKey, serialized);
    if (localStorage.getItem(targetStorageKey) !== serialized) {
      throw new Error('Save verification failed');
    }
    loadedRevisions.set(targetStorageKey, nextRev);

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
    const key = getDeckStorageKey();
    localStorage.removeItem(key);
    loadedRevisions.delete(key);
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
