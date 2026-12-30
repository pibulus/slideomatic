// ═══════════════════════════════════════════════════════════════════════════
// Slide-o-matic Encrypted Deck Vault (SoftStack Passport v2)
// ═══════════════════════════════════════════════════════════════════════════
// Zero accounts, zero plaintext on the wire:
// - Vault address = PBKDF2-SHA256(normalizedPhrase, "slideomatic-vault-v1:", 100k)
// - Encryption key = PBKDF2-SHA256(normalizedPhrase, random 16-byte salt, 100k) -> AES-256-GCM (v: 2)
// - Endpoint = https://vault.talktype.app/vault/slideomatic/<hash>
// - Conditional-write CAS (`If-Match` / `If-None-Match: *`) + LWW merge + tombstones

export const DEFAULT_VAULT_SERVER = 'https://vault.talktype.app';
export const VAULT_APP_NAMESPACE = 'slideomatic';
export const DECK_STORAGE_PREFIX = 'slideomatic_deck_overrides:';
export const PASSPORT_STORAGE_KEY = 'slideomatic:passport';
export const PASSPORT_LAST_SYNC_KEY = 'slideomatic:passport-last-sync';
export const PASSPORT_TOMBSTONES_KEY = 'slideomatic:passport-tombstones';
export const PASSPORT_AVATAR_KEY = 'slideomatic:passport-avatar';

const PBKDF2_ITERATIONS = 100_000;
const MAX_TOMBSTONES = 120;
const BUILTIN_DECK_KEYS = new Set(['guide.json', 'slides.json', 'demo-deck.json', 'design-resources.json']);

function bytesToBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(str) {
  const binary = atob(str);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function normalizeWords(raw) {
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export async function getDeckVaultHash(rawPhrase) {
  const phrase = normalizeWords(rawPhrase);
  if (!phrase) throw new Error('Invalid 4-word passkey.');
  const enc = new TextEncoder();
  const baseKey = await globalThis.crypto.subtle.importKey(
    'raw',
    enc.encode(phrase),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await globalThis.crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: enc.encode('slideomatic-vault-v1:'),
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    baseKey,
    256,
  );
  return Array.from(new Uint8Array(bits), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function deriveAesKey(rawPhrase, saltBytes) {
  const phrase = normalizeWords(rawPhrase);
  const enc = new TextEncoder();
  const baseKey = await globalThis.crypto.subtle.importKey(
    'raw',
    enc.encode(phrase),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return await globalThis.crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: saltBytes,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function encryptDeckVault(payload, rawPhrase) {
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const key = await deriveAesKey(rawPhrase, salt);
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const plaintext = new TextEncoder().encode(JSON.stringify(payload));
  const encrypted = new Uint8Array(
    await globalThis.crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext),
  );
  return JSON.stringify({
    v: 2,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(encrypted),
  });
}

export async function decryptDeckVault(envelope, rawPhrase) {
  const parsed = typeof envelope === 'string' ? JSON.parse(envelope) : envelope;
  if (
    !parsed ||
    (parsed.v !== 1 && parsed.v !== 2) ||
    typeof parsed.iv !== 'string' ||
    typeof parsed.ciphertext !== 'string' ||
    (parsed.v === 2 && (typeof parsed.salt !== 'string' || !parsed.salt))
  ) {
    throw new Error('Malformed encrypted deck vault envelope.');
  }
  const saltBytes =
    parsed.v === 2
      ? base64ToBytes(parsed.salt)
      : new TextEncoder().encode('slideomatic-enc-v1:');
  const key = await deriveAesKey(rawPhrase, saltBytes);
  const iv = base64ToBytes(parsed.iv);
  const ciphertext = base64ToBytes(parsed.ciphertext);
  const decrypted = await globalThis.crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
  return JSON.parse(new TextDecoder().decode(decrypted));
}

function buildVaultUrl(vaultHash, serverUrl = DEFAULT_VAULT_SERVER) {
  const base = String(serverUrl || DEFAULT_VAULT_SERVER).replace(/\/+$/, '');
  return `${base}/vault/${VAULT_APP_NAMESPACE}/${vaultHash}`;
}

export async function loadDeckVaultSnapshot(
  vaultHash,
  phrase,
  { serverUrl = DEFAULT_VAULT_SERVER, fetchImpl = fetch } = {},
) {
  const res = await fetchImpl(buildVaultUrl(vaultHash, serverUrl), {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(15_000),
  });
  if (res.status === 404) {
    return { notFound: true, data: null, etag: null };
  }
  if (!res.ok) {
    throw new Error(`Deck vault read failed (${res.status}).`);
  }
  const etag = res.headers.get('etag') || res.headers.get('ETag') || null;
  const raw = await res.text();
  if (!raw || !raw.trim()) {
    return { notFound: true, data: null, etag };
  }
  let envelope = raw;
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && typeof parsed.data === 'string') {
      envelope = parsed.data;
    }
  } catch {
    // decryptDeckVault will reject cleanly
  }
  const data = await decryptDeckVault(envelope, phrase);
  return { notFound: false, data, etag };
}

export async function saveDeckVaultSnapshot(
  vaultHash,
  phrase,
  payload,
  { serverUrl = DEFAULT_VAULT_SERVER, etag = null, createOnly = false, fetchImpl = fetch } = {},
) {
  const encryptedEnvelope = await encryptDeckVault(payload, phrase);
  const headers = { 'Content-Type': 'application/json' };
  if (etag) headers['If-Match'] = etag;
  else if (createOnly) headers['If-None-Match'] = '*';

  const res = await fetchImpl(buildVaultUrl(vaultHash, serverUrl), {
    method: 'POST',
    headers,
    body: JSON.stringify({ data: encryptedEnvelope }),
    signal: AbortSignal.timeout(20_000),
  });
  if (res.status === 409 || res.status === 412) {
    return { ok: false, conflict: true, etag: null };
  }
  if (!res.ok) {
    throw new Error(`Deck vault write failed (${res.status}).`);
  }
  const nextEtag = res.headers.get('etag') || res.headers.get('ETag') || null;
  return { ok: true, conflict: false, etag: nextEtag };
}

export function isSyncableDeckKey(storageKey) {
  if (typeof storageKey !== 'string' || !storageKey.startsWith(DECK_STORAGE_PREFIX)) return false;
  const rawId = storageKey.slice(DECK_STORAGE_PREFIX.length);
  if (!rawId) return false;
  let decoded = rawId;
  try {
    decoded = decodeURIComponent(rawId);
  } catch {
    // keep rawId
  }
  if (BUILTIN_DECK_KEYS.has(decoded) || decoded.startsWith('http://') || decoded.startsWith('https://') || decoded.startsWith('/decks/')) {
    return false;
  }
  return true;
}

export function tombstonesKeyFor(vaultHash = '') {
  const clean = String(vaultHash || '').trim().toLowerCase();
  return clean ? `${PASSPORT_TOMBSTONES_KEY}:${clean.slice(0, 16)}` : PASSPORT_TOMBSTONES_KEY;
}

export function clearLegacyTombstones(storage = globalThis.localStorage) {
  if (!storage) return;
  try {
    storage.removeItem(PASSPORT_TOMBSTONES_KEY);
  } catch {
    // ignore
  }
}

export function readLocalDecksSnapshot(storage = globalThis.localStorage, vaultHash = '') {
  const decks = {};
  const deleted = {};
  if (!storage) return { decks, deleted };

  try {
    const scopedKey = tombstonesKeyFor(vaultHash);
    const rawTomb =
      storage.getItem(scopedKey) ||
      (!vaultHash ? storage.getItem(PASSPORT_TOMBSTONES_KEY) : null);
    if (rawTomb) {
      const parsed = JSON.parse(rawTomb);
      if (parsed && typeof parsed === 'object') {
        for (const [id, ts] of Object.entries(parsed)) {
          if (typeof ts === 'number' && Number.isFinite(ts) && ts > 0) deleted[id] = ts;
        }
      }
    }
  } catch {
    // ignore corrupt tombstones
  }

  for (let i = 0; i < storage.length; i += 1) {
    const key = storage.key(i);
    if (!isSyncableDeckKey(key)) continue;
    try {
      const raw = storage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.slides)) continue;
      const deckId = decodeURIComponent(key.slice(DECK_STORAGE_PREFIX.length));
      const updatedAt = Number(parsed?.meta?.updatedAt) || 0;
      decks[deckId] = {
        slides: parsed.slides,
        ...(parsed.theme ? { theme: parsed.theme } : {}),
        meta: {
          ...(parsed.meta && typeof parsed.meta === 'object' ? parsed.meta : {}),
          deckId,
          updatedAt,
        },
      };
    } catch {
      // skip unreadable local deck
    }
  }

  return { decks, deleted };
}

export function recordDeckTombstone(
  deckId,
  deletedAt = Date.now(),
  storage = globalThis.localStorage,
  vaultHash = '',
) {
  if (!deckId || !storage) return;
  try {
    const key = tombstonesKeyFor(vaultHash);
    const raw = storage.getItem(key);
    const map = raw ? JSON.parse(raw) : {};
    const next = map && typeof map === 'object' ? { ...map } : {};
    next[deckId] = deletedAt;
    const entries = Object.entries(next)
      .filter(([, ts]) => typeof ts === 'number' && ts > 0)
      .sort((a, b) => b[1] - a[1])
      .slice(0, MAX_TOMBSTONES);
    storage.setItem(key, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // ignore storage errors
  }
}

export function mergeDeckVaultSnapshots(localSnap, remoteSnap) {
  const localDecks = localSnap?.decks || {};
  const remoteDecks = remoteSnap?.decks || {};
  const localDeleted = localSnap?.deleted || {};
  const remoteDeleted = remoteSnap?.deleted || {};

  const mergedDeleted = {};
  const allDeletedIds = new Set([...Object.keys(localDeleted), ...Object.keys(remoteDeleted)]);
  for (const id of allDeletedIds) {
    const ts = Math.max(Number(localDeleted[id]) || 0, Number(remoteDeleted[id]) || 0);
    if (ts > 0) mergedDeleted[id] = ts;
  }

  const mergedDecks = {};
  const allDeckIds = new Set([...Object.keys(localDecks), ...Object.keys(remoteDecks)]);
  let receivedRemoteUpdates = false;
  let localChanged = false;

  for (const id of allDeckIds) {
    const loc = localDecks[id] || null;
    const rem = remoteDecks[id] || null;
    const delTs = mergedDeleted[id] || 0;
    const locTs = Number(loc?.meta?.updatedAt) || 0;
    const remTs = Number(rem?.meta?.updatedAt) || 0;

    if (delTs > 0 && delTs >= Math.max(locTs, remTs)) {
      if (loc) {
        localChanged = true;
        receivedRemoteUpdates = true;
      }
      continue;
    }

    if (rem && (!loc || remTs > locTs)) {
      mergedDecks[id] = rem;
      delete mergedDeleted[id];
      localChanged = true;
      receivedRemoteUpdates = true;
    } else if (loc) {
      mergedDecks[id] = loc;
      delete mergedDeleted[id];
    }
  }

  const trimmedDeleted = Object.fromEntries(
    Object.entries(mergedDeleted)
      .sort((a, b) => b[1] - a[1])
      .slice(0, MAX_TOMBSTONES),
  );

  const sortObj = (obj) =>
    Object.fromEntries(Object.keys(obj).sort().map((k) => [k, obj[k]]));

  const remoteChanged =
    JSON.stringify(sortObj(mergedDecks)) !== JSON.stringify(sortObj(remoteDecks)) ||
    JSON.stringify(sortObj(trimmedDeleted)) !== JSON.stringify(sortObj(remoteDeleted));

  return {
    merged: { v: 1, decks: mergedDecks, deleted: trimmedDeleted },
    localChanged,
    remoteChanged,
    receivedRemoteUpdates,
    deckCount: Object.keys(mergedDecks).length,
  };
}

export function applyMergedDecksToStorage(
  merged,
  storage = globalThis.localStorage,
  vaultHash = '',
) {
  if (!storage || !merged) return;
  const nextDecks = merged.decks || {};
  const nextDeleted = merged.deleted || {};

  // Write merged decks
  for (const [deckId, record] of Object.entries(nextDecks)) {
    const key = `${DECK_STORAGE_PREFIX}${encodeURIComponent(deckId)}`;
    try {
      storage.setItem(key, JSON.stringify(record));
    } catch {
      // ignore quota errors per deck
    }
  }

  // Remove decks deleted on another device
  for (const deckId of Object.keys(nextDeleted)) {
    if (nextDecks[deckId]) continue;
    const key = `${DECK_STORAGE_PREFIX}${encodeURIComponent(deckId)}`;
    try {
      storage.removeItem(key);
    } catch {
      // ignore
    }
  }

  try {
    storage.setItem(tombstonesKeyFor(vaultHash), JSON.stringify(nextDeleted));
  } catch {
    // ignore
  }
}

export async function syncDeckVault(
  phrase,
  {
    serverUrl = DEFAULT_VAULT_SERVER,
    storage = globalThis.localStorage,
    fetchImpl = fetch,
    maxRetries = 3,
    isStale = null,
  } = {},
) {
  const vaultHash = await getDeckVaultHash(phrase);
  let attempt = 0;

  while (attempt < maxRetries) {
    if (isStale?.()) {
      return { synced: false, skipped: true, pushed: false, receivedRemoteUpdates: false, deckCount: 0, vaultHash };
    }
    attempt += 1;
    const remote = await loadDeckVaultSnapshot(vaultHash, phrase, { serverUrl, fetchImpl });
    if (isStale?.()) {
      return { synced: false, skipped: true, pushed: false, receivedRemoteUpdates: false, deckCount: 0, vaultHash };
    }
    const local = readLocalDecksSnapshot(storage, vaultHash);
    const { merged, localChanged, remoteChanged, receivedRemoteUpdates, deckCount } =
      mergeDeckVaultSnapshots(local, remote.data || { decks: {}, deleted: {} });

    if (!remoteChanged && !remote.notFound) {
      if (localChanged && !isStale?.()) {
        applyMergedDecksToStorage(merged, storage, vaultHash);
      }
      return { synced: true, pushed: false, receivedRemoteUpdates, deckCount, vaultHash };
    }

    if (!remote.notFound && !remote.etag) {
      throw new Error('Deck vault missing conditional write token (ETag) — refusing unsafe overwrite.');
    }

    const writeRes = await saveDeckVaultSnapshot(vaultHash, phrase, merged, {
      serverUrl,
      etag: remote.etag,
      createOnly: remote.notFound,
      fetchImpl,
    });
    if (writeRes.ok) {
      if (!isStale?.()) {
        if (localChanged) {
          applyMergedDecksToStorage(merged, storage, vaultHash);
        } else {
          try {
            storage?.setItem(tombstonesKeyFor(vaultHash), JSON.stringify(merged.deleted || {}));
          } catch {
            // ignore
          }
        }
      }
      return { synced: true, pushed: true, receivedRemoteUpdates, deckCount, vaultHash };
    }
    if (!writeRes.conflict) {
      throw new Error('Deck vault sync failed.');
    }
  }

  throw new Error('Deck vault busy — try syncing again in a moment.');
}
