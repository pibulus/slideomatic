// Launch-audit finding 04: durable local image assets, portable export,
// and no automatic upload at ingestion.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

// Tiny in-memory IndexedDB fake covering the operations local-assets.js uses.
const fakeDatabases = new Map();
function makeFakeIndexedDB() {
  return {
    open(name) {
      const request = {};
      queueMicrotask(() => {
        let db = fakeDatabases.get(name);
        if (!db) {
          const entries = new Map();
          db = {
            entries,
            objectStoreNames: {
              contains: (storeName) => storeName === 'assets',
            },
            createObjectStore() {},
            transaction() {
              const tx = { oncomplete: null, onerror: null, onabort: null };
              tx.objectStore = () => ({
                put(entry) {
                  entries.set(entry.id, entry);
                  queueMicrotask(() => tx.oncomplete?.({ target: tx }));
                  return {};
                },
                get(id) {
                  const getReq = {};
                  queueMicrotask(() => {
                    getReq.result = entries.get(id);
                    getReq.onsuccess?.({ target: getReq });
                  });
                  return getReq;
                },
              });
              return tx;
            },
          };
          fakeDatabases.set(name, db);
          request.result = db;
          request.onupgradeneeded?.({ target: request });
        }
        request.result = db;
        request.onsuccess?.({ target: request });
      });
      return request;
    },
  };
}

globalThis.indexedDB = makeFakeIndexedDB();

const PIXEL_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2ZQAAAABJRU5ErkJggg==';
const PIXEL_PNG = `data:image/png;base64,${PIXEL_PNG_BASE64}`;

const mem = new Map();
const storage = {
  get length() {
    return mem.size;
  },
  key(i) {
    return Array.from(mem.keys())[i] ?? null;
  },
  getItem(k) {
    return mem.has(k) ? mem.get(k) : null;
  },
  setItem(k, v) {
    mem.set(k, String(v));
  },
  removeItem(k) {
    mem.delete(k);
  },
  clear() {
    mem.clear();
  },
};
globalThis.localStorage = storage;
globalThis.window = {
  location: {
    origin: 'https://slideomatic.test',
    pathname: '/deck.html',
    search: '',
    hash: '',
    href: 'https://slideomatic.test/deck.html',
  },
  history: { replaceState() {} },
};

const localAssets = await import('../modules/local-assets.js');
const state = await import('../modules/state.js');
const persistence = await import('../modules/deck-persistence.js');

persistence.registerDeckPersistenceHooks({
  getParam: () => null,
  showHudStatus: () => {},
  hideHudStatus: () => {},
  showSaveStatus: () => {},
  updateDeckNameDisplay: () => {},
  getSlideTemplate: () => ({ type: 'title', headline: 'Title' }),
  applySharedTheme: () => {},
  applyDeckAutoLinks: async () => {},
  getCurrentTheme: () => null,
});

test('finding 04: ingestion never calls the upload-asset service', () => {
  const source = fs.readFileSync(path.join(ROOT, 'modules/image-upload.js'), 'utf8');
  assert.ok(!source.includes('/.netlify/functions/upload-asset'));
  assert.ok(!source.includes('uploadOptimizedImage'));
  assert.ok(source.includes('putLocalAssetDataUrl'));
});

test('finding 04: local assets dedupe by content hash and round-trip data URLs', async () => {
  const first = await localAssets.putLocalAssetDataUrl(PIXEL_PNG);
  const second = await localAssets.putLocalAssetDataUrl(PIXEL_PNG);
  assert.match(first.id, /^[a-f0-9]{64}$/);
  assert.equal(first.id, second.id);
  assert.equal(first.ref, `local-asset://${first.id}`);
  assert.equal(await localAssets.getLocalAssetDataUrl(first.id), PIXEL_PNG);
});

test('finding 04: persistence stores compact local-asset refs and reloads hydrated images', async () => {
  mem.clear();
  const stored = await localAssets.putLocalAssetDataUrl(PIXEL_PNG);
  const deckId = 'deck-local-image';
  state.setActiveDeckId(deckId);
  state.setDeckStorageKey(null);
  state.setSlides([
    {
      type: 'image',
      headline: 'Local photo',
      image: {
        src: PIXEL_PNG,
        alt: 'pixel',
        localAssetId: stored.id,
        storage: 'local-asset',
      },
    },
  ]);
  assert.equal(persistence.persistSlides({ silent: true }), true);

  const raw = localStorage.getItem(`slideomatic_deck_overrides:${encodeURIComponent(deckId)}`);
  assert.ok(raw.includes(`local-asset://${stored.id}`), 'stored deck uses compact local ref');
  assert.ok(!raw.includes('data:image/png;base64'), 'stored deck does not bloat with base64 bytes');

  state.setActiveDeckId(deckId);
  state.setDeckStorageKey(null);
  state.setSlides(await persistence.loadSlides());
  const image = state.slides[0].image;
  assert.equal(image.src, PIXEL_PNG);
  assert.equal(image.localAssetId, stored.id);
  assert.equal(image.storage, 'local-asset');
});

test('finding 04: hydrate captures inline images and marks missing local refs', async () => {
  const slide = {
    type: 'image',
    image: { src: PIXEL_PNG, alt: 'inline' },
  };
  const report = await localAssets.hydrateSlidesLocalAssets([slide]);
  assert.equal(report.captured, 1);
  assert.match(slide.image.localAssetId, /^[a-f0-9]{64}$/);

  const missingSlide = {
    image: { src: 'local-asset://deadbeef', localAssetId: 'deadbeef', alt: 'gone' },
  };
  const missingReport = await localAssets.hydrateSlidesLocalAssets([missingSlide]);
  assert.equal(missingReport.missing.length, 1);
  assert.equal(missingSlide.image.src, '');
  assert.equal(missingSlide.image.localAssetMissing, true);

  // Legacy managed refs are fetched and snapshotted into local bytes.
  const realFetch = globalThis.fetch;
  let fetchCount = 0;
  globalThis.fetch = async (url) => {
    fetchCount += 1;
    assert.ok(String(url).includes('/.netlify/functions/asset?id=legacy1'));
    return new Response(Buffer.from(PIXEL_PNG_BASE64, 'base64'), {
      status: 200,
      headers: { 'Content-Type': 'image/png' },
    });
  };
  try {
    const legacySlide = {
      image: {
        src: 'https://slideomatic.app/.netlify/functions/asset?id=legacy1',
        alt: 'legacy',
        storage: 'netlify-asset',
        assetId: 'legacy1',
      },
    };
    const legacyReport = await localAssets.hydrateSlidesLocalAssets([legacySlide]);
    assert.equal(fetchCount, 1);
    assert.equal(legacyReport.migrated, 1);
    assert.match(legacySlide.image.localAssetId, /^[a-f0-9]{64}$/);
    assert.equal(legacySlide.image.src, PIXEL_PNG);
    assert.equal(legacySlide.image.storage, 'local-asset');
    assert.equal(legacySlide.image.assetId, undefined);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('finding 04: portable export embeds local bytes and lists unresolved remote sources', async () => {
  const stored = await localAssets.putLocalAssetDataUrl(PIXEL_PNG);
  const slides = [
    {
      type: 'image',
      image: { src: PIXEL_PNG, alt: 'local', localAssetId: stored.id, storage: 'local-asset' },
    },
    {
      type: 'image',
      image: {
        src: 'https://slideomatic.app/.netlify/functions/asset?id=legacy2',
        alt: 'legacy',
        storage: 'netlify-asset',
        assetId: 'legacy2',
      },
    },
    {
      type: 'image',
      image: { src: 'https://example.com/remote-photo.jpg', alt: 'remote' },
    },
  ];

  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    assert.ok(String(url).includes('/.netlify/functions/asset?id=legacy2'));
    return new Response(Buffer.from(PIXEL_PNG_BASE64, 'base64'), {
      status: 200,
      headers: { 'Content-Type': 'image/png' },
    });
  };
  try {
    const prepared = await localAssets.resolvePortableSlides(slides);
    assert.equal(prepared.slides[0].image.src, PIXEL_PNG);
    assert.equal(prepared.slides[0].image.localAssetId, undefined);
    assert.equal(prepared.slides[1].image.src, PIXEL_PNG);
    assert.equal(prepared.slides[1].image.assetId, undefined);
    assert.equal(prepared.unresolved.length, 1);
    assert.equal(prepared.unresolved[0].src, 'https://example.com/remote-photo.jpg');
    assert.ok(prepared.embeddedCount >= 2);
  } finally {
    globalThis.fetch = realFetch;
  }
});
