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
  if (!phrase) throw new Error('Enter four valid Passport words.');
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
  if (!deckId || !storage || !Number.isFinite(deletedAt) || deletedAt <= 0) return false;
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
    const serialized = JSON.stringify(Object.fromEntries(entries));
    storage.setItem(key, serialized);
    if (storage.getItem(key) !== serialized) return false;
    return true;
  } catch {
    return false;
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

function makeRecoveryDeckId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `deck-${crypto.randomUUID()}`;
  }
  return `deck-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function canonicalizeValue(value) {
  if (Array.isArray(value)) return value.map(canonicalizeValue);
  if (value && typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value).sort()) {
      if (value[key] === undefined) continue;
      out[key] = canonicalizeValue(value[key]);
    }
    return out;
  }
  return value;
}

function stableSerialize(value) {
  try {
    return JSON.stringify(canonicalizeValue(value));
  } catch {
    return String(value);
  }
}

function snapshotRecordFromStored(parsed, deckId = '') {
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.slides)) return null;
  const meta = parsed.meta && typeof parsed.meta === 'object' ? parsed.meta : {};
  const updatedAt = Number(meta.updatedAt) || 0;
  return {
    slides: parsed.slides,
    ...(parsed.theme && typeof parsed.theme === 'object' ? { theme: parsed.theme } : {}),
    meta: {
      ...meta,
      ...(deckId ? { deckId } : {}),
      updatedAt,
    },
  };
}

function vaultRecordsEqual(a, b) {
  if (!a || !b) return !a && !b;
  return stableSerialize(a) === stableSerialize(b);
}

function readStoredDeck(storage, deckId) {
  const key = `${DECK_STORAGE_PREFIX}${encodeURIComponent(deckId)}`;
  let raw = null;
  try {
    raw = storage.getItem(key);
  } catch (error) {
    return { key, raw: null, payload: null, record: null, corrupt: true, error };
  }
  if (!raw) return { key, raw: null, payload: null, record: null, corrupt: false };
  try {
    const payload = JSON.parse(raw);
    const record = snapshotRecordFromStored(payload, deckId);
    if (!record) return { key, raw, payload: null, record: null, corrupt: true };
    return { key, raw, payload, record, corrupt: false };
  } catch {
    return { key, raw, payload: null, record: null, corrupt: true };
  }
}

export function applyMergedDecksToStorage(
  merged,
  storage = globalThis.localStorage,
  vaultHash = '',
  options = {},
) {
  const report = {
    ok: true,
    applied: [],
    removed: [],
    forked: [],
    conflicts: [],
    failures: [],
  };
  if (!storage || !merged) {
    return {
      ...report,
      ok: false,
      failures: [{ deckId: null, op: 'apply', error: 'Missing storage or merged snapshot' }],
    };
  }
  const nextDecks = merged.decks || {};
  const nextDeleted = merged.deleted || {};
  const baselineDecks = options.baseline?.decks || null;
  const recordFailure = (deckId, op, error) => {
    report.ok = false;
    report.failures.push({
      deckId,
      op,
      error: error instanceof Error ? error.message : String(error),
    });
  };

  // Write or refresh decks from the merged snapshot (changed keys only).
  for (const [deckId, target] of Object.entries(nextDecks)) {
    if (!target || !Array.isArray(target.slides)) {
      recordFailure(deckId, 'snapshot', 'Malformed deck record in snapshot — left untouched');
      continue;
    }
    const current = readStoredDeck(storage, deckId);
    if (current.corrupt) {
      recordFailure(deckId, 'read', 'Local record is unreadable — left untouched');
      continue;
    }
    const targetRecord = snapshotRecordFromStored(
      { slides: target.slides, theme: target.theme, meta: target.meta },
      deckId,
    );
    if (!targetRecord) {
      recordFailure(deckId, 'snapshot', 'Malformed deck metadata in snapshot');
      continue;
    }
    if (current.record && vaultRecordsEqual(current.record, targetRecord)) {
      continue; // already in sync — no write needed
    }
    const targetTs = Number(target?.meta?.updatedAt) || 0;
    const currentTs = Number(current.record?.meta?.updatedAt) || 0;
    if (current.record && currentTs >= targetTs) {
      // Newer (or same-timestamp different) local data exists: keep it and let
      // the caller re-merge and push it instead of clobbering the edit.
      report.conflicts.push({
        deckId,
        reason: currentTs > targetTs ? 'local-newer' : 'local-changed',
      });
      continue;
    }
    const storedPayload = {
      version: 1,
      updatedAt: targetTs,
      source:
        current.payload?.source ||
        `vault:${String(vaultHash || '').slice(0, 12)}`,
      slides: target.slides,
      meta: targetRecord.meta,
      ...(targetRecord.theme ? { theme: targetRecord.theme } : {}),
      rev: Number(current.payload?.rev) > 0 ? Number(current.payload.rev) + 1 : 1,
    };
    try {
      const serialized = JSON.stringify(storedPayload);
      storage.setItem(current.key, serialized);
      if (storage.getItem(current.key) !== serialized) {
        throw new Error('Write verification failed');
      }
      report.applied.push(deckId);
    } catch (error) {
      recordFailure(deckId, 'write', error);
    }
  }

  // Apply remote deletions; fork any local record that changed during sync so
  // an overlapping edit is never deleted by a tombstone.
  for (const deckId of Object.keys(nextDeleted)) {
    if (nextDecks[deckId]) continue;
    const current = readStoredDeck(storage, deckId);
    if (!current.raw) continue;
    if (current.corrupt) {
      recordFailure(deckId, 'read', 'Local record is unreadable — left untouched');
      continue;
    }
    const delTs = Number(nextDeleted[deckId]) || 0;
    const currentTs = Number(current.record?.meta?.updatedAt) || 0;
    const baselineRecord = baselineDecks ? baselineDecks[deckId] || null : null;
    const changedSinceBaseline = baselineDecks
      ? !vaultRecordsEqual(baselineRecord, current.record)
      : false;
    if (currentTs > delTs) {
      report.conflicts.push({ deckId, reason: 'local-newer-than-tombstone' });
      continue;
    }
    if (changedSinceBaseline) {
      const forkId = makeRecoveryDeckId();
      const forkKey = `${DECK_STORAGE_PREFIX}${encodeURIComponent(forkId)}`;
      const forkTs = Math.max(Date.now(), delTs + 1);
      const baseName = current.record.meta?.name || 'Recovered deck';
      const forkPayload = {
        version: 1,
        rev: 1,
        updatedAt: forkTs,
        source: current.payload?.source || `vault:fork:${deckId}`,
        slides: current.record.slides,
        meta: {
          ...(current.record.meta || {}),
          name: /\(recovered copy\)$/i.test(baseName)
            ? baseName
            : `${baseName} (recovered copy)`,
          customName: true,
          deckId: forkId,
          updatedAt: forkTs,
          recoveredFrom: deckId,
          recoveredAt: Date.now(),
        },
        ...(current.record.theme ? { theme: current.record.theme } : {}),
      };
      try {
        const serialized = JSON.stringify(forkPayload);
        storage.setItem(forkKey, serialized);
        if (storage.getItem(forkKey) !== serialized) {
          throw new Error('Fork write verification failed');
        }
        report.forked.push({ from: deckId, to: forkId });
      } catch (error) {
        recordFailure(deckId, 'fork', error);
        continue; // keep the original record rather than deleting it
      }
    }
    try {
      storage.removeItem(current.key);
      if (storage.getItem(current.key) !== null) {
        throw new Error('Delete verification failed');
      }
      report.removed.push(deckId);
    } catch (error) {
      recordFailure(deckId, 'remove', error);
    }
  }

  try {
    const tombKey = tombstonesKeyFor(vaultHash);
    const serialized = JSON.stringify(nextDeleted);
    storage.setItem(tombKey, serialized);
    if (storage.getItem(tombKey) !== serialized) {
      throw new Error('Tombstone write verification failed');
    }
  } catch (error) {
    recordFailure(null, 'tombstones', error);
  }

  return report;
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
  let pushedAny = false;
  let receivedAny = false;
  let lastDeckCount = 0;
  const allApplied = [];
  const allRemoved = [];
  const allForked = [];

  const absorbApplyReport = (report) => {
    for (const id of report.applied || []) if (!allApplied.includes(id)) allApplied.push(id);
    for (const id of report.removed || []) if (!allRemoved.includes(id)) allRemoved.push(id);
    for (const entry of report.forked || []) allForked.push(entry);
  };

  const skippedResult = () => ({
    synced: false,
    skipped: true,
    pushed: pushedAny,
    receivedRemoteUpdates: receivedAny,
    deckCount: lastDeckCount,
    vaultHash,
  });

  while (attempt < maxRetries) {
    if (isStale?.()) return skippedResult();
    attempt += 1;

    const remote = await loadDeckVaultSnapshot(vaultHash, phrase, { serverUrl, fetchImpl });
    if (isStale?.()) return skippedResult();

    const local = readLocalDecksSnapshot(storage, vaultHash);
    const merge1 = mergeDeckVaultSnapshots(local, remote.data || { decks: {}, deleted: {} });
    receivedAny = receivedAny || merge1.receivedRemoteUpdates;
    lastDeckCount = merge1.deckCount;

    if (!merge1.remoteChanged && !remote.notFound) {
      const applyRes = applyMergedDecksToStorage(merge1.merged, storage, vaultHash, {
        baseline: local,
      });
      absorbApplyReport(applyRes);
      if (!applyRes.ok) {
        return {
          synced: false,
          pushed: pushedAny,
          partial: true,
          receivedRemoteUpdates: receivedAny,
          deckCount: lastDeckCount,
          vaultHash,
          applied: allApplied,
          removed: allRemoved,
          forked: allForked,
          conflicts: applyRes.conflicts,
          failed: applyRes.failures,
        };
      }
      if ((applyRes.conflicts.length || applyRes.forked.length) && attempt < maxRetries) {
        continue; // fresh local edits need a re-merge and another push
      }
      return {
        synced: true,
        pushed: pushedAny,
        receivedRemoteUpdates: receivedAny,
        deckCount: lastDeckCount,
        vaultHash,
        applied: allApplied,
        removed: allRemoved,
        forked: allForked,
      };
    }

    if (!remote.notFound && !remote.etag) {
      throw new Error('Deck vault missing conditional write token (ETag) — refusing unsafe overwrite.');
    }

    const writeRes = await saveDeckVaultSnapshot(vaultHash, phrase, merge1.merged, {
      serverUrl,
      etag: remote.etag,
      createOnly: remote.notFound,
      fetchImpl,
    });
    if (writeRes.ok) {
      pushedAny = true;
      if (isStale?.()) {
        return {
          synced: false,
          skipped: true,
          staleAfterWrite: true,
          pushed: true,
          receivedRemoteUpdates: receivedAny,
          deckCount: lastDeckCount,
          vaultHash,
        };
      }
      // Apply against the freshly read local state, using the pre-sync local
      // snapshot as baseline to catch edits and deletions made while PUT was
      // in flight. Never overwrite a record that changed in the meantime.
      const applyRes = applyMergedDecksToStorage(merge1.merged, storage, vaultHash, {
        baseline: local,
      });
      absorbApplyReport(applyRes);
      if (!applyRes.ok) {
        return {
          synced: false,
          pushed: true,
          partial: true,
          receivedRemoteUpdates: receivedAny,
          deckCount: lastDeckCount,
          vaultHash,
          applied: allApplied,
          removed: allRemoved,
          forked: allForked,
          conflicts: applyRes.conflicts,
          failed: applyRes.failures,
        };
      }
      const postLocal = readLocalDecksSnapshot(storage, vaultHash);
      const remerge = mergeDeckVaultSnapshots(postLocal, merge1.merged);
      receivedAny = receivedAny || remerge.receivedRemoteUpdates;
      lastDeckCount = remerge.deckCount;
      if (remerge.remoteChanged && attempt < maxRetries) {
        continue; // push the edits saved during PUT before reporting success
      }
      if ((applyRes.conflicts.length || applyRes.forked.length) && attempt < maxRetries) {
        continue;
      }
      return {
        synced: true,
        pushed: true,
        receivedRemoteUpdates: receivedAny,
        deckCount: lastDeckCount,
        vaultHash,
        applied: allApplied,
        removed: allRemoved,
        forked: allForked,
      };
    }
    if (!writeRes.conflict) {
      throw new Error('Deck vault sync failed.');
    }
  }

  throw new Error('Deck vault busy — try syncing again in a moment.');
}
