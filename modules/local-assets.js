// ═══════════════════════════════════════════════════════════════════════════
// Durable Local Image Assets (IndexedDB, content-addressed)
// ═══════════════════════════════════════════════════════════════════════════
// Local decks keep image bytes in IndexedDB keyed by SHA-256 content ID.
// Deck JSON stores a compact `local-asset://<hash>` reference; rendering
// hydrates the reference into a data URL in memory. Nothing is uploaded to a
// hosting service until an explicit publication (Share / export snapshot).

import { walkSlideImages } from './slide-frames.js';

export const LOCAL_ASSET_SCHEME = 'local-asset://';
const DB_NAME = 'slideomatic-local-assets';
const DB_VERSION = 1;
const STORE_NAME = 'assets';
const MANAGED_ASSET_PATH = '/.netlify/functions/asset';

let dbPromise = null;

export function isLocalAssetRef(src) {
  return typeof src === 'string' && src.startsWith(LOCAL_ASSET_SCHEME);
}

export function localAssetRef(id) {
  return `${LOCAL_ASSET_SCHEME}${id}`;
}

export function localAssetIdFromRef(src) {
  return isLocalAssetRef(src) ? src.slice(LOCAL_ASSET_SCHEME.length) : null;
}

function bytesToHex(bytes) {
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

export async function hashBlob(blob) {
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    throw new Error('Web Crypto SHA-256 unavailable');
  }
  const buffer = await blob.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  return bytesToHex(new Uint8Array(digest));
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function dataUrlToBlob(dataUrl) {
  if (typeof dataUrl !== 'string') throw new Error('Invalid data URL');
  const match = /^data:([^,]*?),(.*)$/s.exec(dataUrl);
  if (!match) throw new Error('Invalid data URL');
  const meta = match[1];
  const isBase64 = /;base64$/i.test(meta);
  const mimeType = meta.replace(/;base64$/i, '').split(';')[0] || 'application/octet-stream';
  if (isBase64) {
    const binary = atob(match[2].replace(/\s+/g, ''));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: mimeType });
  }
  return new Blob([decodeURIComponent(match[2])], { type: mimeType });
}

export async function blobToDataUrl(blob) {
  if (!blob || typeof blob.arrayBuffer !== 'function') {
    throw new Error('Invalid image blob');
  }
  const mimeType = blob.type || 'application/octet-stream';
  const buffer = await blob.arrayBuffer();
  return `data:${mimeType};base64,${arrayBufferToBase64(buffer)}`;
}

function openAssetDb() {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      try {
        const request = indexedDB.open(DB_NAME, DB_VERSION);
        request.onupgradeneeded = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME, { keyPath: 'id' });
          }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => resolve(null);
        request.onblocked = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }
  return dbPromise;
}

export async function putLocalAssetBlob(blob) {
  if (!(blob instanceof Blob) || blob.size === 0) {
    throw new Error('Empty image blob');
  }
  const id = await hashBlob(blob);
  const db = await openAssetDb();
  if (!db) {
    throw new Error('IndexedDB unavailable for local image storage');
  }
  const entry = {
    id,
    blob,
    mimeType: blob.type || 'application/octet-stream',
    bytes: blob.size,
    createdAt: Date.now(),
  };
  await new Promise((resolve, reject) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(entry);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Local image store failed'));
      tx.onabort = () => reject(tx.error || new Error('Local image store aborted'));
    } catch (error) {
      reject(error);
    }
  });
  return { id, ref: localAssetRef(id), bytes: blob.size };
}

export async function putLocalAssetDataUrl(dataUrl) {
  return await putLocalAssetBlob(dataUrlToBlob(dataUrl));
}

export async function getLocalAssetBlob(id) {
  if (!id) return null;
  const db = await openAssetDb();
  if (!db) return null;
  try {
    const entry = await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const request = tx.objectStore(STORE_NAME).get(id);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error || new Error('Local image read failed'));
    });
    return entry?.blob || null;
  } catch {
    return null;
  }
}

export async function getLocalAssetDataUrl(id) {
  const blob = await getLocalAssetBlob(id);
  if (!blob) return null;
  return await blobToDataUrl(blob);
}

export function extractManagedAssetId(src) {
  if (typeof src !== 'string' || !src) return null;
  try {
    const parsed = new URL(
      src,
      typeof window !== 'undefined' && window.location
        ? window.location.origin
        : 'https://slideomatic.app',
    );
    if (parsed.pathname === MANAGED_ASSET_PATH) {
      const id = (parsed.searchParams.get('id') || '').trim();
      return id && /^[a-z0-9._-]{1,128}$/i.test(id) ? id : null;
    }
    if (parsed.pathname === '/.netlify/images') {
      const inner = parsed.searchParams.get('url');
      if (inner) return extractManagedAssetId(inner);
    }
  } catch {
    return null;
  }
  return null;
}

function collectImageObjects(slideArray) {
  const images = [];
  if (!Array.isArray(slideArray)) return images;
  for (const slide of slideArray) {
    walkSlideImages(slide, ({ image, isLegacyGraphData }) => {
      if (isLegacyGraphData) return;
      if (image && typeof image === 'object') images.push(image);
    });
  }
  return images;
}

function managedAssetFetchTarget(src) {
  const id = extractManagedAssetId(src);
  if (!id) return null;
  try {
    const parsed = new URL(
      src,
      typeof window !== 'undefined' && window.location
        ? window.location.origin
        : 'https://slideomatic.app',
    );
    if (parsed.pathname === '/.netlify/images') {
      const inner = parsed.searchParams.get('url');
      if (inner) {
        const innerTarget = managedAssetFetchTarget(inner);
        if (innerTarget) return innerTarget;
      }
      return `${parsed.pathname}${parsed.search}`;
    }
    if (parsed.pathname === MANAGED_ASSET_PATH) {
      return `${MANAGED_ASSET_PATH}?id=${encodeURIComponent(id)}`;
    }
  } catch {
    // fall through
  }
  return src;
}

async function snapshotManagedImage(image) {
  const src = typeof image.src === 'string' ? image.src : '';
  const managedId = extractManagedAssetId(src);
  if (!managedId || typeof fetch !== 'function' || !src) return null;
  const fetchTarget = managedAssetFetchTarget(src) || src;
  const response = await fetch(fetchTarget, { cache: 'no-store' });
  if (!response.ok) throw new Error(`Image fetch failed (${response.status})`);
  const blob = await response.blob();
  if (!blob || !blob.size) throw new Error('Empty image response');
  const stored = await putLocalAssetBlob(blob);
  const dataUrl = await blobToDataUrl(blob);
  return { stored, dataUrl };
}

/**
 * Hydrate local-asset refs to data URLs, capture inline data into IndexedDB,
 * and snapshot legacy managed asset URLs into durable local bytes.
 */
export async function hydrateSlidesLocalAssets(slideArray) {
  const report = {
    hydrated: 0,
    captured: 0,
    migrated: 0,
    missing: [],
    manageFailed: [],
    unresolvedRemote: [],
  };
  const images = collectImageObjects(slideArray);
  const remoteSeen = new Set();

  for (const image of images) {
    const src = typeof image.src === 'string' ? image.src : '';
    const refId = localAssetIdFromRef(src);
    const localId = refId || (image.localAssetId && (!src || isLocalAssetRef(src)) ? image.localAssetId : null);

    if (localId) {
      const dataUrl = await getLocalAssetDataUrl(localId);
      if (dataUrl) {
        image.src = dataUrl;
        image.localAssetId = localId;
        image.storage = 'local-asset';
        delete image.assetId;
        delete image.localAssetMissing;
        report.hydrated += 1;
      } else {
        if (isLocalAssetRef(src)) image.src = '';
        image.localAssetId = localId;
        image.localAssetMissing = true;
        report.missing.push({ id: localId, alt: image.alt || '' });
      }
      continue;
    }

    if (src.startsWith('data:')) {
      if (!image.localAssetId) {
        try {
          const stored = await putLocalAssetDataUrl(src);
          image.localAssetId = stored.id;
          image.storage = 'local-asset';
          delete image.localAssetMissing;
          report.captured += 1;
        } catch {
          image.storage = 'inline';
        }
      }
      continue;
    }

    if (extractManagedAssetId(src)) {
      try {
        const snapshot = await snapshotManagedImage(image);
        if (snapshot) {
          image.src = snapshot.dataUrl;
          image.localAssetId = snapshot.stored.id;
          image.storage = 'local-asset';
          delete image.assetId;
          delete image.localAssetMissing;
          report.migrated += 1;
        }
      } catch (error) {
        report.manageFailed.push({
          src,
          alt: image.alt || '',
          error: error instanceof Error ? error.message : String(error),
        });
      }
      continue;
    }

    if (/^(https?:)?\/\//i.test(src)) {
      if (!remoteSeen.has(src)) {
        remoteSeen.add(src);
        report.unresolvedRemote.push({ src, alt: image.alt || '' });
      }
    }
  }

  return report;
}

/**
 * Prepare a self-contained portable export: embed every local/legacy managed
 * image as a data URL and report remote links that could not be embedded.
 */
export async function resolvePortableSlides(slideArray) {
  const cloned = JSON.parse(JSON.stringify(Array.isArray(slideArray) ? slideArray : []));
  const unresolved = [];
  let embeddedCount = 0;

  for (const image of collectImageObjects(cloned)) {
    const src = typeof image.src === 'string' ? image.src : '';
    const localId = image.localAssetId || localAssetIdFromRef(src);

    if (localId) {
      const dataUrl = await getLocalAssetDataUrl(localId);
      if (dataUrl) {
        image.src = dataUrl;
        embeddedCount += 1;
      } else {
        unresolved.push({
          src: isLocalAssetRef(src) ? src : localAssetRef(localId),
          alt: image.alt || '',
          reason: 'missing-local-asset',
        });
      }
      delete image.localAssetId;
      delete image.assetId;
      image.storage = 'inline';
      continue;
    }

    if (src.startsWith('data:')) {
      image.storage = 'inline';
      delete image.assetId;
      embeddedCount += 1;
      continue;
    }

    if (extractManagedAssetId(src) || (image.storage === 'netlify-asset' && image.assetId)) {
      try {
        const snapshot = await snapshotManagedImage(image);
        if (!snapshot) throw new Error('Not a fetchable managed image');
        image.src = snapshot.dataUrl;
        image.storage = 'inline';
        delete image.assetId;
        delete image.localAssetId;
        embeddedCount += 1;
      } catch (error) {
        unresolved.push({
          src,
          alt: image.alt || '',
          reason: error instanceof Error ? error.message : 'managed image fetch failed',
        });
      }
      continue;
    }

    if (/^(https?:)?\/\//i.test(src)) {
      unresolved.push({ src, alt: image.alt || '', reason: 'remote-url' });
    }
  }

  return { slides: cloned, embeddedCount, unresolved };
}
